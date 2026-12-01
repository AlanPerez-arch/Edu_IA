import pg from 'pg';
import { config } from './config';

pg.types.setTypeParser(20, (v) => Number(v));      // bigint
pg.types.setTypeParser(1700, (v) => Number(v));    // numeric
pg.types.setTypeParser(1082, (v) => v);            // date -> 'YYYY-MM-DD'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  return (await pool.query(text, params)).rows as T[];
}
export async function q1<T = any>(text: string, params: any[] = []): Promise<T | null> {
  return ((await pool.query(text, params)).rows[0] as T) ?? null;
}
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
