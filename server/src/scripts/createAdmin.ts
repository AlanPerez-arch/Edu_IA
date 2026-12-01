// Uso: npm run create-admin -- correo@dominio.com "Nombre Apellido" "ContraseñaSegura123"
import { pool } from '../db';
import { hashPassword } from '../lib/security';
import { passwordSchema } from '../routes/auth';

async function main() {
  const [email, name, password] = process.argv.slice(2);
  if (!email || !name || !password) { console.error('Uso: npm run create-admin -- <correo> "<nombre>" "<contraseña>"'); process.exit(1); }
  const p = passwordSchema.safeParse(password);
  if (!p.success) { console.error(p.error.issues[0].message); process.exit(1); }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const u = (await c.query(`insert into users (full_name, email, password_hash, role, account_status, email_verified_at, terms_accepted_at, privacy_accepted_at)
      values ($1,lower($2),$3,'admin','active',now(),now(),now()) returning id`, [name, email, await hashPassword(password)])).rows[0];
    await c.query('insert into user_settings (user_id) values ($1)', [u.id]);
    await c.query(`insert into audit_logs (actor_user_id, action, entity_type, entity_id) values ($1,'admin.bootstrap','user',$1::text)`, [u.id]);
    await c.query('COMMIT');
    console.log('✔ Administrador creado:', email);
  } catch (e: any) { await c.query('ROLLBACK'); console.error(e.code === '23505' ? 'Ese correo ya existe.' : e.message); process.exit(1); }
  finally { c.release(); await pool.end(); }
}
main();
