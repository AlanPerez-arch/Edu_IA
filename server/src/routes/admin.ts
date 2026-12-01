import { Router } from 'express';
import { z } from 'zod';
import { q, q1, tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError, bad, clampInt, notFound, parse, uuid } from '../lib/http';
import { clearSettingsCache } from '../lib/settings';
import { hashPassword, randomToken, toCsv } from '../lib/security';
import { requireRole } from '../middleware/auth';
import { sendInvite } from './auth';
import { aiStatus } from '../ai';

export const adminRouter = Router();
adminRouter.use(requireRole('admin'));

const ROLE_ENUM = z.enum(['admin', 'teacher', 'student']);
const LEVELS = z.enum(['primaria', 'secundaria', 'preparatoria', 'universidad']);

adminRouter.get('/users', async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 10000);
  const size = 20;
  const search = String(req.query.search ?? '').trim().slice(0, 100);
  const role = ROLE_ENUM.safeParse(req.query.role).data ?? null;
  const status = z.enum(['pending', 'active', 'suspended', 'deactivated']).safeParse(req.query.status).data ?? null;
  const where = `u.deleted_at is null and ($1::text = '' or u.full_name ilike '%'||$1||'%' or u.email ilike '%'||$1||'%')
    and ($2::user_role is null or u.role = $2) and ($3::account_status is null or u.account_status = $3)`;
  const total = (await q1(`select count(*)::int n from users u where ${where}`, [search, role, status]))!.n;
  const rows = await q(`select u.id, u.full_name, u.email, u.role, u.account_status, u.email_verified_at, u.created_at, l.name as level_name, l.code as level_code
      from users u left join educational_levels l on l.id=u.educational_level_id where ${where}
      order by u.created_at desc limit ${size} offset ${(page - 1) * size}`, [search, role, status]);
  res.json({ total, page, pageSize: size, items: rows.map((r) => ({ id: r.id, fullName: r.full_name, email: r.email, role: r.role, status: r.account_status, emailVerified: !!r.email_verified_at, level: r.level_name, levelCode: r.level_code, createdAt: r.created_at })) });
});

adminRouter.post('/users', async (req, res) => {
  const b = parse(z.object({
    fullName: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email('Correo inválido'),
    role: ROLE_ENUM, levelCode: LEVELS.optional(),
  }), req.body);
  if (b.role === 'student' && !b.levelCode) throw bad('Selecciona el nivel educativo del estudiante', { levelCode: 'Requerido' });
  const u = await tx(async (c) => {
    const lvl = b.levelCode ? (await c.query('select id from educational_levels where code=$1', [b.levelCode])).rows[0] : null;
    // Contraseña aleatoria inutilizable: la persona la define con el enlace de invitación
    const user = (await c.query(
      `insert into users (full_name, email, password_hash, role, educational_level_id, account_status, terms_accepted_at, privacy_accepted_at)
       values ($1,$2,$3,$4,$5,'pending',null,null) returning id, email, full_name`,
      [b.fullName, b.email, await hashPassword(randomToken(24)), b.role, lvl?.id ?? null])).rows[0];
    await c.query('insert into user_settings (user_id) values ($1)', [user.id]);
    if (lvl) await c.query('insert into user_level_history (user_id, to_level_id) values ($1,$2)', [user.id, lvl.id]);
    return user;
  }).catch((e) => { if (e?.code === '23505') throw new HttpError(409, 'Ese correo ya está registrado', 'DUPLICATE'); throw e; });
  await sendInvite(u);
  await audit(req.user!.id, 'admin.user_create', 'user', u.id, { role: b.role });
  res.status(201).json({ id: u.id });
});

