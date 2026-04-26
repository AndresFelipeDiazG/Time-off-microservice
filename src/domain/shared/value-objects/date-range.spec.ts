import { DateRange } from './date-range';

const d = (s: string): Date => new Date(s);

describe('DateRange | construction', () => {
  it('accepts start <= end', () => {
    const range = DateRange.of(d('2026-05-04'), d('2026-05-08'));
    expect(range.start.toISOString().slice(0, 10)).toBe('2026-05-04');
    expect(range.end.toISOString().slice(0, 10)).toBe('2026-05-08');
  });

  it('accepts start === end (single-day range)', () => {
    const range = DateRange.of(d('2026-05-04'), d('2026-05-04'));
    expect(range.totalDaysInclusive()).toBe(1);
  });

  it('rejects start > end', () => {
    expect(() => DateRange.of(d('2026-05-08'), d('2026-05-04'))).toThrow();
  });

  it('rejects invalid start date', () => {
    expect(() => DateRange.of(new Date('not-a-date'), d('2026-05-04'))).toThrow();
  });

  it('rejects invalid end date', () => {
    expect(() => DateRange.of(d('2026-05-04'), new Date('not-a-date'))).toThrow();
  });
});

describe('DateRange | totalDaysInclusive', () => {
  it('5-day range = 5 days', () => {
    expect(DateRange.of(d('2026-05-04'), d('2026-05-08')).totalDaysInclusive()).toBe(5);
  });

  it('30-day range = 30 days', () => {
    expect(DateRange.of(d('2026-05-01'), d('2026-05-30')).totalDaysInclusive()).toBe(30);
  });
});

describe('DateRange | overlaps', () => {
  it('overlaps with itself', () => {
    const a = DateRange.of(d('2026-05-04'), d('2026-05-08'));
    expect(a.overlaps(a)).toBe(true);
  });

  it('overlaps when ranges share boundary day', () => {
    const a = DateRange.of(d('2026-05-04'), d('2026-05-08'));
    const b = DateRange.of(d('2026-05-08'), d('2026-05-12'));
    expect(a.overlaps(b)).toBe(true);
  });

  it('does not overlap when ranges are disjoint', () => {
    const a = DateRange.of(d('2026-05-04'), d('2026-05-07'));
    const b = DateRange.of(d('2026-05-09'), d('2026-05-12'));
    expect(a.overlaps(b)).toBe(false);
  });

  it('overlaps is symmetric', () => {
    const a = DateRange.of(d('2026-05-04'), d('2026-05-10'));
    const b = DateRange.of(d('2026-05-08'), d('2026-05-12'));
    expect(a.overlaps(b)).toBe(b.overlaps(a));
  });
});
