export async function retry<T>(work: () => Promise<T>, attempts = 4, baseMs = 250): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts) throw error;
      const wait = Math.min(baseMs * 2 ** (attempt - 1), 1000);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
