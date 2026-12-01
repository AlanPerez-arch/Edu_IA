import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const verifyPassword = (p: string, hash: string) => bcrypt.compare(p, hash);
// Hash ficticio para igualar tiempos cuando el usuario no existe
export const DUMMY_HASH = bcrypt.hashSync('eduia-dummy-password', 12);

/** Neutraliza inyección de fórmulas en CSV/Excel y escapa comillas. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(rows: Record<string, unknown>[], headers?: string[]): string {
  const h = headers ?? (rows[0] ? Object.keys(rows[0]) : []);
  return '\uFEFF' + [h.join(','), ...rows.map((r) => h.map((k) => csvCell(r[k])).join(','))].join('\r\n');
}
