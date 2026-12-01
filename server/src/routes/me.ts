import { Router } from 'express';
import { z } from 'zod';
import { q, q1, tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError, bad, notFound, parse, uuid } from '../lib/http';
import { hashPassword, verifyPassword } from '../lib/security';
import { getUserWithSettings } from '../lib/users';
import { clearSessionCookie, requireAuth, requireRole } from '../middleware/auth';
import { passwordSchema, sendVerification } from './auth';
import { config } from '../config';

export const meRouter = Router();
meRouter.use(requireAuth);

meRouter.get('/', async (req, res) => res.json(await getUserWithSettings(req.user!.id)));

const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/\S+$/i.test(v), 'La URL debe empezar con https://');
const avatar = z.union([z.string().regex(/^tone:[1-8]$/, 'Avatar inválido'), httpsUrl]).nullable();

meRouter.patch('/profile', async (req, res) => {
  const b = parse(z.object({
    fullName: z.string().trim().min(2, 'Escribe tu nombre').max(120).optional(),
    bio: z.string().max(500).optional(),
    institution: z.string().max(160).optional(),
    avatarUrl: avatar.optional(),
  }), req.body);
  await q(`update users set full_name = coalesce($2, full_name), bio = coalesce($3, bio), institution = coalesce($4, institution),
           avatar_url = case when $5::boolean then $6 else avatar_url end where id = $1`,
    [req.user!.id, b.fullName ?? null, b.bio ?? null, b.institution ?? null, b.avatarUrl !== undefined, b.avatarUrl ?? null]);
  await audit(req.user!.id, 'profile.update', 'user', req.user!.id, { fields: Object.keys(b) });
  res.json(await getUserWithSettings(req.user!.id));
});

// Cambio de nivel educativo: solo estudiantes, valida el catálogo y conserva el historial académico
meRouter.patch('/level', requireRole('student'), async (req, res) => {
  const b = parse(z.object({ levelCode: z.enum(['primaria', 'secundaria', 'preparatoria', 'universidad']) }), req.body);
  await tx(async (c) => {
    const lvl = (await c.query(`select id from educational_levels where code=$1 and status='active'`, [b.levelCode])).rows[0];
    if (!lvl) throw bad('Nivel educativo no disponible');
    const cur = (await c.query('select educational_level_id from users where id=$1', [req.user!.id])).rows[0];
    if (cur.educational_level_id === lvl.id) return;
    await c.query('update users set educational_level_id=$2 where id=$1', [req.user!.id, lvl.id]);
    await c.query('insert into user_level_history (user_id, from_level_id, to_level_id) values ($1,$2,$3)', [req.user!.id, cur.educational_level_id, lvl.id]);
  });
  await audit(req.user!.id, 'profile.level_change', 'user', req.user!.id, { to: b.levelCode });
  res.json(await getUserWithSettings(req.user!.id));
});

// Cambio de correo: dato sensible, exige contraseña actual y reverifica
meRouter.patch('/email', async (req, res) => {
  const b = parse(z.object({ newEmail: z.string().trim().toLowerCase().email('Correo inválido'), password: z.string().min(1) }), req.body);
  const u = await q1('select id, full_name, password_hash from users where id=$1', [req.user!.id]);
  if (!u || !(await verifyPassword(b.password, u.password_hash))) throw new HttpError(403, 'Contraseña incorrecta', 'BAD_CREDENTIALS');
  await q('update users set email=$2, email_verified_at=null where id=$1', [u.id, b.newEmail]);
  await sendVerification({ id: u.id, email: b.newEmail, full_name: u.full_name });
  await audit(u.id, 'profile.email_change', 'user', u.id);
  res.json(await getUserWithSettings(u.id));
});

const notifPrefs = z.object({
  progress: z.boolean(), reminders: z.boolean(), assessments: z.boolean(), academic: z.boolean(), email: z.boolean(),
  frequency: z.enum(['daily', 'weekly', 'off']),
});
const learnPrefs = z.object({
  subjects: z.array(z.string().max(60)).max(20), goals: z.string().max(500),
  studyTime: z.enum(['morning', 'afternoon', 'evening', 'night']),
  explanationStyle: z.enum(['brief', 'balanced', 'detailed']),
  preferred: z.array(z.enum(['examples', 'exercises', 'summaries'])).max(3),
});
const privPrefs = z.object({
  shareProgressWithTeachers: z.boolean(),
  aiHistoryRetentionDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.literal(0)]), // 0 = hasta que yo lo borre
});

