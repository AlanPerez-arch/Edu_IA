import { Router } from 'express';
import { z } from 'zod';
import { q, q1 } from '../db';
import { HttpError, notFound, parse, uuid } from '../lib/http';
import { SYLLABUS_STATS, pct } from '../lib/learning';
import { requireAuth, requireRole } from '../middleware/auth';

// ===== Catálogos públicos =====
export const catalogRouter = Router();
catalogRouter.get('/levels', async (_req, res) => {
  res.json(await q(`select id, code, name, description from educational_levels where status='active' order by sort_order`));
});
catalogRouter.get('/subjects', requireAuth, async (req, res) => {
  const lvl = req.query.levelId ? parse(uuid, req.query.levelId) : null;
  res.json(await q(`select id, name, knowledge_area as "knowledgeArea", educational_level_id as "levelId" from subjects where status='active' and ($1::uuid is null or educational_level_id=$1) order by name`, [lvl]));
});

// ===== Metas de estudio / planificador =====
export const goalsRouter = Router();
goalsRouter.use(requireRole('student'));
const goalBody = z.object({
  title: z.string().trim().min(2, 'Escribe la meta').max(160),
  kind: z.enum(['weekly_topics', 'custom']).optional().default('custom'),
  targetValue: z.number().int().min(1).max(100).nullable().optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  syllabusId: uuid.nullable().optional(),
});
async function goalsFor(userId: string) {
  const rows = await q(`select g.id, g.title, g.kind, g.target_value, g.target_date, g.status, g.syllabus_id, s.title as syllabus,
      (select count(*)::int from student_progress p where p.user_id=g.user_id and p.topic_id is not null and p.status='completed' and p.completed_at > now() - interval '7 days'
         and (g.syllabus_id is null or p.syllabus_id=g.syllabus_id)) as done_week
    from study_goals g left join personal_syllabi s on s.id=g.syllabus_id where g.user_id=$1 and g.status<>'cancelled' order by g.status, g.target_date nulls last, g.created_at desc`, [userId]);
  return rows.map((g) => ({ id: g.id, title: g.title, kind: g.kind, targetValue: g.target_value, targetDate: g.target_date, status: g.status, syllabusId: g.syllabus_id, syllabus: g.syllabus,
    progress: g.kind === 'weekly_topics' && g.target_value ? { done: g.done_week, target: g.target_value } : null }));
}
goalsRouter.get('/', async (req, res) => res.json(await goalsFor(req.user!.id)));
goalsRouter.post('/', async (req, res) => {
  const b = parse(goalBody, req.body);
  if (b.kind === 'weekly_topics' && !b.targetValue) throw new HttpError(400, 'Indica cuántos temas por semana', 'VALIDATION', { targetValue: 'Requerido' });
  if (b.syllabusId && !(await q1('select 1 from personal_syllabi where id=$1 and user_id=$2 and deleted_at is null', [b.syllabusId, req.user!.id]))) throw notFound('Temario no encontrado');
  const r = await q1('insert into study_goals (user_id, syllabus_id, title, kind, target_value, target_date) values ($1,$2,$3,$4,$5,$6) returning id', [req.user!.id, b.syllabusId ?? null, b.title, b.kind, b.targetValue ?? null, b.targetDate ?? null]);
  res.status(201).json({ id: r!.id });
});
goalsRouter.patch('/:id', async (req, res) => {
  const b = parse(z.object({ status: z.enum(['active', 'achieved', 'cancelled']).optional(), title: z.string().trim().min(2).max(160).optional(), targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }), req.body);
  const r = await q(`update study_goals set status=coalesce($3,status), title=coalesce($4,title), target_date = case when $5::boolean then $6::date else target_date end where id=$1 and user_id=$2 returning id`,
    [parse(uuid, req.params.id), req.user!.id, b.status ?? null, b.title ?? null, b.targetDate !== undefined, b.targetDate ?? null]);
  if (!r.length) throw notFound();
  res.json({ ok: true });
});
goalsRouter.delete('/:id', async (req, res) => {
  await q(`update study_goals set status='cancelled' where id=$1 and user_id=$2`, [parse(uuid, req.params.id), req.user!.id]);
  res.json({ ok: true });
});

