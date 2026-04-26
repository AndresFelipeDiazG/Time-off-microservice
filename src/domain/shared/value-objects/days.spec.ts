import { Days } from './days';

describe('Days | construction', () => {
  it('Days.of(0) is allowed', () => {
    expect(Days.of(0).toNumber()).toBe(0);
  });

  it('Days.of(positive) succeeds', () => {
    expect(Days.of(5).toNumber()).toBe(5);
  });

  it('Days.of(negative) throws', () => {
    expect(() => Days.of(-1)).toThrow();
  });

  it('Days.of(NaN) throws', () => {
    expect(() => Days.of(Number.NaN)).toThrow();
  });

  it('Days.of(Infinity) throws', () => {
    expect(() => Days.of(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('Days.zero is 0', () => {
    expect(Days.zero().toNumber()).toBe(0);
  });
});

describe('Days | arithmetic', () => {
  it('add: 2 + 3 = 5', () => {
    expect(Days.of(2).add(Days.of(3)).toNumber()).toBe(5);
  });

  it('add: identity with zero', () => {
    expect(Days.of(7).add(Days.zero()).toNumber()).toBe(7);
  });

  it('subtract: 5 - 3 = 2', () => {
    expect(Days.of(5).subtract(Days.of(3)).toNumber()).toBe(2);
  });

  it('subtract: result < 0 throws', () => {
    expect(() => Days.of(2).subtract(Days.of(5))).toThrow();
  });
});

describe('Days | comparison', () => {
  it('greaterThan strict', () => {
    expect(Days.of(5).greaterThan(Days.of(3))).toBe(true);
    expect(Days.of(3).greaterThan(Days.of(5))).toBe(false);
    expect(Days.of(5).greaterThan(Days.of(5))).toBe(false);
  });

  it('greaterThanOrEqual', () => {
    expect(Days.of(5).greaterThanOrEqual(Days.of(5))).toBe(true);
    expect(Days.of(5).greaterThanOrEqual(Days.of(3))).toBe(true);
    expect(Days.of(3).greaterThanOrEqual(Days.of(5))).toBe(false);
  });

  it('equals', () => {
    expect(Days.of(5).equals(Days.of(5))).toBe(true);
    expect(Days.of(5).equals(Days.of(6))).toBe(false);
  });
});
