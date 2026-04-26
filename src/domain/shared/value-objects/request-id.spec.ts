import { RequestId } from './request-id';

describe('RequestId', () => {
  it('generate() returns a value with the req_ prefix', () => {
    const id = RequestId.generate();
    expect(id.toString()).toMatch(/^req_/);
  });

  it('generate() returns unique ids', () => {
    const a = RequestId.generate();
    const b = RequestId.generate();
    expect(a.toString()).not.toBe(b.toString());
  });

  it('from() accepts a value with req_ prefix', () => {
    expect(RequestId.from('req_TEST_0001').toString()).toBe('req_TEST_0001');
  });

  it('from() rejects empty', () => {
    expect(() => RequestId.from('')).toThrow();
  });

  it('from() rejects values without req_ prefix', () => {
    expect(() => RequestId.from('foo')).toThrow();
    expect(() => RequestId.from('REQ_X')).toThrow();
  });

  it('equality is by value', () => {
    const a = RequestId.from('req_X');
    const b = RequestId.from('req_X');
    expect(a.equals(b)).toBe(true);
    expect(a.equals(RequestId.from('req_Y'))).toBe(false);
  });
});
