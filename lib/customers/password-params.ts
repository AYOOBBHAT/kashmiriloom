/** Production customer Argon2id parameters. Do not weaken for Workers. */
export const CUSTOMER_ARGON2ID = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19_456,
  hashLength: 32,
} as const;
