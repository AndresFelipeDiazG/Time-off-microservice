export class Days {
  private constructor(private readonly value: number) {}

  static of(value: number): Days {
    if (!Number.isFinite(value)) throw new Error(`Days must be finite, got ${value}`);
    if (value < 0) throw new Error(`Days must be non-negative, got ${value}`);
    return new Days(value);
  }

  static zero(): Days {
    return new Days(0);
  }

  toNumber(): number {
    return this.value;
  }

  add(other: Days): Days {
    return new Days(this.value + other.value);
  }

  subtract(other: Days): Days {
    return Days.of(this.value - other.value);
  }

  greaterThan(other: Days): boolean {
    return this.value > other.value;
  }

  greaterThanOrEqual(other: Days): boolean {
    return this.value >= other.value;
  }

  equals(other: Days): boolean {
    return this.value === other.value;
  }
}
