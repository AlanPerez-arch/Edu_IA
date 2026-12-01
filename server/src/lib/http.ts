import type { Request, Response, NextFunction } from 'express';
import { z, type ZodTypeAny } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public fields?: Record<string, string>) {
    super(message);
  }
}
export const bad = (m: string, fields?: Record<string, string>) => new HttpError(400, m, 'BAD_REQUEST', fields);
export const unauthorized = (m = 'Inicia sesión para continuar') => new HttpError(401, m, 'UNAUTHENTICATED');
export const forbidden = (m = 'No tienes permiso para realizar esta acción') => new HttpError(403, m, 'FORBIDDEN');
export const notFound = (m = 'No encontrado') => new HttpError(404, m, 'NOT_FOUND');
export const conflict = (m: string, code = 'CONFLICT') => new HttpError(409, m, code);

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) {
      const k = i.path.join('.') || '_';
      if (!fields[k]) fields[k] = i.message;
    }
    throw new HttpError(400, Object.values(fields)[0] ?? 'Datos inválidos', 'VALIDATION', fields);
  }
  return r.data;
}

export const uuid = z.string().uuid('Identificador inválido');

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code, fields: err.fields });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'El archivo supera el tamaño permitido', code: 'FILE_TOO_LARGE' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido', code: 'BAD_REQUEST' });
  if (err?.code === '22P02') return res.status(400).json({ error: 'Identificador o formato inválido', code: 'BAD_REQUEST' });
  if (err?.code === '23505') return res.status(409).json({ error: 'Ya existe un registro con esos datos', code: 'DUPLICATE' });
  if (err?.code === '23503') return res.status(409).json({ error: 'La operación referencia datos que no existen o están en uso', code: 'CONFLICT' });
  if (err?.code === '23514') return res.status(400).json({ error: 'Los datos no cumplen las restricciones del sistema', code: 'CONSTRAINT' });
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor', code: 'INTERNAL' });
}

export const clampInt = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
};
