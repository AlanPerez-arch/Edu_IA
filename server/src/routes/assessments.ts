import { Router } from 'express';
import { z } from 'zod';
import { q, q1, tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError, bad, forbidden, notFound, parse, uuid } from '../lib/http';
import { canManageCourse } from '../lib/policy';
import { applyTopicResult, gradeObjective } from '../lib/learning';
import { requireAuth, requireRole } from '../middleware/auth';
import { aiStatus, mapAiError, requireAi } from '../ai';
import { extractJson } from '../ai/provider';
import { gradingPrompt } from '../ai/prompts';

export const assessmentsRouter = Router();
assessmentsRouter.use(['/courses/:courseId/assessments', '/assessments', '/attempts'], requireAuth);

const questionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('multiple_choice'), text: z.string().trim().min(3).max(1000), options: z.array(z.string().trim().min(1).max(300)).min(2).max(6), correct: z.number().int().min(0), explanation: z.string().max(1000).optional().default(''), points: z.number().min(0.5).max(100).optional().default(1) }),
  z.object({ type: z.literal('true_false'), text: z.string().trim().min(3).max(1000), correct: z.boolean(), explanation: z.string().max(1000).optional().default(''), points: z.number().min(0.5).max(100).optional().default(1) }),
  z.object({ type: z.literal('open'), text: z.string().trim().min(3).max(1000), reference: z.string().trim().min(1).max(2000), explanation: z.string().max(1000).optional().default(''), points: z.number().min(0.5).max(100).optional().default(1) }),
]).superRefine((v, ctx) => {
  if (v.type === 'multiple_choice' && v.correct >= v.options.length) ctx.addIssue({ code: 'custom', message: 'La respuesta correcta debe ser una de las opciones', path: ['correct'] });
});
const assessmentBody = z.object({
  title: z.string().trim().min(3).max(160), description: z.string().max(1000).optional().default(''),
  type: z.enum(['quiz', 'exam']).optional().default('quiz'), timeLimitMinutes: z.number().int().min(1).max(600).nullable().optional(),
  passingScore: z.number().int().min(0).max(100).optional().default(60), dueAt: z.string().datetime().nullable().optional(),
  questions: z.array(questionSchema).min(1, 'Agrega al menos una pregunta').max(60),
});
type QIn = z.infer<typeof questionSchema>;
export const toRow = (qn: QIn) => qn.type === 'multiple_choice'
  ? { options: JSON.stringify(qn.options), correct: String(qn.correct) }
  : qn.type === 'true_false' ? { options: null, correct: String(qn.correct) } : { options: null, correct: qn.reference };

