import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApproveTimeOffRequestUseCase } from '../../../application/commands/approve-time-off-request.handler';
import {
  CreateTimeOffRequestUseCase,
  type StateHistoryItem,
  type TimeOffRequestView,
} from '../../../application/commands/create-time-off-request.handler';
import {
  REQUEST_REPOSITORY,
  type RequestRepositoryPort,
} from '../../../application/ports/request.repository.port';
import { RequestId, type Actor, type TimeOffRequest } from '../../../domain';
import { CreateRequestDto } from '../dto/create-request.dto';

@ApiTags('Requests')
@Controller('requests')
export class RequestsController {
  constructor(
    private readonly createUseCase: CreateTimeOffRequestUseCase,
    private readonly approveUseCase: ApproveTimeOffRequestUseCase,
    @Inject(REQUEST_REPOSITORY) private readonly requests: RequestRepositoryPort,
  ) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a time-off request (transitions to RESERVED)' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Required UUID. Same key + same body = same response (cached).',
    required: true,
    schema: { type: 'string', example: '4f9d4e0e-9a7c-4b8a-9d3a-1e2c3a4b5c6d' },
  })
  @ApiHeader({
    name: 'X-Employee-Id',
    description: 'Optional. Defaults to body.employeeId.',
    required: false,
    schema: { type: 'string', example: 'E-1001' },
  })
  async create(
    @Body() dto: CreateRequestDto,
    @Headers('idempotency-key') idemKey: string | undefined,
    @Headers('x-employee-id') actorHeader: string | undefined,
  ): Promise<TimeOffRequestView> {
    if (!idemKey) {
      throw new BadRequestException('Missing required header: Idempotency-Key');
    }
    const actor: Actor = { type: 'employee', id: actorHeader ?? dto.employeeId };
    return this.createUseCase.execute(
      {
        employeeId: dto.employeeId,
        locationId: dto.locationId,
        startDate: dto.startDate,
        endDate: dto.endDate,
        reason: dto.reason,
        actor,
      },
      idemKey,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Fetch a request by id, including its full state-transition history' })
  async getOne(@Param('id') id: string): Promise<TimeOffRequestView> {
    const request = await this.requests.findById(RequestId.from(id));
    if (!request) {
      throw new NotFoundException(`Request not found: ${id}`);
    }
    return toView(request);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Manager approves a request (RESERVED → APPROVED, enqueues HCM dispatch)',
  })
  @ApiHeader({
    name: 'X-Manager-Id',
    description: 'Required. Identifies the manager performing the approval (audit trail).',
    required: true,
    schema: { type: 'string', example: 'M-1001' },
  })
  async approve(
    @Param('id') id: string,
    @Headers('x-manager-id') managerId: string | undefined,
  ): Promise<TimeOffRequestView> {
    if (!managerId) {
      throw new BadRequestException('Missing required header: X-Manager-Id');
    }
    return this.approveUseCase.execute({
      requestId: id,
      manager: { type: 'manager', id: managerId },
    });
  }
}

function toView(request: TimeOffRequest): TimeOffRequestView {
  const snap = request.toSnapshot();
  const history: StateHistoryItem[] = snap.history.map((h) => ({
    from: h.from,
    to: h.to,
    at: h.occurredAt.toISOString(),
    actor: h.actor,
    reason: h.reason,
  }));
  return {
    id: snap.id.toString(),
    status: snap.state,
    employeeId: snap.employeeId.toString(),
    locationId: snap.locationId.toString(),
    startDate: snap.range.start.toISOString(),
    endDate: snap.range.end.toISOString(),
    daysRequested: snap.daysRequested.toNumber(),
    reason: snap.reason,
    hcmTransactionRef: snap.hcmTransactionRef,
    manualReview: snap.manualReview,
    createdAt: snap.createdAt.toISOString(),
    updatedAt: snap.updatedAt.toISOString(),
    stateHistory: history,
  };
}
