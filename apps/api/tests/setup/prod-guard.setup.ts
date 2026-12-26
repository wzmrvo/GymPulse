import 'dotenv/config';
import { assertSafeDatabaseTarget } from '../../src/db/prod-guard.js';

// Guard every Vitest run (including all RLS integration suites) before any SQL runs.
assertSafeDatabaseTarget(process.env.DATABASE_URL, { label: 'Vitest test setup (DATABASE_URL)' });
assertSafeDatabaseTarget(process.env.DATABASE_APP_URL, { label: 'Vitest test setup (DATABASE_APP_URL)' });
