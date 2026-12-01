import { pool } from '../db';

const SENSITIVE = /pass|token|secret|hash|key|authorization/i;
function clean(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) if (!SENSITIVE.test(k)) out[k] = v;
  return out;
}

/** Registra un evento de auditoría. Nunca lanza: la auditoría no debe romper la operación. */
export async function audit(
  actorId: string | null,
  action: string,
  entityType: string | null = null,
  entityId: string | null = null,
  metadata: Record<string, unknown> = {},
) {
  try {
    await pool.query(
      'insert into audit_logs (actor_user_id, action, entity_type, entity_id, metadata) values ($1,$2,$3,$4,$5)',
      [actorId, action, entityType, entityId, JSON.stringify(clean(metadata))],
    );
  } catch (e) {
    console.error('audit error', (e as Error).message);
  }
}
