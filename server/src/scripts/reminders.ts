// Recordatorios de estudio: ejecutar con un programador (cron) según la frecuencia deseada.
import { pool } from '../db';
import { sendMail } from '../lib/mailer';

async function main() {
  const q = await pool.query(`
    select u.id, u.email, u.full_name, s.id as syllabus_id, s.title, us.notification_preferences as np
      from users u join user_settings us on us.user_id=u.id join personal_syllabi s on s.user_id=u.id and s.status='active' and s.deleted_at is null
     where u.account_status='active' and u.role='student'
       and coalesce((us.notification_preferences->>'reminders')::boolean, true)
       and us.notification_preferences->>'frequency' <> 'off'
       and not exists (select 1 from learning_activity a where a.user_id=u.id and a.syllabus_id=s.id and a.created_at > now() - (case when us.notification_preferences->>'frequency'='weekly' then interval '7 days' else interval '1 day' end))
       and not exists (select 1 from notifications n where n.user_id=u.id and n.notification_type='reminder' and n.created_at > now() - interval '20 hours')`);
  for (const r of q.rows) {
    await pool.query(`insert into notifications (user_id, title, message, notification_type, link) values ($1,'Es hora de estudiar',$2,'reminder',$3)`, [r.id, `Sigue con "${r.title}": unos minutos hoy marcan la diferencia.`, `/tutor/${r.syllabus_id}`]);
    if (r.np?.email) await sendMail(r.email, 'Recordatorio de estudio en EduIA', `Hola ${r.full_name}, sigue con "${r.title}" cuando puedas.`);
  }
  console.log(`Recordatorios creados: ${q.rows.length}`);
  await pool.end();
}
main();
