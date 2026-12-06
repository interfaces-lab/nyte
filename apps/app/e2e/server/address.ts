function e2ePort(value: string | undefined): number {
  if (value === undefined) return 5181;
  const port = Number(value);

  if (!/^\d+$/u.test(value) || port < 1 || port > 65_535) {
    throw new Error(`NYTE_E2E_PORT must be a TCP port from 1 to 65535, not "${value}"`);
  }

  return port;
}

export const E2E_PORT = e2ePort(process.env.NYTE_E2E_PORT);

export const E2E_ORIGIN = `http://127.0.0.1:${String(E2E_PORT)}`;