// ===== Dashboards =====
export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/', async (req, res, next) => {
  const u = req.user!;
  if (u.role === 'admin') return res.redirect(307, '/api/admin/dashboard');
  if (u.role === 'teacher') return res.json(await teacherDashboard(u.id));
  res.json(await studentDashboard(u.id, u.levelCode));
});

async function teacherDashboard(id: string) {
  const courses = await q(`select c.id, c.title, c.status,
      (select count(*)::int from course_enrollments e where e.course_id=c.id and e.enrollment_status='active') as students,
      (select count(*)::int from lessons l join course_units u on u.id=l.unit_id where u.course_id=c.id and l.status='published') as lessons,
      (select count(*)::int from student_progress p join lessons l on l.id=p.lesson_id join course_units u on u.id=l.unit_id join course_enrollments e on e.course_id=c.id and e.student_id=p.user_id and e.enrollment_status='active'
         where u.course_id=c.id and p.status='completed' and l.status='published') as done
    from courses c where c.teacher_id=$1 and c.status<>'inactive' order by c.updated_at desc`, [id]);
  const withPct = courses.map((c) => ({ id: c.id, title: c.title, status: c.status, students: c.students, avgProgress: pct(c.done, c.students * c.lessons) }));
  const totalStudents = (await q1(`select count(distinct e.student_id)::int n from course_enrollments e join courses c on c.id=e.course_id where c.teacher_id=$1 and e.enrollment_status='active'`, [id]))!.n;
  const dist = await q(`select case when score<60 then '0-59' when score<70 then '60-69' when score<80 then '70-79' when score<90 then '80-89' else '90-100' end as bucket, count(*)::int n
    from assessment_attempts a join assessments x on x.id=a.assessment_id join courses c on c.id=x.course_id where c.teacher_id=$1 and a.status='graded' group by 1`, [id]);
  const hard = await q(`select qq.question_text as question, x.title as assessment, c.title as course, round(100.0*count(*) filter (where an.is_correct)/count(*))::int as accuracy, count(*)::int as answers
    from assessment_answers an join assessment_questions qq on qq.id=an.question_id join assessments x on x.id=qq.assessment_id join courses c on c.id=x.course_id
    where c.teacher_id=$1 and an.is_correct is not null group by qq.id, x.title, c.title having count(*)>=3 order by accuracy asc limit 5`, [id]);
  const recent = await q(`select s.full_name as student, c.title as course, 'Entregó "'||x.title||'"' as what, a.submitted_at as at
    from assessment_attempts a join assessments x on x.id=a.assessment_id join courses c on c.id=x.course_id join users s on s.id=a.student_id
    where c.teacher_id=$1 and a.status<>'in_progress' and coalesce((select (privacy_preferences->>'shareProgressWithTeachers')::boolean from user_settings where user_id=s.id), true)
    order by a.submitted_at desc limit 8`, [id]);
  const pendingReviews = await q(`select a.id as "attemptId", s.full_name as student, x.title as assessment from assessment_attempts a join assessments x on x.id=a.assessment_id join courses c on c.id=x.course_id join users s on s.id=a.student_id
    where c.teacher_id=$1 and a.status='pending_review' order by a.submitted_at limit 10`, [id]);
  const upcoming = await q(`select x.id, x.title, x.due_at as "dueAt", c.title as course from assessments x join courses c on c.id=x.course_id where c.teacher_id=$1 and x.status='published' and x.due_at > now() order by x.due_at limit 6`, [id]);
  const drafts = await q(`select x.id, x.title, c.id as "courseId" from assessments x join courses c on c.id=x.course_id where c.teacher_id=$1 and x.status='draft' limit 5`, [id]);
  return { courses: withPct, totalStudents, distribution: ['0-59', '60-69', '70-79', '80-89', '90-100'].map((b) => ({ bucket: b, n: dist.find((d) => d.bucket === b)?.n ?? 0 })), hardest: hard, recent, pendingReviews, upcoming, drafts };
}

