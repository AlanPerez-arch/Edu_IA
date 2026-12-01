// Pruebas de integración: requieren PostgreSQL. Define TEST_DATABASE_URL (base vacía y desechable).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const URL_DB = process.env.TEST_DATABASE_URL;
const d = URL_DB ? describe : describe.skip;

d('API (PostgreSQL real)', () => {
  let request: any; let pool: any; let student: any; let student2: any; let admin: any;
  const pw = 'Prueba12345';

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_DB;
    process.env.NODE_ENV = 'test';
    const db = await import('../src/db');
    pool = db.pool;
    await pool.query('drop schema public cascade; create schema public;');
    const fs = await import('node:fs'); const path = await import('node:path');
    const dir = path.resolve(__dirname, '../migrations');
    for (const f of fs.readdirSync(dir).sort()) await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    const { createApp } = await import('../src/app');
    const supertest = (await import('supertest')).default;
    const app = createApp();
    request = (agent?: any) => agent ?? supertest.agent(app);
    const { hashPassword } = await import('../src/lib/security');
    const a = (await pool.query(`insert into users (full_name,email,password_hash,role,account_status) values ('Admin','admin@t.com',$1,'admin','active') returning id`, [await hashPassword(pw)])).rows[0];
    await pool.query('insert into user_settings (user_id) values ($1)', [a.id]);
    const mk = async () => { const ag = supertest.agent(app); return ag; };
    student = await mk(); student2 = await mk(); admin = await mk();
  });
  afterAll(async () => { await pool?.end(); });

  const reg = (ag: any, email: string) => ag.post('/api/auth/register').send({ fullName: 'Ana Pérez', email, password: pw, levelCode: 'universidad', acceptTerms: true, acceptPrivacy: true });
  const login = (ag: any, email: string) => ag.post('/api/auth/login').send({ email, password: pw });

  it('registro público crea siempre un estudiante e inicia sesión', async () => {
    expect((await reg(student, 's1@t.com')).status).toBe(201);
    const r = await login(student, 's1@t.com');
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('student');
    expect(r.body.user.level.code).toBe('universidad');
    expect((await reg(student2, 's2@t.com')).status).toBe(201);
    await login(student2, 's2@t.com');
    expect((await login(admin, 'admin@t.com')).body.user.role).toBe('admin');
  });
  it('rechaza contraseña débil, términos sin aceptar y correo duplicado', async () => {
    const supertest = (await import('supertest')).default; const { createApp } = await import('../src/app'); const ag = supertest(createApp());
    expect((await ag.post('/api/auth/register').send({ fullName: 'X Y', email: 'x@t.com', password: 'corta', levelCode: 'universidad', acceptTerms: true, acceptPrivacy: true })).status).toBe(400);
    expect((await ag.post('/api/auth/register').send({ fullName: 'X Y', email: 'x@t.com', password: pw, levelCode: 'universidad', acceptTerms: false, acceptPrivacy: true })).status).toBe(400);
    expect((await ag.post('/api/auth/register').send({ fullName: 'X Y', email: 's1@t.com', password: pw, levelCode: 'universidad', acceptTerms: true, acceptPrivacy: true })).status).toBe(409);
  });
  it('rutas privadas exigen sesión y el rol limita el acceso', async () => {
    const supertest = (await import('supertest')).default; const { createApp } = await import('../src/app');
    expect((await supertest(createApp()).get('/api/me')).status).toBe(401);
    expect((await student.get('/api/admin/users')).status).toBe(403);
    expect((await student.post('/api/courses').send({ title: 'Curso', levelId: '00000000-0000-0000-0000-000000000000' })).status).toBe(403);
    expect((await admin.get('/api/admin/users')).status).toBe(200);
  });
  it('un usuario no puede asignarse rol de administrador desde su perfil', async () => {
    await student.patch('/api/me/profile').send({ role: 'admin' });
    expect((await student.get('/api/me')).body.user.role).toBe('student');
  });
  it('los temarios están aislados por usuario', async () => {
    const created = await student.post('/api/syllabi').send({ title: 'Álgebra', topics: [{ title: 'U1', children: [{ title: 'Ecuaciones' }] }] });
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect((await student.get(`/api/syllabi/${id}`)).status).toBe(200);
    expect((await student2.get(`/api/syllabi/${id}`)).status).toBe(404);
    expect((await student2.get(`/api/tutor/syllabi/${id}`)).status).toBe(404);
    expect((await student2.delete(`/api/syllabi/${id}`)).status).toBe(404);
  });
  it('el tutor informa indisponibilidad (503) cuando no hay IA configurada, sin simular respuestas', async () => {
    const list = await student.get('/api/syllabi');
    const id = list.body[0].id;
    expect((await student.post(`/api/tutor/syllabi/${id}/start`)).status).toBe(200);
    const r = await student.post(`/api/tutor/syllabi/${id}/chat`).send({ action: 'explain' });
    if (!process.env.ANTHROPIC_API_KEY && !process.env.OPENAI_API_KEY) { expect(r.status).toBe(503); expect(r.body.code).toBe('AI_UNAVAILABLE'); }
  });
  it('no se puede avanzar sin completar el tema y marcar como estudiado no da dominio', async () => {
    const id = (await student.get('/api/syllabi')).body[0].id;
    expect((await student.post(`/api/tutor/syllabi/${id}/advance`)).status).toBe(409);
    const st = await student.post(`/api/tutor/syllabi/${id}/mark-studied`);
    expect(st.status).toBe(200);
    expect(st.body.current.status).toBe('completed');
    expect(st.body.current.mastery).toBe('unassessed');
  });
  it('las respuestas correctas no se exponen antes de entregar', async () => {
    const lvl = (await pool.query(`select id from educational_levels where code='universidad'`)).rows[0].id;
    const t = (await pool.query(`insert into users (full_name,email,password_hash,role,account_status) values ('Doc','t@t.com','x','teacher','active') returning id`)).rows[0];
    const c = (await pool.query(`insert into courses (title,teacher_id,educational_level_id,status,published_at) values ('Curso X',$1,$2,'published',now()) returning id`, [t.id, lvl])).rows[0];
    const a = (await pool.query(`insert into assessments (owner_id,course_id,title,status) values ($1,$2,'Quiz','published') returning id`, [t.id, c.id])).rows[0];
    await pool.query(`insert into assessment_questions (assessment_id,question_text,question_type,options,correct_answer) values ($1,'¿2+2?','multiple_choice','["3","4"]','1')`, [a.id]);
    expect((await student.post(`/api/assessments/${a.id}/start`)).status).toBe(403); // no inscrito
    await student.post(`/api/courses/${c.id}/enroll`);
    const s = await student.post(`/api/assessments/${a.id}/start`);
    expect(s.status).toBe(200);
    expect(JSON.stringify(s.body)).not.toMatch(/correct/i);
    const q0 = s.body.questions[0].id;
    const sub = await student.post(`/api/attempts/${s.body.attemptId}/submit`).send({ answers: { [q0]: 1 } });
    expect(sub.body.score).toBe(100);
    expect(sub.body.results[0].correctAnswer).toBe(1);
    expect((await student2.get(`/api/attempts/${s.body.attemptId}`)).status).toBe(404);
  });
  it('las preferencias persisten tras cerrar sesión', async () => {
    await student.patch('/api/me/settings').send({ theme: 'dark', textSize: 'large' });
    await student.post('/api/auth/logout');
    await login(student, 's1@t.com');
    const me = await student.get('/api/me');
    expect(me.body.settings.theme).toBe('dark');
    expect(me.body.settings.textSize).toBe('large');
  });
});