async function insertQuestions(c: { query: Function }, assessmentId: string, qs: QIn[]) {
  for (let i = 0; i < qs.length; i++) {
    const r = toRow(qs[i]);
    await c.query(`insert into assessment_questions (assessment_id, question_text, question_type, options, correct_answer, explanation, points, position) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [assessmentId, qs[i].text, qs[i].type, r.options, r.correct, qs[i].explanation, qs[i].points, i]);
  }
}
async function courseOf(id: string) { const c = await q1('select id, teacher_id, title from courses where id=$1', [id]); if (!c) throw notFound('Curso no encontrado'); return c; }
async function ownAssessment(req: any, id: string) {
  const a = await q1(`select a.*, c.teacher_id from assessments a left join courses c on c.id=a.course_id where a.id=$1`, [id]);
  if (!a || !a.course_id) throw notFound('Evaluación no encontrada');
  if (!canManageCourse(req.user, a)) throw forbidden();
  return a;
}

// ===== Docente: crear y administrar =====
assessmentsRouter.post('/courses/:courseId/assessments', requireRole('teacher', 'admin'), async (req, res) => {
  const courseId = parse(uuid, req.params.courseId);
  const c = await courseOf(courseId);
  if (!canManageCourse(req.user!, c)) throw forbidden();
  const b = parse(assessmentBody, req.body);
  const id = await tx(async (cl) => {
    const a = (await cl.query(`insert into assessments (owner_id, course_id, source, assessment_type, title, description, time_limit_minutes, passing_score, due_at)
      values ($1,$2,'teacher',$3,$4,$5,$6,$7,$8) returning id`, [req.user!.id, courseId, b.type, b.title, b.description, b.timeLimitMinutes ?? null, b.passingScore, b.dueAt ?? null])).rows[0];
    await insertQuestions(cl, a.id, b.questions);
    return a.id as string;
  });
  await audit(req.user!.id, 'assessment.create', 'assessment', id);
  res.status(201).json({ id });
});
assessmentsRouter.get('/courses/:courseId/assessments', async (req, res) => {
  const courseId = parse(uuid, req.params.courseId);
  const c = await courseOf(courseId);
  const manage = canManageCourse(req.user!, c);
  if (!manage) {
    const e = await q1(`select 1 from course_enrollments where course_id=$1 and student_id=$2 and enrollment_status='active'`, [courseId, req.user!.id]);
    if (!e) throw forbidden();
  }
  const rows = await q(`select a.id, a.title, a.description, a.assessment_type, a.time_limit_minutes, a.passing_score, a.due_at, a.status,
      (select count(*)::int from assessment_questions where assessment_id=a.id) as questions,
      (select count(*)::int from assessment_attempts t where t.assessment_id=a.id and t.status<>'in_progress') as attempts,
      (select max(score) from assessment_attempts t where t.assessment_id=a.id and t.student_id=$2 and t.status='graded') as best_score
    from assessments a where a.course_id=$1 ${manage ? "and a.status<>'archived'" : "and a.status='published'"} order by a.created_at desc`, [courseId, req.user!.id]);
  res.json(rows.map((r) => ({ id: r.id, title: r.title, description: r.description, type: r.assessment_type, timeLimitMinutes: r.time_limit_minutes, passingScore: r.passing_score, dueAt: r.due_at, status: r.status, questions: r.questions, attempts: r.attempts, bestScore: r.best_score })));
});
assessmentsRouter.get('/assessments/:id/manage', async (req, res) => {
  const a = await ownAssessment(req, parse(uuid, req.params.id));
  const qs = await q('select id, question_type, question_text, options, correct_answer, explanation, points from assessment_questions where assessment_id=$1 order by position', [a.id]);
  res.json({ id: a.id, title: a.title, description: a.description, type: a.assessment_type, timeLimitMinutes: a.time_limit_minutes, passingScore: a.passing_score, dueAt: a.due_at, status: a.status,
    questions: qs.map((x) => x.question_type === 'multiple_choice' ? { type: x.question_type, text: x.question_text, options: x.options, correct: Number(x.correct_answer), explanation: x.explanation, points: x.points }
      : x.question_type === 'true_false' ? { type: x.question_type, text: x.question_text, correct: x.correct_answer === 'true', explanation: x.explanation, points: x.points }
      : { type: x.question_type, text: x.question_text, reference: x.correct_answer, explanation: x.explanation, points: x.points }) });
});
assessmentsRouter.put('/assessments/:id', async (req, res) => {
  const a = await ownAssessment(req, parse(uuid, req.params.id));
  const b = parse(assessmentBody, req.body);
  const attempts = (await q1('select count(*)::int n from assessment_attempts where assessment_id=$1', [a.id]))!.n;
  if (attempts) throw new HttpError(409, 'Ya existen intentos: no se pueden modificar las preguntas. Archiva esta evaluación y crea una nueva.', 'CONFLICT');
  await tx(async (cl) => {
    await cl.query('update assessments set title=$2, description=$3, assessment_type=$4, time_limit_minutes=$5, passing_score=$6, due_at=$7 where id=$1', [a.id, b.title, b.description, b.type, b.timeLimitMinutes ?? null, b.passingScore, b.dueAt ?? null]);
    await cl.query('delete from assessment_questions where assessment_id=$1', [a.id]);
    await insertQuestions(cl, a.id, b.questions);
  });
  res.json({ ok: true });
});
assessmentsRouter.post('/assessments/:id/status', async (req, res) => {
  const a = await ownAssessment(req, parse(uuid, req.params.id));
  const { status } = parse(z.object({ status: z.enum(['draft', 'published', 'archived']) }), req.body);
  await q('update assessments set status=$2 where id=$1', [a.id, status]);
  if (status === 'published' && a.status !== 'published') {
    await q(`insert into notifications (user_id, title, message, notification_type, link)
      select student_id, 'Nueva evaluación', $2, 'assessment', $3 from course_enrollments where course_id=$1 and enrollment_status='active'`,
      [a.course_id, `"${a.title}" ya está disponible${a.due_at ? ' · vence ' + new Date(a.due_at).toLocaleDateString('es') : ''}`, `/assessments/${a.id}`]);
  }
  res.json({ ok: true });
});
assessmentsRouter.get('/assessments/:id/results', async (req, res) => {
  const a = await ownAssessment(req, parse(uuid, req.params.id));
  const rows = await q(`select t.id, s.full_name, t.score, t.status, t.submitted_at, t.late,
      coalesce((us.privacy_preferences->>'shareProgressWithTeachers')::boolean, true) as shared
    from assessment_attempts t join users s on s.id=t.student_id left join user_settings us on us.user_id=s.id
    where t.assessment_id=$1 and t.status<>'in_progress' order by t.submitted_at desc`, [a.id]);
  res.json(rows.map((r) => ({ attemptId: r.id, student: r.full_name, score: r.score, status: r.status, submittedAt: r.submitted_at, late: r.late })));
});
assessmentsRouter.delete('/assessments/:id', async (req, res) => {
  const a = await ownAssessment(req, parse(uuid, req.params.id));
  const n = (await q1('select count(*)::int n from assessment_attempts where assessment_id=$1', [a.id]))!.n;
  if (n) { await q(`update assessments set status='archived' where id=$1`, [a.id]); return res.json({ archived: true }); }
  await q('delete from assessments where id=$1', [a.id]);
  res.json({ deleted: true });
});

// ===== Tomar una evaluación =====
async function loadForTaking(userId: string, id: string) {
  const a = await q1('select * from assessments where id=$1', [id]);
  if (!a) throw notFound('Evaluación no encontrada');
  if (a.course_id) {
    const e = await q1(`select 1 from course_enrollments where course_id=$1 and student_id=$2 and enrollment_status='active'`, [a.course_id, userId]);
    if (!e || a.status !== 'published') throw forbidden('No tienes acceso a esta evaluación');
  } else if (a.owner_id !== userId) throw notFound('Evaluación no encontrada');
  return a;
}
const publicQuestions = (id: string) => q(`select id, question_type as type, question_text as text, options, points, position from assessment_questions where assessment_id=$1 order by position`, [id]);

assessmentsRouter.get('/assessments/:id/info', requireRole('student'), async (req, res) => {
  const a = await loadForTaking(req.user!.id, parse(uuid, req.params.id));
  const attempts = await q(`select id, score, status, submitted_at from assessment_attempts where assessment_id=$1 and student_id=$2 order by started_at desc limit 10`, [a.id, req.user!.id]);
  res.json({ id: a.id, title: a.title, description: a.description, timeLimitMinutes: a.time_limit_minutes, passingScore: a.passing_score, dueAt: a.due_at, topicId: a.topic_id, attempts: attempts.map((t) => ({ id: t.id, score: t.score, status: t.status, submittedAt: t.submitted_at })) });
});

assessmentsRouter.post('/assessments/:id/start', requireRole('student'), async (req, res) => {
  const a = await loadForTaking(req.user!.id, parse(uuid, req.params.id));
  let at = await q1(`select id, started_at from assessment_attempts where assessment_id=$1 and student_id=$2 and status='in_progress'`, [a.id, req.user!.id]);
  if (!at) at = await q1(`insert into assessment_attempts (assessment_id, student_id) values ($1,$2) returning id, started_at`, [a.id, req.user!.id]);
  res.json({ attemptId: at!.id, startedAt: at!.started_at, timeLimitMinutes: a.time_limit_minutes, title: a.title, description: a.description, passingScore: a.passing_score, questions: await publicQuestions(a.id) });
});

interface Resolved { id: string; type: string; text: string; options: any; points: number; correct: string; explanation: string; answer: string | null; awarded: number | null; isCorrect: boolean | null; feedback: string | null }

async function gradeOpenWithAi(items: { id: string; question: string; reference: string; answer: string }[]) {
  const ai = await requireAi();
  const p = gradingPrompt(items);
  const out = await ai.complete({ system: p.system, messages: [{ role: 'user', content: p.user }], maxTokens: 1500 });
  const parsed = z.object({ results: z.array(z.object({ id: z.string(), score: z.number(), feedback: z.string().default('') })) }).parse(extractJson(out.text));
  return new Map(parsed.results.map((r) => [r.id, { score: Math.min(1, Math.max(0, r.score)), feedback: r.feedback }]));
}

async function finalize(attemptId: string, studentId: string) {
  return tx(async (c) => {
    const at = (await c.query('select * from assessment_attempts where id=$1 for update', [attemptId])).rows[0];
    const a = (await c.query('select * from assessments where id=$1', [at.assessment_id])).rows[0];
    const rows = (await c.query(`select qq.points, an.awarded_points from assessment_questions qq left join assessment_answers an on an.question_id=qq.id and an.attempt_id=$1 where qq.assessment_id=$2`, [attemptId, at.assessment_id])).rows;
    const pending = rows.some((r) => r.awarded_points === null);
    const total = rows.reduce((n, r) => n + Number(r.points), 0);
    const got = rows.reduce((n, r) => n + (r.awarded_points === null ? 0 : Number(r.awarded_points)), 0);
    const score = total ? Math.round((got / total) * 1000) / 10 : 0;
    await c.query('update assessment_attempts set score=$2, status=$3 where id=$1', [attemptId, pending ? null : score, pending ? 'pending_review' : 'graded']);
    let topic = null;
    if (!pending && a.topic_id) topic = await applyTopicResult(c, studentId, a.topic_id, score, a.passing_score);
    return { pending, score: pending ? null : score, passed: !pending && score >= a.passing_score, topic, partial: score };
  });
}

assessmentsRouter.post('/attempts/:id/submit', requireRole('student'), async (req, res) => {
  const attemptId = parse(uuid, req.params.id);
  const { answers } = parse(z.object({ answers: z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean()])) }), req.body);
  const at = await q1(`select t.*, a.time_limit_minutes from assessment_attempts t join assessments a on a.id=t.assessment_id where t.id=$1 and t.student_id=$2`, [attemptId, req.user!.id]);
  if (!at) throw notFound('Intento no encontrado');
  if (at.status !== 'in_progress') throw new HttpError(409, 'Este intento ya fue entregado', 'CONFLICT');
  const late = !!at.time_limit_minutes && Date.now() - new Date(at.started_at).getTime() > (at.time_limit_minutes * 60 + 60) * 1000;
  const qs = await q('select id, question_type, correct_answer, points, question_text from assessment_questions where assessment_id=$1', [at.assessment_id]);
  const open: { id: string; question: string; reference: string; answer: string }[] = [];
  await tx(async (c) => {
    for (const qn of qs) {
      const given = answers[qn.id];
      const text = given === undefined ? null : String(given);
      if (qn.question_type === 'open') {
        await c.query('insert into assessment_answers (attempt_id, question_id, answer, awarded_points, is_correct) values ($1,$2,$3,$4,null)', [attemptId, qn.id, text, !text?.trim() ? 0 : null]);
        if (text?.trim()) open.push({ id: qn.id, question: qn.question_text, reference: qn.correct_answer, answer: text.slice(0, 3000) });
      } else {
        const g = gradeObjective(qn, given);
        await c.query('insert into assessment_answers (attempt_id, question_id, answer, awarded_points, is_correct) values ($1,$2,$3,$4,$5)', [attemptId, qn.id, text, g.points, g.correct]);
      }
    }
    await c.query(`update assessment_attempts set submitted_at=now(), late=$2 where id=$1`, [attemptId, late]);
  });
  // Calificación de respuestas abiertas con IA (si está disponible); si no, queda pendiente de revisión
  if (open.length && (await aiStatus()).available) {
    try {
      const g = await gradeOpenWithAi(open);
      const pts = new Map(qs.map((x) => [x.id, Number(x.points)]));
      for (const o of open) {
        const r = g.get(o.id);
        if (r) await q('update assessment_answers set awarded_points=$3, is_correct=$4, feedback=$5 where attempt_id=$1 and question_id=$2', [attemptId, o.id, Math.round(r.score * pts.get(o.id)! * 10) / 10, r.score >= 0.7, `Calificación automática por IA: ${r.feedback}`]);
      }
    } catch (e) { console.error('[AI grading]', (e as Error).message); }
  }
  const result = await finalize(attemptId, req.user!.id);
  await audit(req.user!.id, 'assessment.submit', 'attempt', attemptId, { score: result.score });
  res.json({ attemptId, ...result, ...(await attemptDetail(attemptId)) });
});

// Reintento de calificación con IA para respuestas abiertas pendientes
assessmentsRouter.post('/attempts/:id/regrade', requireRole('student'), async (req, res) => {
  const attemptId = parse(uuid, req.params.id);
  const at = await q1(`select * from assessment_attempts where id=$1 and student_id=$2 and status='pending_review'`, [attemptId, req.user!.id]);
  if (!at) throw notFound('No hay nada pendiente en este intento');
  const rows = await q(`select qq.id, qq.question_text, qq.correct_answer, qq.points, an.answer from assessment_answers an join assessment_questions qq on qq.id=an.question_id
    where an.attempt_id=$1 and an.awarded_points is null`, [attemptId]);
  try {
    const g = await gradeOpenWithAi(rows.map((r) => ({ id: r.id, question: r.question_text, reference: r.correct_answer, answer: String(r.answer ?? '') })));
    for (const r of rows) {
      const x = g.get(r.id);
      if (x) await q('update assessment_answers set awarded_points=$3, is_correct=$4, feedback=$5 where attempt_id=$1 and question_id=$2', [attemptId, r.id, Math.round(x.score * Number(r.points) * 10) / 10, x.score >= 0.7, `Calificación automática por IA: ${x.feedback}`]);
    }
  } catch (e) { mapAiError(e); }
  const result = await finalize(attemptId, req.user!.id);
  res.json({ attemptId, ...result, ...(await attemptDetail(attemptId)) });
});

async function attemptDetail(attemptId: string) {
  const at = await q1('select id, score, status, submitted_at, late, assessment_id from assessment_attempts where id=$1', [attemptId]);
  const a = await q1('select title, passing_score from assessments where id=$1', [at!.assessment_id]);
  const results = await q(`select qq.id as "questionId", qq.question_type as type, qq.question_text as text, qq.options, qq.points, qq.correct_answer, qq.explanation,
      an.answer, an.awarded_points as "awardedPoints", an.is_correct as "isCorrect", an.feedback
    from assessment_questions qq left join assessment_answers an on an.question_id=qq.id and an.attempt_id=$1 where qq.assessment_id=$2 order by qq.position`, [attemptId, at!.assessment_id]);
  return {
    assessment: { title: a!.title, passingScore: a!.passing_score },
    attempt: { id: at!.id, score: at!.score, status: at!.status, submittedAt: at!.submitted_at, late: at!.late },
    results: results.map((r) => ({
      questionId: r.questionId, type: r.type, text: r.text, options: r.options, points: r.points, yourAnswer: r.answer,
      correctAnswer: r.type === 'multiple_choice' ? Number(r.correct_answer) : r.type === 'true_false' ? r.correct_answer === 'true' : r.correct_answer,
      isCorrect: r.isCorrect, awardedPoints: r.awardedPoints, explanation: r.explanation, feedback: r.feedback,
    })),
  };
}

// Detalle de un intento ya entregado (las respuestas correctas se revelan solo aquí)
assessmentsRouter.get('/attempts/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const at = await q1(`select t.*, a.course_id, c.teacher_id from assessment_attempts t join assessments a on a.id=t.assessment_id left join courses c on c.id=a.course_id where t.id=$1`, [id]);
  if (!at) throw notFound('Intento no encontrado');
  const mine = at.student_id === req.user!.id;
  const teacher = at.course_id && canManageCourse(req.user!, at);
  if (!mine && !teacher) throw notFound('Intento no encontrado');
  if (at.status === 'in_progress') throw bad('El intento aún no se ha entregado');
  res.json(await attemptDetail(id));
});

// Revisión manual por el docente (respuestas abiertas pendientes o ajustes)
assessmentsRouter.patch('/attempts/:id/review', requireRole('teacher', 'admin'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const at = await q1(`select t.*, a.course_id, c.teacher_id from assessment_attempts t join assessments a on a.id=t.assessment_id join courses c on c.id=a.course_id where t.id=$1`, [id]);
  if (!at) throw notFound('Intento no encontrado');
  if (!canManageCourse(req.user!, at)) throw forbidden();
  const b = parse(z.object({ answers: z.array(z.object({ questionId: uuid, awardedPoints: z.number().min(0), feedback: z.string().max(1000).optional().default('') })).min(1) }), req.body);
  for (const x of b.answers) {
    const qq = await q1('select points from assessment_questions where id=$1 and assessment_id=$2', [x.questionId, at.assessment_id]);
    if (!qq) throw bad('Pregunta inválida');
    await q('update assessment_answers set awarded_points=$3, is_correct=$4, feedback=$5 where attempt_id=$1 and question_id=$2', [id, x.questionId, Math.min(x.awardedPoints, Number(qq.points)), x.awardedPoints >= Number(qq.points) * 0.7, x.feedback]);
  }
  const result = await finalize(id, at.student_id);
  await audit(req.user!.id, 'assessment.review', 'attempt', id);
  res.json(result);
});

// Historial y pendientes del estudiante
assessmentsRouter.get('/assessments/mine/history', requireRole('student'), async (req, res) => {
  const attempts = await q(`select t.id, a.title, a.assessment_type, a.source, t.score, t.status, t.submitted_at, a.passing_score, a.topic_id, a.course_id
    from assessment_attempts t join assessments a on a.id=t.assessment_id where t.student_id=$1 and t.status<>'in_progress' order by t.submitted_at desc limit 50`, [req.user!.id]);
  const pending = await q(`select a.id, a.title, a.due_at, c.title as course from assessments a join courses c on c.id=a.course_id
    join course_enrollments e on e.course_id=c.id and e.student_id=$1 and e.enrollment_status='active'
    where a.status='published' and not exists (select 1 from assessment_attempts t where t.assessment_id=a.id and t.student_id=$1 and t.status<>'in_progress')
    order by a.due_at nulls last`, [req.user!.id]);
  res.json({ attempts: attempts.map((t) => ({ id: t.id, title: t.title, type: t.assessment_type, source: t.source, score: t.score, status: t.status, submittedAt: t.submitted_at, passingScore: t.passing_score })), pending });
});