adminRouter.patch('/users/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ fullName: z.string().trim().min(2).max(120).optional(), role: ROLE_ENUM.optional(), levelCode: LEVELS.optional() }), req.body);
  if (id === req.user!.id && b.role && b.role !== 'admin') throw new HttpError(409, 'No puedes quitarte tu propio rol de administrador', 'CONFLICT');
  await tx(async (c) => {
    const cur = (await c.query('select role, educational_level_id from users where id=$1 and deleted_at is null for update', [id])).rows[0];
    if (!cur) throw notFound('Usuario no encontrado');
    let levelId = cur.educational_level_id;
    if (b.levelCode) {
      const l = (await c.query('select id from educational_levels where code=$1', [b.levelCode])).rows[0];
      if (l && l.id !== levelId) {
        await c.query('insert into user_level_history (user_id, from_level_id, to_level_id) values ($1,$2,$3)', [id, levelId, l.id]);
        levelId = l.id;
      }
    }
    const role = b.role ?? cur.role;
    if (role === 'student' && !levelId) throw bad('Un estudiante requiere nivel educativo');
    await c.query('update users set full_name=coalesce($2,full_name), role=$3, educational_level_id=$4 where id=$1', [id, b.fullName ?? null, role, levelId]);
    if (b.role && b.role !== cur.role) await c.query('update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [id]);
  });
  await audit(req.user!.id, 'admin.user_update', 'user', id, { ...b });
  res.json({ ok: true });
});

for (const [path, status, action] of [['suspend', 'suspended', 'admin.user_suspend'], ['reactivate', 'active', 'admin.user_reactivate']] as const) {
  adminRouter.post(`/users/:id/${path}`, async (req, res) => {
    const id = parse(uuid, req.params.id);
    if (id === req.user!.id) throw new HttpError(409, 'No puedes cambiar el estado de tu propia cuenta', 'CONFLICT');
    const r = await q('update users set account_status=$2, locked_until=null, failed_login_count=0 where id=$1 and deleted_at is null returning id', [id, status]);
    if (!r.length) throw notFound('Usuario no encontrado');
    if (status === 'suspended') await q('update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [id]);
    await audit(req.user!.id, action, 'user', id);
    res.json({ ok: true });
  });
}

// ===== Catálogos =====
adminRouter.get('/levels', async (_req, res) => {
  res.json(await q('select id, code, name, description, sort_order as "sortOrder", status from educational_levels order by sort_order'));
});
adminRouter.patch('/levels/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().max(300).optional(), status: z.enum(['active', 'inactive']).optional(), sortOrder: z.number().int().min(0).max(99).optional() }), req.body);
  const r = await q('update educational_levels set name=coalesce($2,name), description=coalesce($3,description), status=coalesce($4,status), sort_order=coalesce($5,sort_order) where id=$1 returning id', [id, b.name ?? null, b.description ?? null, b.status ?? null, b.sortOrder ?? null]);
  if (!r.length) throw notFound();
  await audit(req.user!.id, 'admin.level_update', 'level', id, { ...b });
  res.json({ ok: true });
});
adminRouter.get('/subjects', async (_req, res) => {
  res.json(await q(`select s.id, s.name, s.description, s.knowledge_area as "knowledgeArea", s.status, l.name as "levelName", s.educational_level_id as "levelId"
    from subjects s join educational_levels l on l.id=s.educational_level_id order by l.sort_order, s.name`));
});
adminRouter.post('/subjects', async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2).max(100), description: z.string().max(300).optional().default(''), knowledgeArea: z.string().max(80).optional().default(''), levelId: uuid }), req.body);
  const r = await q1('insert into subjects (name, description, knowledge_area, educational_level_id, created_by) values ($1,$2,$3,$4,$5) returning id', [b.name, b.description, b.knowledgeArea, b.levelId, req.user!.id]);
  await audit(req.user!.id, 'admin.subject_create', 'subject', r!.id);
  res.status(201).json({ id: r!.id });
});
adminRouter.patch('/subjects/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ name: z.string().trim().min(2).max(100).optional(), description: z.string().max(300).optional(), knowledgeArea: z.string().max(80).optional(), status: z.enum(['active', 'inactive']).optional() }), req.body);
  const r = await q('update subjects set name=coalesce($2,name), description=coalesce($3,description), knowledge_area=coalesce($4,knowledge_area), status=coalesce($5,status) where id=$1 returning id', [id, b.name ?? null, b.description ?? null, b.knowledgeArea ?? null, b.status ?? null]);
  if (!r.length) throw notFound();
  await audit(req.user!.id, 'admin.subject_update', 'subject', id, { ...b });
  res.json({ ok: true });
});

