export class DateRange {
  private constructor(
    public readonly start: Date,
    public readonly end: Date,
  ) {}

  static of(start: Date, end: Date): DateRange {
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new Error('DateRange requires valid dates');
    }
    if (start.getTime() > end.getTime()) {
      throw new Error('DateRange start must be ≤ end');
    }
    return new DateRange(new Date(start), new Date(end));
  }

  totalDaysInclusive(): number {
    const oneDay = 24 * 60 * 60 * 1000;
    const startUtc = Date.UTC(this.start.getUTCFullYear(), this.start.getUTCMonth(), this.start.getUTCDate());
    const endUtc = Date.UTC(this.end.getUTCFullYear(), this.end.getUTCMonth(), this.end.getUTCDate());
    return Math.floor((endUtc - startUtc) / oneDay) + 1;
  }

  overlaps(other: DateRange): boolean {
    return this.start.getTime() <= other.end.getTime() && other.start.getTime() <= this.end.getTime();
  }
}
