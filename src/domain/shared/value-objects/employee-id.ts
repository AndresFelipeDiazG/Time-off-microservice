export class EmployeeId {
  private constructor(private readonly value: string) {}

  static from(value: string): EmployeeId {
    if (!value || value.trim().length === 0) {
      throw new Error('EmployeeId cannot be empty');
    }
    return new EmployeeId(value.trim());
  }

  toString(): string {
    return this.value;
  }

  equals(other: EmployeeId): boolean {
    return this.value === other.value;
  }
}
