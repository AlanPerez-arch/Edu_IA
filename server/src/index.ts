import { config } from './config';
import { createApp } from './app';
import { pool } from './db';
import { aiStatus } from './ai';
import { mailConfigured } from './lib/mailer';

async function main() {
  try {
    const r = await pool.query(`select to_regclass('public.users') as t`);
    if (!r.rows[0].t) { console.error('⚠  La base de datos no tiene las tablas. Ejecuta: npm run migrate'); process.exit(1); }
  } catch (e) {
    console.error('✖ No se pudo conectar a PostgreSQL:', (e as Error).message, '\n  Revisa DATABASE_URL en tu .env y que la base esté levantada (docker compose up -d db).');
    process.exit(1);
  }
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`EduIA API escuchando en http://localhost:${config.port}`);
    aiStatus().then((s) => console.log(s.available ? `IA: ${s.provider} / ${s.model}` : `IA: NO disponible (${s.message})`));
    if (!mailConfigured) console.log('Correo: SMTP no configurado; los enlaces de verificación/restablecimiento se imprimen en esta consola.');
  });
}
main();
