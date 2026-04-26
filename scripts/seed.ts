import 'reflect-metadata';

import { AppDataSource } from '../src/infrastructure/persistence/data-source';
import { BalanceSchema } from '../src/infrastructure/persistence/entities';

/**
 * Seed a few balance rows so the demo can run end-to-end without first
 * receiving an HCM batch sync. Mirrors the seed in mocks/hcm-mock/seeds/hcm-mock.json
 * so a request created here will succeed if dispatched to the mock.
 *
 * Run with `pnpm run seed`.
 */
async function main(): Promise<void> {
  await AppDataSource.initialize();

  const repo = AppDataSource.getRepository(BalanceSchema);
  const now = new Date().toISOString();

  const rows = [
    { employeeId: 'E-1001', locationId: 'L-NYC', hcmBalanceDays: 10 },
    { employeeId: 'E-1001', locationId: 'L-MAD', hcmBalanceDays: 22 },
    { employeeId: 'E-1002', locationId: 'L-NYC', hcmBalanceDays: 5  },
    { employeeId: 'E-1003', locationId: 'L-LON', hcmBalanceDays: 0  },
  ];

  for (const r of rows) {
    const exists = await repo.findOne({
      where: { employeeId: r.employeeId, locationId: r.locationId },
    });
    if (exists) {
      // eslint-disable-next-line no-console
      console.log(`skip (exists): ${r.employeeId} / ${r.locationId}`);
      continue;
    }
    await repo.insert({
      ...r,
      reservations: '[]',
      lastEventAt: now,
      lastSyncedAt: now,
      version: 1,
    });
    // eslint-disable-next-line no-console
    console.log(`seeded: ${r.employeeId} / ${r.locationId} = ${r.hcmBalanceDays} days`);
  }

  await AppDataSource.destroy();
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
