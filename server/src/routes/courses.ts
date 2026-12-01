import { Router } from 'express';
import { z } from 'zod';
import { q, q1, tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError, bad, clampInt, forbidden, notFound, parse, uuid } from '../lib/http';
import { canManageCourse, canSeeCourseOutline } from '../lib/policy';
import { toCsv } from '../lib/security';
import { requireAuth, requireRole } from '../middleware/auth';
import { logActivity } from '../lib/learning';

export const coursesRouter = Router();
coursesRouter.use(requireAuth);

const PROGRESS_SQL = `
  (select count(*)::int from lessons l join course_units u on u.id=l.unit_id where u.course_id=c.id and l.status='published') as total_lessons,
  (select count(*)::int from student_progress p join lessons l on l.id=p.lesson_id join course_units u on u.id=l.unit_id
    where u.course_id=c.id and p.user_id=$1 and p.status='completed' and l.status='published') as done_lessons`;

async function getCourse(id: string) {
  const c = await q1('select * from courses where id=$1', [id]);
  if (!c) throw notFound('Curso no encontrado');
  return c;
}
async function ownCourse(req: any, id: string) {
  const c = await getCourse(id);
  if (!canManageCourse(req.user, c)) throw forbidden('Solo el docente del curso o un administrador puede hacer esto');
  return c;
}
const isEnrolled = async (courseId: string, userId: string) =>
  !!(await q1(`select 1 from course_enrollments where course_id=$1 and student_id=$2 and enrollment_status='active'`, [courseId, userId]));

// ===== Catálogo (estudiante) =====
coursesRouter.get('/catalog', requireRole('student'), async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 1000);
  const search = String(req.query.q ?? '').trim().slice(0, 80);
  const subject = req.query.subjectId ? parse(uuid, req.query.subjectId) : null;
  const rows = await q(`select c.id, c.title, c.description, s.name as subject, t.full_name as teacher,
      exists(select 1 from course_enrollments e where e.course_id=c.id and e.student_id=$1 and e.enrollment_status='active') as enrolled,
      (select count(*)::int from lessons l join course_units u on u.id=l.unit_id where u.course_id=c.id and l.status='published') as lessons
    from courses c join users t on t.id=c.teacher_id left join subjects s on s.id=c.subject_id
    where c.status='published' and c.educational_level_id=$2 and ($3::text='' or c.title ilike '%'||$3||'%' or c.description ilike '%'||$3||'%')
      and ($4::uuid is null or c.subject_id=$4)
    order by c.published_at desc nulls last limit 12 offset ${(page - 1) * 12}`, [req.user!.id, req.user!.levelId, search, subject]);
  res.json({ page, items: rows });
});

// ===== Mis cursos (según rol) =====
coursesRouter.get('/mine', async (req, res) => {
  const u = req.user!;
  if (u.role === 'student') {
    const rows = await q(`select c.id, c.title, c.description, t.full_name as teacher, ${PROGRESS_SQL}
      from course_enrollments e join courses c on c.id=e.course_id join users t on t.id=c.teacher_id
      where e.student_id=$1 and e.enrollment_status='active' order by e.enrolled_at desc`, [u.id]);
    return res.json(rows.map((r) => ({ ...r, percentage: r.total_lessons ? Math.round((r.done_lessons / r.total_lessons) * 100) : 0 })));
  }
  const rows = await q(`select c.id, c.title, c.status, c.description, l.name as level, s.name as subject,
      (select count(*)::int from course_enrollments e where e.course_id=c.id and e.enrollment_status='active') as students
    from courses c join educational_levels l on l.id=c.educational_level_id left join subjects s on s.id=c.subject_id
    where ($1='admin' or c.teacher_id=$2) order by c.updated_at desc`, [u.role, u.id]);
  res.json(rows);
});

