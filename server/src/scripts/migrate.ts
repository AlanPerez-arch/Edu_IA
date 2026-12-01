import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db';

const dir = fileURLToPath(new URL('../../migrations', import.meta.url));
async function main() {
  await pool.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('insert into schema_migrations (name) values ($1)', [f]);
      await c.query('COMMIT');
      console.log('✔ aplicada', f);
    } catch (e) { await c.query('ROLLBACK'); console.error('✖ falló', f, (e as Error).message); process.exit(1); }
    finally { c.release(); }
  }
  console.log('Migraciones al día.');
  await pool.end();
}
main();
