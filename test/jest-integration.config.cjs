/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  testRegex: 'test/integration/.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  testEnvironment: 'node',
  testTimeout: 30000,
  // Integration tests touch real I/O — run serially.
  maxWorkers: 1,
};