meRouter.patch('/settings', async (req, res) => {
  const b = parse(z.object({
    theme: z.enum(['light', 'dark', 'system']).optional(),
    language: z.enum(['es', 'en']).optional(),
    timezone: z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat('es', { timeZone: tz }); return true; } catch { return false; } }, 'Zona horaria inválida').optional(),
    textSize: z.enum(['small', 'medium', 'large', 'xlarge']).optional(),
    reduceMotion: z.boolean().optional(),
    notificationPreferences: notifPrefs.partial().optional(),
    learningPreferences: learnPrefs.partial().optional(),
    privacyPreferences: privPrefs.partial().optional(),
  }), req.body);
  const cur = await q1('select * from user_settings where user_id=$1', [req.user!.id]);
  if (!cur) throw notFound();
  const np = notifPrefs.parse({ ...cur.notification_preferences, ...b.notificationPreferences });
  const lp = learnPrefs.parse({ ...cur.learning_preferences, ...b.learningPreferences });
  const pp = privPrefs.parse({ ...cur.privacy_preferences, ...b.privacyPreferences });
  await q(`update user_settings set theme=$2, language=$3, timezone=$4, text_size=$5, reduce_motion=$6,
           notification_preferences=$7, learning_preferences=$8, privacy_preferences=$9 where user_id=$1`,
    [req.user!.id, b.theme ?? cur.theme, b.language ?? cur.language, b.timezone ?? cur.timezone, b.textSize ?? cur.text_size,
     b.reduceMotion ?? cur.reduce_motion, JSON.stringify(np), JSON.stringify(lp), JSON.stringify(pp)]);
  res.json(await getUserWithSettings(req.user!.id));
});

meRouter.post('/password', async (req, res) => {
  const b = parse(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  const u = await q1('select password_hash from users where id=$1', [req.user!.id]);
  if (!u || !(await verifyPassword(b.currentPassword, u.password_hash))) throw new HttpError(403, 'La contraseña actual es incorrecta', 'BAD_CREDENTIALS', { currentPassword: 'Incorrecta' });
  await q('update users set password_hash=$2 where id=$1', [req.user!.id, await hashPassword(b.newPassword)]);
  await q('update auth_sessions set revoked_at=now() where user_id=$1 and id<>$2 and revoked_at is null', [req.user!.id, req.sessionId]);
  await audit(req.user!.id, 'auth.password_change', 'user', req.user!.id);
  res.json({ ok: true });
});

meRouter.get('/sessions', async (req, res) => {
  const rows = await q(`select id, user_agent, ip, created_at, last_seen_at from auth_sessions
    where user_id=$1 and revoked_at is null and expires_at>now() order by last_seen_at desc`, [req.user!.id]);
  res.json(rows.map((r) => ({ id: r.id, userAgent: r.user_agent, ip: r.ip, createdAt: r.created_at, lastSeenAt: r.last_seen_at, current: r.id === req.sessionId })));
});
meRouter.post('/sessions/revoke-others', async (req, res) => {
  await q('update auth_sessions set revoked_at=now() where user_id=$1 and id<>$2 and revoked_at is null', [req.user!.id, req.sessionId]);
  await audit(req.user!.id, 'auth.sessions_revoked', 'user', req.user!.id);
  res.json({ ok: true });
});
meRouter.delete('/sessions/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await q('update auth_sessions set revoked_at=now() where id=$1 and user_id=$2', [id, req.user!.id]);
  if (id === req.sessionId) clearSessionCookie(res);
  res.json({ ok: true });
});

meRouter.get('/security-events', async (req, res) => {
  const rows = await q(`select action, created_at, metadata from audit_logs
    where (actor_user_id=$1 or (entity_type='user' and entity_id=$1::text)) and action like 'auth.%' order by created_at desc limit 25`, [req.user!.id]);
  res.json(rows.map((r) => ({ action: r.action, at: r.created_at })));
});