async function studentDashboard(id: string, levelCode: string | null) {
  const syllabi = await q(`select s.id, s.title, s.status, s.target_date as "targetDate", x.total, x.completed,
      (select title from syllabus_topics where id = ls.current_topic_id) as "currentTopic", ls.session_status as "sessionStatus"
    from personal_syllabi s ${SYLLABUS_STATS} left join learning_sessions ls on ls.syllabus_id=s.id and ls.user_id=s.user_id
    where s.user_id=$1 and s.deleted_at is null and s.status in ('active','completed') order by s.updated_at desc limit 12`, [id]);
  const courses = await q(`select c.id, c.title,
      (select count(*)::int from lessons l join course_units u on u.id=l.unit_id where u.course_id=c.id and l.status='published') as total,
      (select count(*)::int from student_progress p join lessons l on l.id=p.lesson_id join course_units u on u.id=l.unit_id where u.course_id=c.id and p.user_id=$1 and p.status='completed' and l.status='published') as done
    from course_enrollments e join courses c on c.id=e.course_id where e.student_id=$1 and e.enrollment_status='active' order by e.enrolled_at desc limit 12`, [id]);
  const pending = await q(`select a.id, a.title, a.due_at as "dueAt", c.title as course from assessments a join courses c on c.id=a.course_id
    join course_enrollments e on e.course_id=c.id and e.student_id=$1 and e.enrollment_status='active'
    where a.status='published' and not exists (select 1 from assessment_attempts t where t.assessment_id=a.id and t.student_id=$1 and t.status<>'in_progress') order by a.due_at nulls last limit 10`, [id]);
  const attempts = await q(`select t.id, a.title, t.score, t.status, t.submitted_at as "submittedAt", a.passing_score as "passingScore" from assessment_attempts t join assessments a on a.id=t.assessment_id
    where t.student_id=$1 and t.status<>'in_progress' order by t.submitted_at desc limit 10`, [id]);
  const needsReview = await q(`select t.id, t.title, s.title as syllabus, s.id as "syllabusId", p.mastery_status as mastery from student_progress p join syllabus_topics t on t.id=p.topic_id join personal_syllabi s on s.id=p.syllabus_id
    where p.user_id=$1 and p.topic_id is not null and p.mastery_status in ('needs_review','developing') and s.deleted_at is null limit 8`, [id]);
  const goals = await q(`select g.id, g.title, g.kind, g.target_value as "targetValue", g.target_date as "targetDate", g.status,
      (select count(*)::int from student_progress p where p.user_id=g.user_id and p.topic_id is not null and p.status='completed' and p.completed_at > now() - interval '7 days' and (g.syllabus_id is null or p.syllabus_id=g.syllabus_id)) as "doneWeek"
    from study_goals g where g.user_id=$1 and g.status='active' order by g.target_date nulls last limit 8`, [id]);
  const daily = await q(`select to_char(d,'YYYY-MM-DD') as day, (select count(*)::int from learning_activity a where a.user_id=$1 and a.created_at::date=d) as n
    from generate_series(current_date-6, current_date, '1 day') d order by d`, [id]);
  const week = await q1(`select count(*) filter (where kind='assessment_submitted')::int as assessments, count(*) filter (where kind='message')::int as messages, count(distinct created_at::date)::int as "activeDays"
    from learning_activity where user_id=$1 and created_at > now() - interval '7 days'`, [id]);
  const topicsWeek = (await q1(`select count(*)::int n from student_progress where user_id=$1 and topic_id is not null and status='completed' and completed_at > now() - interval '7 days'`, [id]))!.n;
  const today = await q1(`select count(*) filter (where kind='message')::int as messages, count(*) filter (where kind='assessment_submitted')::int as quizzes,
      count(*) filter (where kind in ('topic_completed','topic_started'))::int as topics from learning_activity where user_id=$1 and created_at::date = current_date`, [id]);
  const totals = await q1(`select (select count(*)::int from student_progress where user_id=$1 and status='completed') as "itemsCompleted",
      (select round(avg(score))::int from assessment_attempts where student_id=$1 and status='graded') as "avgScore",
      (select count(*)::int from assessment_attempts where student_id=$1 and status='graded') as "attempts",
      (select count(*)::int from student_progress where user_id=$1 and mastery_status='demonstrated') as "mastered"`, [id]);
  const dates = await q(`select * from (
      select 'Evaluación: '||a.title as title, a.due_at::date::text as date, 'assessment' as kind from assessments a join course_enrollments e on e.course_id=a.course_id and e.student_id=$1 and e.enrollment_status='active' where a.status='published' and a.due_at > now()
      union all select 'Meta del temario: '||title, target_date::text, 'syllabus' from personal_syllabi where user_id=$1 and deleted_at is null and status='active' and target_date >= current_date
      union all select title, target_date::text, 'goal' from study_goals where user_id=$1 and status='active' and target_date >= current_date) d order by date limit 20`, [id]);
  const streakRows = await q(`select distinct created_at::date as d from learning_activity where user_id=$1 and created_at > now() - interval '60 days' order by d desc`, [id]);
  let streak = 0; const cur = new Date(); cur.setHours(0, 0, 0, 0);
  const days = new Set(streakRows.map((r) => new Date(r.d).toDateString()));
  for (let i = days.has(cur.toDateString()) ? 0 : 1; ; i++) { const d = new Date(cur); d.setDate(cur.getDate() - i); if (days.has(d.toDateString())) streak++; else break; }
  const units = await q(`with recursive tree as (
      select t.id, t.id as root_id, t.syllabus_id from syllabus_topics t join personal_syllabi s on s.id=t.syllabus_id where t.parent_topic_id is null and t.status='active' and s.user_id=$1 and s.deleted_at is null and s.status='active'
      union all select c.id, tree.root_id, c.syllabus_id from syllabus_topics c join tree on c.parent_topic_id=tree.id where c.status='active')
    select r.id, r.title, s.title as syllabus, count(*) filter (where lf.leaf)::int as total, count(*) filter (where lf.leaf and p.status='completed')::int as done
    from tree join syllabus_topics r on r.id=tree.root_id join personal_syllabi s on s.id=r.syllabus_id
    cross join lateral (select not exists (select 1 from syllabus_topics c2 where c2.parent_topic_id=tree.id and c2.status='active') as leaf) lf
    left join student_progress p on p.topic_id=tree.id and p.user_id=$1 group by r.id, r.title, s.title, r.position order by s.title, r.position limit 20`, [id]);
  const library = await q(`select r.id, r.title, r.resource_url as url, r.resource_type as type, c.title as course from learning_resources r join lessons l on l.id=r.lesson_id join course_units u on u.id=l.unit_id join courses c on c.id=u.course_id
    join course_enrollments e on e.course_id=c.id and e.student_id=$1 and e.enrollment_status='active' where l.status='published' order by r.created_at desc limit 10`, [id]);
  const history = await q(`select a.kind, a.created_at as "createdAt", s.title as syllabus, t.title as topic from learning_activity a left join personal_syllabi s on s.id=a.syllabus_id left join syllabus_topics t on t.id=a.topic_id
    where a.user_id=$1 and a.kind <> 'message' order by a.created_at desc limit 10`, [id]);

  const mapped = syllabi.map((s) => ({ ...s, percentage: pct(s.completed, s.total) }));
  const inProgress = mapped.find((s) => s.status === 'active');
  const recommendations: { text: string; link: string }[] = [];
  if (inProgress) recommendations.push({ text: `Continúa "${inProgress.title}"${inProgress.currentTopic ? ` — tema: ${inProgress.currentTopic}` : ''}`, link: `/tutor/${inProgress.id}` });
  for (const n of needsReview.slice(0, 2)) recommendations.push({ text: `Repasa "${n.title}" (${n.syllabus})`, link: `/tutor/${n.syllabusId}` });
  if (pending[0]) recommendations.push({ text: `Tienes pendiente: ${pending[0].title}`, link: `/assessments/${pending[0].id}` });
  const achievements = [
    { key: 'first_topic', label: 'Primer tema completado', icon: 'star', earned: totals!.itemsCompleted >= 1 },
    { key: 'five_topics', label: '5 temas completados', icon: 'award', earned: totals!.itemsCompleted >= 5 },
    { key: 'first_mastery', label: 'Dominio demostrado en una evaluación', icon: 'target', earned: totals!.mastered >= 1 },
    { key: 'streak3', label: '3 días seguidos estudiando', icon: 'flame', earned: streak >= 3 },
    { key: 'syllabus_done', label: 'Temario terminado', icon: 'trophy', earned: mapped.some((s) => s.status === 'completed') },
  ];
  return { levelCode, syllabi: mapped, courses: courses.map((c) => ({ ...c, percentage: pct(c.done, c.total) })), pending, attempts, needsReview, goals, daily, week: { ...week, topicsCompleted: topicsWeek }, today, totals, dates, streak, units, library, history, recommendations, achievements };
}