// ===== Cursos (publicar / desactivar) =====
adminRouter.get('/courses', async (_req, res) => {
  res.json(await q(`select c.id, c.title, c.status, c.created_at as "createdAt", u.full_name as teacher, l.name as level,
      (select count(*)::int from course_enrollments e where e.course_id=c.id and e.enrollment_status='active') as students
    from courses c join users u on u.id=c.teacher_id join educational_levels l on l.id=c.educational_level_id order by c.created_at desc limit 200`));
});
adminRouter.post('/courses/:id/status', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { status } = parse(z.object({ status: z.enum(['draft', 'published', 'inactive']) }), req.body);
  const r = await q(`update courses set status=$2, published_at = case when $2='published' then coalesce(published_at, now()) else published_at end where id=$1 returning id`, [id, status]);
  if (!r.length) throw notFound();
  await audit(req.user!.id, 'admin.course_status', 'course', id, { status });
  res.json({ ok: true });
});

// ===== Auditoría, configuración, IA, reportes =====
adminRouter.get('/audit', async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 10000);
  const action = String(req.query.action ?? '').slice(0, 60);
  const rows = await q(`select a.id, a.action, a.entity_type, a.entity_id, a.metadata, a.created_at, u.full_name as actor
    from audit_logs a left join users u on u.id=a.actor_user_id where ($1::text='' or a.action like $1::text||'%')
    order by a.created_at desc limit 50 offset ${(page - 1) * 50}`, [action]);
  res.json({ page, items: rows });
});

const SETTINGS = {
  ai_enabled: z.boolean(),
  ai_hourly_limit: z.number().int().min(1).max(1000),
  max_upload_mb: z.number().int().min(1).max(25),
  registration_open: z.boolean(),
  completion_criteria: z.object({ minScorePct: z.number().int().min(1).max(100), allowManualCompletion: z.boolean() }),
} as const;
adminRouter.get('/settings', async (_req, res) => {
  const rows = await q('select key, value from platform_settings');
  res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])), ai: await aiStatus() });
});
adminRouter.put('/settings/:key', async (req, res) => {
  const key = req.params.key as keyof typeof SETTINGS;
  if (!(key in SETTINGS)) throw notFound('Parámetro desconocido');
  const value = parse(SETTINGS[key], req.body?.value);
  await q(`insert into platform_settings (key, value, updated_by) values ($1,$2,$3)
           on conflict (key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()`, [key, JSON.stringify(value), req.user!.id]);
  clearSettingsCache();
  await audit(req.user!.id, 'admin.setting_update', 'setting', key, { value });
  res.json({ ok: true });
});

adminRouter.get('/ai-stats', async (_req, res) => {
  res.json({
    status: await aiStatus(),
    totals: await q1(`select count(*) filter (where sender_type='user')::int as questions, count(*) filter (where sender_type='assistant')::int as answers,
      coalesce(sum((token_usage->>'inputTokens')::int),0)::int as "inputTokens", coalesce(sum((token_usage->>'outputTokens')::int),0)::int as "outputTokens",
      count(distinct c.user_id)::int as users
      from ai_messages m join ai_conversations c on c.id=m.conversation_id where m.created_at > now() - interval '30 days'`),
    daily: await q(`select to_char(d, 'YYYY-MM-DD') as day, count(m.id)::int as n from generate_series(current_date - 13, current_date, '1 day') d
      left join ai_messages m on m.created_at::date = d and m.sender_type='user' group by d order by d`),
  });
});

