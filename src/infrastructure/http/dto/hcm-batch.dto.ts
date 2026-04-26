import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsNumber,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class BatchBalanceItemDto {
  @IsString() @MinLength(1)
  employeeId!: string;

  @IsString() @MinLength(1)
  locationId!: string;

  @IsNumber() @Min(0)
  balanceDays!: number;

  @IsDateString()
  asOf!: string;
}

export class HcmBatchDto {
  @IsString() @MinLength(1)
  batchId!: string;

  @IsDateString()
  generatedAt!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BatchBalanceItemDto)
  balances!: BatchBalanceItemDto[];
}
