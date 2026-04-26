export class LocationId {
  private constructor(private readonly value: string) {}

  static from(value: string): LocationId {
    if (!value || value.trim().length === 0) {
      throw new Error('LocationId cannot be empty');
    }
    return new LocationId(value.trim());
  }

  toString(): string {
    return this.value;
  }

  equals(other: LocationId): boolean {
    return this.value === other.value;
  }
}