const REPORTS: Record<string, { sql: string; headers: string[] }> = {
  users: { sql: `select u.full_name as nombre, u.email as correo, u.role as rol, u.account_status as estado, l.name as nivel, u.created_at as creado
      from users u left join educational_levels l on l.id=u.educational_level_id where u.deleted_at is null order by u.created_at`, headers: ['nombre', 'correo', 'rol', 'estado', 'nivel', 'creado'] },
  enrollments: { sql: `select c.title as curso, s.full_name as estudiante, e.enrollment_status as estado, e.enrolled_at as inscrito
      from course_enrollments e join courses c on c.id=e.course_id join users s on s.id=e.student_id order by e.enrolled_at`, headers: ['curso', 'estudiante', 'estado', 'inscrito'] },
  ai_usage: { sql: `select m.created_at::date as fecha, count(*) filter (where sender_type='user') as preguntas, count(distinct c.user_id) as usuarios
      from ai_messages m join ai_conversations c on c.id=m.conversation_id group by 1 order by 1`, headers: ['fecha', 'preguntas', 'usuarios'] },
};
adminRouter.get('/reports/:kind', async (req, res) => {
  const r = REPORTS[req.params.kind];
  if (!r) throw notFound('Reporte desconocido');
  await audit(req.user!.id, 'admin.report_export', 'report', req.params.kind);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="eduia-${req.params.kind}.csv"`);
  res.send(toCsv(await q(r.sql), r.headers));
});

adminRouter.post('/notifications', async (req, res) => {
  const b = parse(z.object({ title: z.string().trim().min(2).max(120), message: z.string().trim().min(2).max(1000), role: ROLE_ENUM.optional() }), req.body);
  const r = await q(`insert into notifications (user_id, title, message, notification_type)
    select id, $1, $2, 'academic' from users where account_status='active' and deleted_at is null and ($3::user_role is null or role=$3) returning id`, [b.title, b.message, b.role ?? null]);
  await audit(req.user!.id, 'admin.broadcast', 'notification', null, { recipients: r.length });
  res.json({ sent: r.length });
});

adminRouter.get('/dashboard', async (_req, res) => {
  const users = await q1(`select count(*)::int total, count(*) filter (where account_status='active')::int active,
      count(*) filter (where account_status<>'active')::int inactive, count(*) filter (where role='student')::int students,
      count(*) filter (where role='teacher')::int teachers from users where deleted_at is null`);
  const content = await q1(`select (select count(*)::int from courses where status='published') as "publishedCourses",
      (select count(*)::int from personal_syllabi where deleted_at is null and status in ('active','completed')) as syllabi`);
  const academic = await q1(`select (select count(*)::int from student_progress where status='completed') as "completedItems",
      (select count(*)::int from assessment_attempts where status='graded') as attempts,
      (select round(avg(score))::int from assessment_attempts where status='graded') as "avgScore"`);
  const ai = await q1(`select count(*)::int as "questions30d" from ai_messages where sender_type='user' and created_at > now() - interval '30 days'`);
  const activity = await q(`select to_char(d,'YYYY-MM-DD') as day,
      (select count(*)::int from learning_activity a where a.created_at::date=d) as activity,
      (select count(*)::int from users u where u.created_at::date=d) as signups
    from generate_series(current_date-13, current_date, '1 day') d order by d`);
  const recent = await q(`select a.action, a.created_at, u.full_name as actor from audit_logs a left join users u on u.id=a.actor_user_id order by a.created_at desc limit 8`);
  const ais = await aiStatus();
  const alerts: { level: 'warn' | 'info'; text: string; link?: string }[] = [];
  if (!ais.available) alerts.push({ level: 'warn', text: ais.message!, link: '/admin/settings' });
  const pend = (await q1(`select count(*)::int n from users where account_status='pending' and deleted_at is null`))!.n;
  if (pend) alerts.push({ level: 'info', text: `${pend} cuenta(s) pendientes de verificación o activación`, link: '/admin/users' });
  const fails = (await q1(`select count(*)::int n from audit_logs where action='auth.login_failed' and created_at > now() - interval '24 hours'`))!.n;
  if (fails >= 10) alerts.push({ level: 'warn', text: `${fails} intentos de acceso fallidos en las últimas 24 horas`, link: '/admin/audit' });
  const docFails = (await q1(`select count(*)::int n from uploaded_documents where processing_status='failed' and created_at > now() - interval '7 days'`))!.n;
  if (docFails) alerts.push({ level: 'info', text: `${docFails} documento(s) no pudieron procesarse esta semana` });
  res.json({ users, content, academic, ai, activity, recent, alerts, aiStatus: ais });
});
