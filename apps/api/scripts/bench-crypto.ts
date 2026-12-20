import { performance } from 'node:perf_hooks';
import { hashPassword, verifyPassword } from '../src/lib/password.js';

async function main() {
  const sample = 'BenchPass123!';
  const iterationsList = [100_000, 60_000, 30_000];
  console.log('PBKDF2-HMAC-SHA256 CPU Timing Benchmark (Cloudflare Workers Free cap = 10 ms CPU/req)');
  console.log('--------------------------------------------------------------------------------------');

  for (const iterations of iterationsList) {
    const t0 = performance.now();
    const hash = await hashPassword(sample, iterations);
    const hashMs = performance.now() - t0;

    const t1 = performance.now();
    const ok = await verifyPassword(sample, hash);
    const verifyMs = performance.now() - t1;

    console.log(
      `iterations=${String(iterations).padStart(7)} | hash=${hashMs.toFixed(2)}ms | verify=${verifyMs.toFixed(2)}ms | ok=${ok}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
