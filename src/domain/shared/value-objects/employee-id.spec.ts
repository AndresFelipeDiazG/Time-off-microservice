import { EmployeeId } from './employee-id';

describe('EmployeeId', () => {
  it('accepts a non-empty string', () => {
    expect(EmployeeId.from('E-1').toString()).toBe('E-1');
  });

  it('trims surrounding whitespace', () => {
    expect(EmployeeId.from('  E-1  ').toString()).toBe('E-1');
  });

  it('rejects empty string', () => {
    expect(() => EmployeeId.from('')).toThrow();
  });

  it('rejects whitespace-only', () => {
    expect(() => EmployeeId.from('   ')).toThrow();
  });

  it('equality is by value', () => {
    const a = EmployeeId.from('E-1');
    const b = EmployeeId.from('E-1');
    expect(a.equals(b)).toBe(true);
    expect(a.equals(EmployeeId.from('E-2'))).toBe(false);
  });
});
