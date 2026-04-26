import { ulid } from 'ulid';

export class RequestId {
  private constructor(private readonly value: string) {}

  static generate(): RequestId {
    return new RequestId(`req_${ulid()}`);
  }

  static from(value: string): RequestId {
    if (!value || !value.startsWith('req_')) {
      throw new Error(`RequestId must start with 'req_': received '${value}'`);
    }
    return new RequestId(value);
  }

  toString(): string {
    return this.value;
  }

  equals(other: RequestId): boolean {
    return this.value === other.value;
  }
}
