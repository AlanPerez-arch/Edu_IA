// Política de conservación: ejecutar a diario (cron). Anonimiza cuentas con eliminación vencida y borra historial de IA caducado.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { pool } from '../db';

async function main() {
  const due = (await pool.query(`select id from users where deletion_scheduled_at is not null and deletion_scheduled_at < now() and deleted_at is null`)).rows;
  for (const { id } of due) {
    const docs = (await pool.query('select storage_path from uploaded_documents where user_id=$1', [id])).rows;
    for (const d of docs) await fs.rm(path.resolve(config.uploadDir, d.storage_path), { force: true });
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('delete from ai_conversations where user_id=$1', [id]);
      await c.query('delete from personal_syllabi where user_id=$1', [id]);
      await c.query('delete from uploaded_documents where user_id=$1', [id]);
      await c.query('delete from auth_sessions where user_id=$1', [id]);
      await c.query('delete from notifications where user_id=$1', [id]);
      await c.query(`update users set full_name='Usuario eliminado', email='deleted-'||id||'@eduia.invalid', password_hash='!', avatar_url=null, bio='', institution='',
        birth_date=null, guardian_email=null, account_status='deactivated', deleted_at=now() where id=$1`, [id]);
      await c.query(`insert into audit_logs (action, entity_type, entity_id) values ('account.purged','user',$1)`, [id]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); console.error('Error purgando', id, (e as Error).message); } finally { c.release(); }
  }
  const old = await pool.query(`delete from ai_conversations c using user_settings s where s.user_id=c.user_id
    and (s.privacy_preferences->>'aiHistoryRetentionDays')::int > 0
    and c.updated_at < now() - ((s.privacy_preferences->>'aiHistoryRetentionDays')::int || ' days')::interval returning c.id`);
  await pool.query(`delete from auth_sessions where expires_at < now() - interval '30 days'`);
  await pool.query(`delete from email_tokens where expires_at < now() - interval '7 days'`);
  console.log(`Cuentas anonimizadas: ${due.length}. Conversaciones caducadas eliminadas: ${old.rowCount}.`);
  await pool.end();
}
main();