coursesRouter.post('/', requireRole('teacher', 'admin'), async (req, res) => {
  const b = parse(z.object({
    title: z.string().trim().min(3, 'El título debe tener al menos 3 caracteres').max(160),
    description: z.string().max(3000).optional().default(''),
    subjectId: uuid.nullable().optional(), levelId: uuid, teacherId: uuid.optional(),
  }), req.body);
  const teacherId = req.user!.role === 'admin' && b.teacherId ? b.teacherId : req.user!.id;
  const lvl = await q1(`select 1 from educational_levels where id=$1 and status='active'`, [b.levelId]);
  if (!lvl) throw bad('Nivel educativo no válido');
  const c = await q1('insert into courses (title, description, subject_id, teacher_id, educational_level_id) values ($1,$2,$3,$4,$5) returning id',
    [b.title, b.description, b.subjectId ?? null, teacherId, b.levelId]);
  await audit(req.user!.id, 'course.create', 'course', c!.id);
  res.status(201).json({ id: c!.id });
});

coursesRouter.get('/:id', async (req, res) => {
  const u = req.user!;
  const id = parse(uuid, req.params.id);
  const c = await q1(`select c.*, l.name as level_name, s.name as subject_name, t.full_name as teacher_name
    from courses c join educational_levels l on l.id=c.educational_level_id left join subjects s on s.id=c.subject_id join users t on t.id=c.teacher_id where c.id=$1`, [id]);
  if (!c) throw notFound('Curso no encontrado');
  if (!canSeeCourseOutline(u, c)) throw forbidden();
  const manage = canManageCourse(u, c);
  const enrolled = u.role === 'student' && (await isEnrolled(id, u.id));
  const units = await q('select id, title, description, position from course_units where course_id=$1 order by position, title', [id]);
  const lessons = await q(`select l.id, l.unit_id, l.title, l.content_type, l.position, l.estimated_duration, l.status,
      ${manage || enrolled ? 'l.content' : "''::text as content"},
      exists(select 1 from student_progress p where p.lesson_id=l.id and p.user_id=$2 and p.status='completed') as done
    from lessons l join course_units u on u.id=l.unit_id where u.course_id=$1 ${manage ? '' : "and l.status='published'"} order by l.position, l.title`, [id, u.id]);
  const resources = manage || enrolled
    ? await q(`select r.id, r.lesson_id, r.title, r.resource_type, r.resource_url from learning_resources r join lessons l on l.id=r.lesson_id join course_units u on u.id=l.unit_id where u.course_id=$1`, [id])
    : [];
  res.json({
    course: { id: c.id, title: c.title, description: c.description, status: c.status, level: c.level_name, subject: c.subject_name, subjectId: c.subject_id, teacher: c.teacher_name, publishedAt: c.published_at },
    manage, enrolled,
    units: units.map((un) => ({ ...un, lessons: lessons.filter((l) => l.unit_id === un.id).map((l) => ({ ...l, resources: resources.filter((r) => r.lesson_id === l.id) })) })),
  });
});

coursesRouter.patch('/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const b = parse(z.object({ title: z.string().trim().min(3).max(160).optional(), description: z.string().max(3000).optional(), subjectId: uuid.nullable().optional() }), req.body);
  await q('update courses set title=coalesce($2,title), description=coalesce($3,description), subject_id = case when $4::boolean then $5 else subject_id end where id=$1',
    [id, b.title ?? null, b.description ?? null, b.subjectId !== undefined, b.subjectId ?? null]);
  await audit(req.user!.id, 'course.update', 'course', id);
  res.json({ ok: true });
});

coursesRouter.post('/:id/status', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const { status } = parse(z.object({ status: z.enum(['draft', 'published', 'inactive']) }), req.body);
  if (status === 'published') {
    const n = (await q1(`select count(*)::int n from lessons l join course_units u on u.id=l.unit_id where u.course_id=$1 and l.status='published'`, [id]))!.n;
    if (!n) throw new HttpError(409, 'Publica al menos una lección antes de publicar el curso', 'CONFLICT');
  }
  await q(`update courses set status=$2, published_at = case when $2='published' then coalesce(published_at, now()) else published_at end where id=$1`, [id, status]);
  await audit(req.user!.id, 'course.status', 'course', id, { status });
  res.json({ ok: true });
});