// Copia de los datos personales (JSON descargable)
meRouter.get('/export', async (req, res) => {
  const id = req.user!.id;
  const data = {
    exportedAt: new Date().toISOString(),
    account: (await getUserWithSettings(id)),
    syllabi: await q('select * from personal_syllabi where user_id=$1 and deleted_at is null', [id]),
    topics: await q(`select t.* from syllabus_topics t join personal_syllabi s on s.id=t.syllabus_id where s.user_id=$1`, [id]),
    progress: await q('select * from student_progress where user_id=$1', [id]),
    goals: await q('select * from study_goals where user_id=$1', [id]),
    documents: await q('select id, file_name, file_type, file_size, created_at from uploaded_documents where user_id=$1', [id]),
    conversations: await q('select * from ai_conversations where user_id=$1', [id]),
    messages: await q(`select m.* from ai_messages m join ai_conversations c on c.id=m.conversation_id where c.user_id=$1 order by m.created_at`, [id]),
    attempts: await q('select * from assessment_attempts where student_id=$1', [id]),
    answers: await q(`select a.* from assessment_answers a join assessment_attempts t on t.id=a.attempt_id where t.student_id=$1`, [id]),
    enrollments: await q('select * from course_enrollments where student_id=$1', [id]),
  };
  await audit(id, 'privacy.data_export', 'user', id);
  res.setHeader('Content-Disposition', 'attachment; filename="eduia-mis-datos.json"');
  res.json(data);
});

meRouter.delete('/ai-history', async (req, res) => {
  const r = await q('delete from ai_conversations where user_id=$1 returning id', [req.user!.id]);
  await audit(req.user!.id, 'privacy.ai_history_deleted', 'user', req.user!.id, { conversations: r.length });
  res.json({ deleted: r.length });
});

// Solicitud de eliminación: se desactiva de inmediato y se anonimiza tras 30 días (npm run purge)
meRouter.post('/delete-account', async (req, res) => {
  const b = parse(z.object({ password: z.string().min(1), confirm: z.literal('ELIMINAR', { errorMap: () => ({ message: 'Escribe ELIMINAR para confirmar' }) }) }), req.body);
  if (req.user!.role === 'admin') throw new HttpError(403, 'Las cuentas de administrador no pueden eliminarse desde el perfil', 'FORBIDDEN');
  const u = await q1('select password_hash from users where id=$1', [req.user!.id]);
  if (!u || !(await verifyPassword(b.password, u.password_hash))) throw new HttpError(403, 'Contraseña incorrecta', 'BAD_CREDENTIALS');
  await tx(async (c) => {
    await c.query(`update users set account_status='deactivated', deletion_scheduled_at = now() + interval '30 days' where id=$1`, [req.user!.id]);
    await c.query('update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [req.user!.id]);
  });
  await audit(req.user!.id, 'account.deletion_requested', 'user', req.user!.id);
  clearSessionCookie(res);
  res.json({ ok: true, message: 'Tu cuenta fue desactivada y sus datos se eliminarán en 30 días.' });
});

// ===== Notificaciones =====
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);
notificationsRouter.get('/', async (req, res) => {
  const rows = await q(`select id, title, message, notification_type, link, read_at, created_at from notifications
    where user_id=$1 order by created_at desc limit 100`, [req.user!.id]);
  const unread = rows.filter((r) => !r.read_at).length;
  res.json({ unread, items: rows.map((r) => ({ id: r.id, title: r.title, message: r.message, type: r.notification_type, link: r.link, read: !!r.read_at, createdAt: r.created_at })) });
});
notificationsRouter.post('/read-all', async (req, res) => {
  await q('update notifications set read_at=now() where user_id=$1 and read_at is null', [req.user!.id]);
  res.json({ ok: true });
});
notificationsRouter.post('/:id/read', async (req, res) => {
  await q('update notifications set read_at=now() where id=$1 and user_id=$2 and read_at is null', [parse(uuid, req.params.id), req.user!.id]);
  res.json({ ok: true });
});
void config;
