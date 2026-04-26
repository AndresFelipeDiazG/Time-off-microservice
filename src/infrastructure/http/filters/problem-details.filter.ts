import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';

import { DomainError } from '../../../domain/shared/errors';

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance: string;
  correlationId?: string;
  extensions?: Record<string, unknown>;
}

const ERROR_MAP: Record<string, { status: number; title: string }> = {
  'illegal-state-transition': { status: HttpStatus.CONFLICT,             title: 'Illegal state transition' },
  'conflict-version':         { status: HttpStatus.CONFLICT,             title: 'Conflict — version mismatch' },
  'conflict-idempotency':     { status: HttpStatus.CONFLICT,             title: 'Conflict — idempotency key reuse' },
  'insufficient-balance':     { status: HttpStatus.UNPROCESSABLE_ENTITY, title: 'Insufficient balance' },
  'invalid-dimensions':       { status: HttpStatus.UNPROCESSABLE_ENTITY, title: 'Invalid dimensions' },
  'overlapping-request':      { status: HttpStatus.UNPROCESSABLE_ENTITY, title: 'Overlapping request' },
  'hcm-rejected':             { status: HttpStatus.BAD_GATEWAY,          title: 'HCM rejected' },
  'hcm-unavailable':          { status: HttpStatus.SERVICE_UNAVAILABLE,  title: 'HCM unavailable' },
  'request-not-found':        { status: HttpStatus.NOT_FOUND,             title: 'Request not found' },
};

const TYPE_BASE = 'https://example.com/errors/';

const HTTP_STATUS_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();

    const problem: ProblemDetails = this.toProblem(exception, req);
    res.status(problem.status).type('application/problem+json').json(problem);
  }

  private toProblem(exception: unknown, req: Request & { id?: string }): ProblemDetails {
    const instance = req.originalUrl;
    const correlationId = req.id ?? (req.headers['x-correlation-id'] as string | undefined);

    if (exception instanceof DomainError) {
      const mapped = ERROR_MAP[exception.code] ?? {
        status: HttpStatus.BAD_REQUEST,
        title: 'Domain error',
      };
      return {
        type: TYPE_BASE + exception.code,
        title: mapped.title,
        status: mapped.status,
        detail: exception.message,
        instance,
        correlationId,
        extensions: exception.extensions,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let detail: string | undefined;
      if (typeof response === 'string') {
        detail = response;
      } else if (response !== null && typeof response === 'object') {
        const obj = response as { message?: string | string[] };
        detail = Array.isArray(obj.message) ? obj.message.join('; ') : obj.message;
      }
      return {
        type: TYPE_BASE + 'http-' + status,
        title: HTTP_STATUS_TITLES[status] ?? `HTTP ${status}`,
        status,
        detail: detail ?? exception.message,
        instance,
        correlationId,
      };
    }

    return {
      type: TYPE_BASE + 'internal',
      title: 'Internal server error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      instance,
      correlationId,
    };
  }
}
