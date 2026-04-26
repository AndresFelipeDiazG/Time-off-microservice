import { LocationId } from './location-id';

describe('LocationId', () => {
  it('accepts a non-empty string', () => {
    expect(LocationId.from('L-NYC').toString()).toBe('L-NYC');
  });

  it('trims surrounding whitespace', () => {
    expect(LocationId.from('  L-NYC  ').toString()).toBe('L-NYC');
  });

  it('rejects empty string', () => {
    expect(() => LocationId.from('')).toThrow();
  });

  it('rejects whitespace-only', () => {
    expect(() => LocationId.from('   ')).toThrow();
  });

  it('equality is by value', () => {
    expect(LocationId.from('L-NYC').equals(LocationId.from('L-NYC'))).toBe(true);
    expect(LocationId.from('L-NYC').equals(LocationId.from('L-MAD'))).toBe(false);
  });
});
