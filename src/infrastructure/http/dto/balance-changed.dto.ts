import { IsDateString, IsIn, IsNumber, IsString, Min, MinLength } from 'class-validator';

export const BALANCE_CHANGE_REASONS = [
  'ANNIVERSARY_BONUS',
  'YEAR_REFRESH',
  'MANUAL_ADJUSTMENT',
  'ACCRUAL',
  'CORRECTION',
] as const;

export class BalanceChangedDto {
  @IsString() @MinLength(1)
  eventId!: string;

  @IsString() @MinLength(1)
  employeeId!: string;

  @IsString() @MinLength(1)
  locationId!: string;

  @IsNumber() @Min(0)
  newBalance!: number;

  @IsString() @IsIn(BALANCE_CHANGE_REASONS as unknown as string[])
  reason!: string;

  @IsDateString()
  timestamp!: string;
}
