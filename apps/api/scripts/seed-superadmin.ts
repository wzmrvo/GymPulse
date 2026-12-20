import 'dotenv/config';
import pg from 'pg';
import { hashPassword } from '../src/lib/password.js';

const { Pool } = pg;

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const inline = process.argv.find((a) => a.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : undefined;
}

async function main(): Promise<void> {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl) {
    console.error('Missing DATABASE_URL in environment (.env). Refusing to run.');
    process.exit(1);
  }

  const email = (getArg('--email') ?? process.env.SUPERADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = getArg('--password') ?? process.env.SUPERADMIN_PASSWORD ?? '';
  const fullName = (getArg('--name') ?? process.env.SUPERADMIN_NAME ?? 'Platform Super Admin').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error(
      'Valid email is required. Pass SUPERADMIN_EMAIL env var or --email <email@domain>.',
    );
    process.exit(1);
  }
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    console.error(
      'Password must be at least 10 characters and include at least one letter and one number.',
    );
    process.exit(1);
  }

  const needsSsl =
    adminUrl.includes('.neon.tech') ||
    adminUrl.includes('sslmode=require') ||
    adminUrl.includes('sslmode=verify-full');

  const pool = new Pool({
    connectionString: adminUrl,
    max: 1,
    ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
  });

  try {
    const passwordHash = await hashPassword(password);
    const existing = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 LIMIT 1',
      [email],
    );

    if (existing.rows[0]) {
      await pool.query(
        `UPDATE users
            SET password_hash = $1,
                full_name = $2,
                is_platform_admin = true,
                status = 'active',
                updated_at = now()
          WHERE id = $3`,
        [passwordHash, fullName, existing.rows[0].id],
      );
      console.log(`Super Admin updated and activated: ${email} (id=${existing.rows[0].id})`);
    } else {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin, status)
         VALUES ($1, $2, $3, $4, true, 'active')`,
        [id, email, passwordHash, fullName],
      );
      console.log(`Super Admin created: ${email} (id=${id})`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Failed to seed Super Admin:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