coursesRouter.delete('/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const n = (await q1(`select count(*)::int n from course_enrollments where course_id=$1`, [id]))!.n;
  if (n) throw new HttpError(409, 'El curso tiene estudiantes inscritos: desactívalo en lugar de eliminarlo para conservar el historial', 'CONFLICT');
  await q('delete from courses where id=$1', [id]);
  await audit(req.user!.id, 'course.delete', 'course', id);
  res.json({ ok: true });
});

// ===== Unidades y lecciones =====
const unitBody = z.object({ title: z.string().trim().min(2).max(160), description: z.string().max(1000).optional().default('') });
coursesRouter.post('/:id/units', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const b = parse(unitBody, req.body);
  const r = await q1(`insert into course_units (course_id, title, description, position)
    values ($1,$2,$3,(select coalesce(max(position),0)+1 from course_units where course_id=$1)) returning id`, [id, b.title, b.description]);
  res.status(201).json({ id: r!.id });
});
async function unitCourse(unitId: string) {
  const r = await q1('select u.id, c.id as course_id, c.teacher_id from course_units u join courses c on c.id=u.course_id where u.id=$1', [unitId]);
  if (!r) throw notFound('Unidad no encontrada');
  return r;
}
async function lessonCourse(lessonId: string) {
  const r = await q1(`select l.id, c.id as course_id, c.teacher_id, c.status, c.educational_level_id from lessons l join course_units u on u.id=l.unit_id join courses c on c.id=u.course_id where l.id=$1`, [lessonId]);
  if (!r) throw notFound('Lección no encontrada');
  return r;
}
export const unitsRouter = Router();
unitsRouter.use(['/units', '/lessons', '/resources'], requireAuth);
unitsRouter.patch('/units/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const un = await unitCourse(id);
  if (!canManageCourse(req.user!, un)) throw forbidden();
  const b = parse(unitBody.partial().extend({ position: z.number().int().min(0).optional() }), req.body);
  await q('update course_units set title=coalesce($2,title), description=coalesce($3,description), position=coalesce($4,position) where id=$1', [id, b.title ?? null, b.description ?? null, b.position ?? null]);
  res.json({ ok: true });
});
unitsRouter.delete('/units/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const un = await unitCourse(id);
  if (!canManageCourse(req.user!, un)) throw forbidden();
  await q('delete from course_units where id=$1', [id]);
  res.json({ ok: true });
});
const lessonBody = z.object({
  title: z.string().trim().min(2).max(200), content: z.string().max(60000).optional().default(''),
  contentType: z.enum(['text', 'video', 'document', 'link']).optional().default('text'),
  estimatedDuration: z.number().int().min(1).max(600).nullable().optional(), status: z.enum(['draft', 'published']).optional().default('draft'),
});
unitsRouter.post('/units/:id/lessons', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const un = await unitCourse(id);
  if (!canManageCourse(req.user!, un)) throw forbidden();
  const b = parse(lessonBody, req.body);
  const r = await q1(`insert into lessons (unit_id, title, content, content_type, estimated_duration, status, position)
    values ($1,$2,$3,$4,$5,$6,(select coalesce(max(position),0)+1 from lessons where unit_id=$1)) returning id`,
    [id, b.title, b.content, b.contentType, b.estimatedDuration ?? null, b.status]);
  res.status(201).json({ id: r!.id });
});
unitsRouter.patch('/lessons/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const l = await lessonCourse(id);
  if (!canManageCourse(req.user!, l)) throw forbidden();
  const b = parse(lessonBody.partial(), req.body);
  await q(`update lessons set title=coalesce($2,title), content=coalesce($3,content), content_type=coalesce($4,content_type),
    estimated_duration = case when $5::boolean then $6 else estimated_duration end, status=coalesce($7,status) where id=$1`,
    [id, b.title ?? null, b.content ?? null, b.contentType ?? null, b.estimatedDuration !== undefined, b.estimatedDuration ?? null, b.status ?? null]);
  res.json({ ok: true });
});
unitsRouter.delete('/lessons/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const l = await lessonCourse(id);
  if (!canManageCourse(req.user!, l)) throw forbidden();
  await q('delete from lessons where id=$1', [id]);
  res.json({ ok: true });
});
unitsRouter.post('/lessons/:id/resources', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const l = await lessonCourse(id);
  if (!canManageCourse(req.user!, l)) throw forbidden();
  const b = parse(z.object({ title: z.string().trim().min(2).max(160), url: z.string().trim().url('URL inválida').refine((v) => /^https?:\/\//i.test(v), 'Solo se permiten enlaces http(s)'), type: z.enum(['link', 'document', 'video']).default('link') }), req.body);
  const r = await q1('insert into learning_resources (lesson_id, title, resource_type, resource_url, uploaded_by) values ($1,$2,$3,$4,$5) returning id', [id, b.title, b.type, b.url, req.user!.id]);
  res.status(201).json({ id: r!.id });
});
unitsRouter.delete('/resources/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const r = await q1(`select r.id, c.teacher_id from learning_resources r join lessons l on l.id=r.lesson_id join course_units u on u.id=l.unit_id join courses c on c.id=u.course_id where r.id=$1`, [id]);
  if (!r) throw notFound();
  if (!canManageCourse(req.user!, r)) throw forbidden();
  await q('delete from learning_resources where id=$1', [id]);
  res.json({ ok: true });
});

// Completar / desmarcar una lección (estudiante inscrito). Completar NO equivale a dominio.
unitsRouter.post('/lessons/:id/complete', requireRole('student'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const l = await lessonCourse(id);
  if (l.status !== 'published' || !(await isEnrolled(l.course_id, req.user!.id))) throw forbidden('Debes estar inscrito en el curso');
  await q(`insert into student_progress (user_id, lesson_id, status, completion_percentage, completed_at) values ($1,$2,'completed',100,now())
    on conflict (user_id, lesson_id) where lesson_id is not null do update set status='completed', completion_percentage=100, completed_at=coalesce(student_progress.completed_at, now()), last_accessed_at=now()`, [req.user!.id, id]);
  await logActivity(req.user!.id, null, null, 'lesson_completed', { lessonId: id, courseId: l.course_id });
  res.json({ ok: true });
});
unitsRouter.delete('/lessons/:id/complete', requireRole('student'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await q('delete from student_progress where user_id=$1 and lesson_id=$2', [req.user!.id, id]);
  res.json({ ok: true });
});

// ===== Inscripción =====
coursesRouter.post('/:id/enroll', requireRole('student'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const c = await getCourse(id);
  if (c.status !== 'published') throw new HttpError(409, 'El curso no está disponible', 'CONFLICT');
  if (c.educational_level_id !== req.user!.levelId) throw forbidden('Este curso es de otro nivel educativo');
  await q(`insert into course_enrollments (course_id, student_id) values ($1,$2)
    on conflict (course_id, student_id) do update set enrollment_status='active'`, [id, req.user!.id]);
  await q(`insert into notifications (user_id, title, message, notification_type, link) values ($1,'Nueva inscripción',$2,'academic',$3)`,
    [c.teacher_id, `${req.user!.fullName} se inscribió en "${c.title}"`, `/courses/${id}`]);
  await audit(req.user!.id, 'course.enroll', 'course', id);
  res.json({ ok: true });
});
coursesRouter.delete('/:id/enroll', requireRole('student'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await q(`update course_enrollments set enrollment_status='dropped' where course_id=$1 and student_id=$2`, [id, req.user!.id]);
  res.json({ ok: true });
});

// ===== Estudiantes, analíticas, anuncios (docente) =====
async function roster(courseId: string) {
  return q(`select s.id, s.full_name, s.email, e.enrolled_at,
      coalesce((us.privacy_preferences->>'shareProgressWithTeachers')::boolean, true) as shared,
      (select count(*)::int from lessons l join course_units u on u.id=l.unit_id where u.course_id=$1 and l.status='published') as total,
      (select count(*)::int from student_progress p join lessons l on l.id=p.lesson_id join course_units u on u.id=l.unit_id
        where u.course_id=$1 and p.user_id=s.id and p.status='completed' and l.status='published') as done,
      (select round(avg(a.score))::int from assessment_attempts a join assessments x on x.id=a.assessment_id where x.course_id=$1 and a.student_id=s.id and a.status='graded') as avg_score
    from course_enrollments e join users s on s.id=e.student_id left join user_settings us on us.user_id=s.id
    where e.course_id=$1 and e.enrollment_status='active' order by s.full_name`, [courseId]);
}
coursesRouter.get('/:id/students', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const rows = await roster(id);
  res.json(rows.map((r) => ({ id: r.id, fullName: r.full_name, email: r.email, enrolledAt: r.enrolled_at, sharesProgress: r.shared,
    percentage: r.shared ? (r.total ? Math.round((r.done / r.total) * 100) : 0) : null, avgScore: r.shared ? r.avg_score : null })));
});
coursesRouter.get('/:id/export', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const rows = (await roster(id)).map((r) => ({ estudiante: r.full_name, correo: r.email, avance_pct: r.shared ? (r.total ? Math.round((r.done / r.total) * 100) : 0) : 'no compartido', promedio: r.shared ? r.avg_score ?? '' : 'no compartido' }));
  await audit(req.user!.id, 'course.export', 'course', id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="eduia-curso.csv"');
  res.send(toCsv(rows, ['estudiante', 'correo', 'avance_pct', 'promedio']));
});
coursesRouter.get('/:id/analytics', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await ownCourse(req, id);
  const r = await roster(id);
  const shared = r.filter((x) => x.shared);
  const avgProgress = shared.length ? Math.round(shared.reduce((n, x) => n + (x.total ? x.done / x.total : 0), 0) / shared.length * 100) : 0;
  const dist = await q(`select bucket, count(*)::int n from (select case when score<60 then '0-59' when score<70 then '60-69' when score<80 then '70-79' when score<90 then '80-89' else '90-100' end as bucket
      from assessment_attempts a join assessments x on x.id=a.assessment_id where x.course_id=$1 and a.status='graded') t group by bucket`, [id]);
  const hard = await q(`select qq.question_text as question, x.title as assessment, count(*)::int as answers,
      round(100.0 * count(*) filter (where an.is_correct) / count(*))::int as accuracy
    from assessment_answers an join assessment_questions qq on qq.id=an.question_id join assessments x on x.id=qq.assessment_id
    where x.course_id=$1 and an.is_correct is not null group by qq.id, x.title having count(*) >= 3 order by accuracy asc limit 5`, [id]);
  res.json({ students: r.length, avgProgress, distribution: ['0-59', '60-69', '70-79', '80-89', '90-100'].map((b) => ({ bucket: b, n: dist.find((d) => d.bucket === b)?.n ?? 0 })), hardest: hard });
});
coursesRouter.get('/:id/announcements', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const c = await getCourse(id);
  if (!canManageCourse(req.user!, c) && !(await isEnrolled(id, req.user!.id))) throw forbidden();
  res.json(await q(`select a.id, a.title, a.body, a.created_at as "createdAt", u.full_name as author from announcements a join users u on u.id=a.author_id where a.course_id=$1 order by a.created_at desc limit 30`, [id]));
});
coursesRouter.post('/:id/announcements', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const c = await ownCourse(req, id);
  const b = parse(z.object({ title: z.string().trim().min(2).max(140), body: z.string().trim().min(2).max(3000) }), req.body);
  await tx(async (cl) => {
    await cl.query('insert into announcements (course_id, author_id, title, body) values ($1,$2,$3,$4)', [id, req.user!.id, b.title, b.body]);
    await cl.query(`insert into notifications (user_id, title, message, notification_type, link)
      select student_id, $2, $3, 'academic', $4 from course_enrollments where course_id=$1 and enrollment_status='active'`, [id, `${c.title}: ${b.title}`, b.body.slice(0, 200), `/courses/${id}`]);
  });
  res.status(201).json({ ok: true });
});
