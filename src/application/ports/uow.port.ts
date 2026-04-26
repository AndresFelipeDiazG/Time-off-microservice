export const UOW = Symbol('UOW');

/**
 * Opaque handle for an in-flight unit of work. Repositories and the outbox
 * receive this as a marker; only adapters know the concrete type.
 */
export interface UnitOfWork {
  readonly handle: unknown;
}

export interface UnitOfWorkRunner {
  run<T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}
