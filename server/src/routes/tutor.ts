import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { q, q1, tx } from '../db';
import { config } from '../config';
import { audit } from '../lib/audit';
import { HttpError, bad, conflict, forbidden, notFound, parse, uuid } from '../lib/http';
import { getCriteria, getSetting } from '../lib/settings';
import { SYLLABUS_STATS, ensureTopicStarted, getOwnedSyllabus, getTopicsWithProgress, logActivity, retrieveChunks, summarizeProgress } from '../lib/learning';
import { studyable } from '../lib/syllabus';
import { requireRole } from '../middleware/auth';
import { aiStatus, mapAiError, requireAi } from '../ai';
import { extractJson, normalizeHistory } from '../ai/provider';
import { ACTIONS, assessmentGenPrompt, courseSystemPrompt, tutorSystemPrompt, type ActionKey } from '../ai/prompts';
import { toRow } from './assessments';

export const tutorRouter = Router();
tutorRouter.use(requireRole('student'));

const aiLimiter = rateLimit({ windowMs: 60_000, limit: config.env === 'test' ? 1000 : 15, keyGenerator: (r) => r.user!.id, validate: { },
  message: { error: 'Estás enviando mensajes muy rápido. Espera un momento.', code: 'RATE_LIMIT' } });

async function checkQuota(userId: string) {
  const limit = Number(await getSetting('ai_hourly_limit', 60));
  const used = (await q1(`select count(*)::int n from ai_messages m join ai_conversations c on c.id=m.conversation_id
    where c.user_id=$1 and m.sender_type='user' and m.created_at > now() - interval '1 hour'`, [userId]))!.n;
  if (used >= limit) throw new HttpError(429, `Alcanzaste el límite de ${limit} mensajes por hora al tutor. Vuelve a intentarlo más tarde.`, 'QUOTA');
}

tutorRouter.get('/status', async (_req, res) => res.json(await aiStatus()));

// ===== Estado completo de un temario en el tutor =====
async function state(userId: string, syllabusId: string) {
  const s = await getOwnedSyllabus(userId, syllabusId);
  const flat = await getTopicsWithProgress(userId, syllabusId);
  const session = await q1('select * from learning_sessions where user_id=$1 and syllabus_id=$2', [userId, syllabusId]);
  const progress = summarizeProgress(flat);
  let current = session?.current_topic_id ? flat.find((t) => t.id === session.current_topic_id) : null;
  if (session && !current) current = studyable(flat).find((t) => t.status !== 'completed') ?? null; // el tema actual fue eliminado
  let messages: any[] = [];
  let assessments: any[] = [];
  if (current) {
    messages = await q(`select m.id, m.sender_type as role, m.kind, m.content, m.model_name as model, m.created_at as "createdAt"
      from ai_messages m join ai_conversations c on c.id=m.conversation_id where c.user_id=$1 and c.topic_id=$2 order by m.created_at desc limit 150`, [userId, current.id]);
    messages.reverse();
    assessments = await q(`select a.id, a.assessment_type as type, a.created_at as "createdAt",
        (select t.score from assessment_attempts t where t.assessment_id=a.id and t.student_id=$1 and t.status='graded' order by t.submitted_at desc limit 1) as "lastScore",
        (select count(*)::int from assessment_attempts t where t.assessment_id=a.id and t.student_id=$1 and t.status<>'in_progress') as attempts
      from assessments a where a.topic_id=$2 and a.owner_id=$1 order by a.created_at desc limit 5`, [userId, current.id]);
  }
  return {
    syllabus: { id: s.id, title: s.title, status: s.status, level: s.level_code, targetDate: s.target_date },
    session: session ? { status: session.session_status, startedAt: session.started_at, lastActivityAt: session.last_activity_at } : null,
    progress, criteria: await getCriteria(),
    topics: flat.map((t) => ({ id: t.id, title: t.title, depth: t.depth, isLeaf: t.isLeaf, status: t.status, mastery: t.mastery })),
    current: current ? { id: current.id, title: current.title, description: current.description, objectives: current.learning_objectives, status: current.status, mastery: current.mastery } : null,
    messages, assessments,
  };
}

async function loadActive(userId: string, syllabusId: string) {
  const s = await getOwnedSyllabus(userId, syllabusId);
  if (s.status === 'draft') throw conflict('Confirma el temario antes de comenzar a estudiarlo', 'DRAFT');
  const session = await q1('select * from learning_sessions where user_id=$1 and syllabus_id=$2', [userId, syllabusId]);
  return { s, session };
}

tutorRouter.get('/syllabi/:id', async (req, res) => res.json(await state(req.user!.id, parse(uuid, req.params.id))));

// Inicia (o retoma) la ruta de aprendizaje
tutorRouter.post('/syllabi/:id/start', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { s, session } = await loadActive(req.user!.id, id);
  const flat = await getTopicsWithProgress(req.user!.id, id);
  const leaves = studyable(flat);
  if (!leaves.length) throw conflict('El temario no tiene temas');
  await tx(async (c) => {
    if (!session) {
      const first = leaves.find((t) => t.status !== 'completed') ?? leaves[0];
      await c.query(`insert into learning_sessions (user_id, syllabus_id, current_topic_id) values ($1,$2,$3)`, [req.user!.id, id, first.id]);
      await ensureTopicStarted(c, req.user!.id, id, first.id);
      await logActivity(req.user!.id, id, first.id, 'session_start', {}, c);
    } else if (session.session_status === 'paused') {
      await c.query(`update learning_sessions set session_status='active', last_activity_at=now() where id=$1`, [session.id]);
      await logActivity(req.user!.id, id, session.current_topic_id, 'session_resume', {}, c);
    }
  });
  void s;
  res.json(await state(req.user!.id, id));
});

tutorRouter.post('/syllabi/:id/pause', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { session } = await loadActive(req.user!.id, id);
  if (!session) throw conflict('Aún no iniciaste este temario');
  await q(`update learning_sessions set session_status='paused', last_activity_at=now() where id=$1 and session_status='active'`, [session.id]);
  await logActivity(req.user!.id, id, session.current_topic_id, 'session_pause');
  res.json(await state(req.user!.id, id));
});

// Consultar un tema anterior (solo temas ya visitados; no se saltan temas pendientes)
tutorRouter.post('/syllabi/:id/select-topic', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { topicId } = parse(z.object({ topicId: uuid }), req.body);
  const { session } = await loadActive(req.user!.id, id);
  if (!session) throw conflict('Aún no iniciaste este temario');
  const t = (await getTopicsWithProgress(req.user!.id, id)).find((x) => x.id === topicId);
  if (!t || !t.isLeaf) throw notFound('Tema no encontrado');
  if (t.status === 'pending') throw new HttpError(409, 'Completa los temas en orden: ese tema aún no está disponible', 'CONFLICT');
  await q(`update learning_sessions set current_topic_id=$2, last_activity_at=now(), session_status = case when session_status='completed' then 'completed' else 'active' end where id=$1`, [session.id, topicId]);
  res.json(await state(req.user!.id, id));
});

// ===== Chat educativo =====
const chatSchema = z.object({
  message: z.string().trim().min(1).max(4000).optional(),
  action: z.enum(Object.keys(ACTIONS) as [ActionKey, ...ActionKey[]]).optional(),
}).refine((b) => b.message || b.action, { message: 'Escribe un mensaje' });

tutorRouter.post('/syllabi/:id/chat', aiLimiter, async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(chatSchema, req.body);
  const { s, session } = await loadActive(req.user!.id, id);
  if (!session || !session.current_topic_id) throw conflict('Inicia el temario para hablar con el tutor', 'NOT_STARTED');
  if (session.session_status === 'paused') throw conflict('El aprendizaje está en pausa. Reanúdalo para continuar.', 'PAUSED');
  const ai = await requireAi();
  await checkQuota(req.user!.id);

  const flat = await getTopicsWithProgress(req.user!.id, id);
  const leaves = studyable(flat);
  const idx = leaves.findIndex((t) => t.id === session.current_topic_id);
  if (idx < 0) throw conflict('El tema actual ya no existe. Selecciona otro tema.');
  const topic = leaves[idx];
  const settings = await q1('select learning_preferences from user_settings where user_id=$1', [req.user!.id]);

  const conv = await q1(`select id from ai_conversations where user_id=$1 and topic_id=$2`, [req.user!.id, topic.id]);
  const history = conv ? (await q(`select sender_type, content from ai_messages where conversation_id=$1 order by created_at desc limit 20`, [conv.id])).reverse() : [];
  const userText = b.action ? ACTIONS[b.action] + (b.message ? `\n\nDetalle del estudiante: ${b.message}` : '') : b.message!;
  const chunks = await retrieveChunks(req.user!.id, s.source_document_id, `${topic.title} ${b.message ?? ''}`, 5);

  const system = tutorSystemPrompt({
    levelCode: s.level_code, syllabusTitle: s.title, syllabusGoal: s.study_goal,
    topic: { title: topic.title, description: topic.description, objectives: topic.learning_objectives },
    previous: leaves.slice(0, idx).map((t) => t.title), upcoming: leaves.slice(idx + 1).map((t) => t.title),
    chunks, prefs: settings?.learning_preferences,
  });
  let out;
  try {
    out = await ai.complete({ system, messages: normalizeHistory([...history.map((m: any) => ({ role: m.sender_type, content: m.content })), { role: 'user', content: userText }]) });
  } catch (e) { mapAiError(e); }

  const saved = await tx(async (c) => {
    const cid = conv?.id ?? (await c.query(`insert into ai_conversations (user_id, syllabus_id, topic_id, title) values ($1,$2,$3,$4) returning id`, [req.user!.id, id, topic.id, topic.title])).rows[0].id;
    const um = (await c.query(`insert into ai_messages (conversation_id, sender_type, kind, content) values ($1,'user',$2,$3) returning id, created_at`, [cid, b.action ?? 'chat', b.action && !b.message ? `[${b.action}]` : (b.message ?? `[${b.action}]`)])).rows[0];
    const am = (await c.query(`insert into ai_messages (conversation_id, sender_type, kind, content, model_name, provider, token_usage) values ($1,'assistant',$2,$3,$4,$5,$6) returning id, created_at`,
      [cid, b.action === 'explain' ? 'lesson' : 'chat', out!.text, out!.model, out!.provider, JSON.stringify(out!.usage)])).rows[0];
    await c.query('update ai_conversations set updated_at=now() where id=$1', [cid]);
    await c.query('update learning_sessions set last_activity_at=now() where id=$1', [session.id]);
    await ensureTopicStarted(c, req.user!.id, id, topic.id);
    await logActivity(req.user!.id, id, topic.id, 'message', { action: b.action ?? null }, c);
    return { um, am };
  });
  res.json({
    messages: [
      { id: saved.um.id, role: 'user', kind: b.action ?? 'chat', content: b.action && !b.message ? `[${b.action}]` : b.message, createdAt: saved.um.created_at },
      { id: saved.am.id, role: 'assistant', kind: b.action === 'explain' ? 'lesson' : 'chat', content: out!.text, model: out!.model, createdAt: saved.am.created_at },
    ],
  });
});

// ===== Evaluaciones generadas por IA =====
const genSchema = z.object({
  count: z.number().int().min(3).max(10).optional().default(5),
  kinds: z.array(z.enum(['multiple_choice', 'true_false', 'open'])).min(1).optional().default(['multiple_choice', 'true_false']),
});
const genQuestion = z.object({
  type: z.enum(['multiple_choice', 'true_false', 'open']), question: z.string().min(3).max(1000),
  options: z.array(z.string()).optional(), answer: z.union([z.string(), z.number(), z.boolean()]), explanation: z.string().optional().default(''),
});

async function generateQuestions(args: Parameters<typeof assessmentGenPrompt>[0]) {
  const ai = await requireAi();
  const p = assessmentGenPrompt(args);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const out = await ai.complete({ system: p.system, messages: [{ role: 'user', content: p.user }], maxTokens: 3500 });
      const raw = z.object({ questions: z.array(z.any()).min(1) }).parse(extractJson(out.text)).questions;
      const valid: any[] = [];
      for (const r of raw) {
        const g = genQuestion.safeParse(r);
        if (!g.success || !args.kinds.includes(g.data.type)) continue;
        const d = g.data;
        if (d.type === 'multiple_choice') {
          const idx = Number(d.answer);
          if (!d.options || d.options.length < 2 || !Number.isInteger(idx) || idx < 0 || idx >= d.options.length) continue;
          valid.push({ type: d.type, text: d.question, options: d.options.slice(0, 6), correct: idx, explanation: d.explanation, points: 1 });
        } else if (d.type === 'true_false') {
          const v = typeof d.answer === 'boolean' ? d.answer : String(d.answer).toLowerCase() === 'true' ? true : String(d.answer).toLowerCase() === 'false' ? false : null;
          if (v === null) continue;
          valid.push({ type: d.type, text: d.question, correct: v, explanation: d.explanation, points: 1 });
        } else valid.push({ type: d.type, text: d.question, reference: String(d.answer), explanation: d.explanation, points: 1 });
      }
      if (valid.length >= Math.min(3, args.count)) return { questions: valid.slice(0, args.count), model: out.model };
    } catch (e) { if (attempt === 1) mapAiError(e); }
  }
  throw new HttpError(502, 'La IA no pudo generar una evaluación válida. Inténtalo de nuevo.', 'AI_ERROR');
}

async function saveAssessment(userId: string, syllabusId: string, topicId: string | null, type: 'topic_check' | 'final', title: string, questions: any[], passing: number) {
  return tx(async (c) => {
    const a = (await c.query(`insert into assessments (owner_id, syllabus_id, topic_id, source, assessment_type, title, passing_score, status)
      values ($1,$2,$3,'ai',$4,$5,$6,'published') returning id`, [userId, syllabusId, topicId, type, title, passing])).rows[0];
    for (let i = 0; i < questions.length; i++) {
      const r = toRow(questions[i]);
      await c.query(`insert into assessment_questions (assessment_id, question_text, question_type, options, correct_answer, explanation, points, position) values ($1,$2,$3,$4,$5,$6,1,$7)`,
        [a.id, questions[i].text, questions[i].type, r.options, r.correct, questions[i].explanation ?? '', i]);
    }
    return a.id as string;
  });
}

tutorRouter.post('/syllabi/:id/assessment', aiLimiter, async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(genSchema, req.body ?? {});
  const { s, session } = await loadActive(req.user!.id, id);
  if (!session?.current_topic_id) throw conflict('Inicia el temario antes de evaluarte', 'NOT_STARTED');
  await requireAi();
  await checkQuota(req.user!.id);
  const topic = (await getTopicsWithProgress(req.user!.id, id)).find((t) => t.id === session.current_topic_id);
  if (!topic) throw notFound('Tema no encontrado');
  const lesson = await q1(`select m.content from ai_messages m join ai_conversations c on c.id=m.conversation_id where c.user_id=$1 and c.topic_id=$2 and m.sender_type='assistant' order by m.created_at desc limit 1`, [req.user!.id, topic.id]);
  const chunks = await retrieveChunks(req.user!.id, s.source_document_id, topic.title, 4);
  const gen = await generateQuestions({ levelCode: s.level_code, topicTitle: topic.title, objectives: topic.learning_objectives, count: b.count, kinds: b.kinds, lessonText: lesson?.content ?? '', chunks, scope: 'topic' });
  const criteria = await getCriteria();
  const aid = await saveAssessment(req.user!.id, id, topic.id, 'topic_check', `Evaluación: ${topic.title}`, gen.questions, criteria.minScorePct);
  await logActivity(req.user!.id, id, topic.id, 'assessment_generated');
  res.status(201).json({ assessmentId: aid, questions: gen.questions.length });
});

tutorRouter.post('/syllabi/:id/final-assessment', aiLimiter, async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(genSchema.extend({ count: z.number().int().min(5).max(15).optional().default(10) }), req.body ?? {});
  const { s } = await loadActive(req.user!.id, id);
  const flat = await getTopicsWithProgress(req.user!.id, id);
  await requireAi();
  await checkQuota(req.user!.id);
  const gen = await generateQuestions({ levelCode: s.level_code, topicTitle: s.title, objectives: [], count: b.count, kinds: b.kinds, lessonText: '', chunks: await retrieveChunks(req.user!.id, s.source_document_id, flat.map((t) => t.title).join(' '), 6), scope: 'final', topicList: studyable(flat).map((t) => t.title) });
  const criteria = await getCriteria();
  const aid = await saveAssessment(req.user!.id, id, null, 'final', `Evaluación final: ${s.title}`, gen.questions, criteria.minScorePct);
  res.status(201).json({ assessmentId: aid, questions: gen.questions.length });
});

// ===== Finalización manual (NO otorga dominio) y avance =====
tutorRouter.post('/syllabi/:id/mark-studied', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { session } = await loadActive(req.user!.id, id);
  if (!session?.current_topic_id) throw conflict('Inicia el temario primero', 'NOT_STARTED');
  const criteria = await getCriteria();
  if (!criteria.allowManualCompletion) throw new HttpError(403, 'La plataforma exige aprobar la evaluación del tema para completarlo', 'FORBIDDEN');
  await q(`insert into student_progress (user_id, syllabus_id, topic_id, status, completion_percentage, completed_at)
    values ($1,$2,$3,'completed',100,now()) on conflict (user_id, topic_id) where topic_id is not null
    do update set status='completed', completion_percentage=100, completed_at=coalesce(student_progress.completed_at, now()), last_accessed_at=now()`, [req.user!.id, id, session.current_topic_id]);
  await logActivity(req.user!.id, id, session.current_topic_id, 'topic_completed', { method: 'manual' });
  res.json(await state(req.user!.id, id));
});

tutorRouter.post('/syllabi/:id/advance', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { session } = await loadActive(req.user!.id, id);
  if (!session?.current_topic_id) throw conflict('Inicia el temario primero', 'NOT_STARTED');
  const flat = await getTopicsWithProgress(req.user!.id, id);
  const leaves = studyable(flat);
  const cur = leaves.find((t) => t.id === session.current_topic_id);
  if (cur && cur.status !== 'completed') throw new HttpError(409, 'Completa este tema (aprobando su evaluación o marcándolo como estudiado) antes de avanzar', 'NOT_COMPLETED');
  const next = leaves.find((t) => t.status !== 'completed');
  let done = false;
  await tx(async (c) => {
    if (next) {
      await c.query('update learning_sessions set current_topic_id=$2, last_activity_at=now() where id=$1', [session.id, next.id]);
      await ensureTopicStarted(c, req.user!.id, id, next.id);
      await logActivity(req.user!.id, id, next.id, 'topic_started', {}, c);
    } else {
      done = true;
      await c.query(`update learning_sessions set session_status='completed', completed_at=now() where id=$1`, [session.id]);
      await c.query(`update personal_syllabi set status='completed' where id=$1`, [id]);
      await logActivity(req.user!.id, id, null, 'syllabus_completed', {}, c);
    }
  });
  res.json({ done, state: await state(req.user!.id, id) });
});

// Reabre un temario completado para repasar
tutorRouter.post('/syllabi/:id/reopen', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { session } = await loadActive(req.user!.id, id);
  if (!session) throw conflict('Aún no iniciaste este temario');
  await q(`update learning_sessions set session_status='active', completed_at=null where id=$1`, [session.id]);
  await q(`update personal_syllabi set status='active' where id=$1 and status='completed'`, [id]);
  res.json(await state(req.user!.id, id));
});

// ===== Resumen final (derivado de registros reales) =====
tutorRouter.get('/syllabi/:id/summary', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const s = await getOwnedSyllabus(req.user!.id, id);
  const flat = await getTopicsWithProgress(req.user!.id, id);
  const leaves = studyable(flat);
  const scores = await q(`select a.topic_id, max(t.score) as best, count(*)::int as attempts from assessment_attempts t join assessments a on a.id=t.assessment_id
    where t.student_id=$1 and a.syllabus_id=$2 and t.status='graded' and a.topic_id is not null group by a.topic_id`, [req.user!.id, id]);
  const final = await q(`select t.score, t.submitted_at from assessment_attempts t join assessments a on a.id=t.assessment_id where t.student_id=$1 and a.syllabus_id=$2 and a.assessment_type='final' and t.status='graded' order by t.submitted_at desc limit 3`, [req.user!.id, id]);
  const topics = leaves.map((t) => ({ id: t.id, title: t.title, status: t.status, mastery: t.mastery, bestScore: scores.find((x) => x.topic_id === t.id)?.best ?? null, attempts: scores.find((x) => x.topic_id === t.id)?.attempts ?? 0 }));
  const reinforce = topics.filter((t) => t.mastery === 'needs_review' || t.mastery === 'developing');
  const unassessed = topics.filter((t) => t.status === 'completed' && t.mastery === 'unassessed');
  const recommendations = [
    ...reinforce.map((t) => `Repasa "${t.title}": tu última evaluación no alcanzó el mínimo.`),
    ...unassessed.slice(0, 5).map((t) => `"${t.title}" está marcado como estudiado pero sin evaluar: genera una evaluación para comprobar tu comprensión.`),
    ...(final.length ? [] : ['Realiza la evaluación final para comprobar el conjunto del temario.']),
  ];
  res.json({ title: s.title, progress: summarizeProgress(flat), topics, reinforce, finalAttempts: final, recommendations,
    note: 'Completar el temario no equivale a una certificación académica. Los resultados son orientativos.' });
});

tutorRouter.get('/syllabi/:id/history', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await getOwnedSyllabus(req.user!.id, id);
  res.json(await q(`select a.kind, a.created_at as "createdAt", a.metadata, t.title as topic from learning_activity a left join syllabus_topics t on t.id=a.topic_id
    where a.user_id=$1 and a.syllabus_id=$2 and a.kind <> 'message' order by a.created_at desc limit 60`, [req.user!.id, id]));
});

// ===== Tutor para lecciones de cursos =====
tutorRouter.post('/lessons/:lessonId/chat', aiLimiter, async (req, res) => {
  const lessonId = parse(uuid, req.params.lessonId);
  const b = parse(z.object({ message: z.string().trim().min(1).max(3000) }), req.body);
  const l = await q1(`select l.id, l.title, l.content, c.id as course_id, c.title as course_title from lessons l join course_units u on u.id=l.unit_id join courses c on c.id=u.course_id
    join course_enrollments e on e.course_id=c.id and e.student_id=$2 and e.enrollment_status='active' where l.id=$1 and l.status='published'`, [lessonId, req.user!.id]);
  if (!l) throw forbidden('Debes estar inscrito en el curso');
  const ai = await requireAi();
  await checkQuota(req.user!.id);
  const conv = await q1('select id from ai_conversations where user_id=$1 and lesson_id=$2', [req.user!.id, lessonId]);
  const history = conv ? (await q('select sender_type, content from ai_messages where conversation_id=$1 order by created_at desc limit 16', [conv.id])).reverse() : [];
  let out;
  try {
    out = await ai.complete({ system: courseSystemPrompt(req.user!.levelCode, l.course_title, l.title, l.content),
      messages: normalizeHistory([...history.map((m: any) => ({ role: m.sender_type, content: m.content })), { role: 'user', content: b.message }]) });
  } catch (e) { mapAiError(e); }
  await tx(async (c) => {
    const cid = conv?.id ?? (await c.query(`insert into ai_conversations (user_id, course_id, lesson_id, title) values ($1,$2,$3,$4) returning id`, [req.user!.id, l.course_id, lessonId, l.title])).rows[0].id;
    await c.query(`insert into ai_messages (conversation_id, sender_type, content) values ($1,'user',$2)`, [cid, b.message]);
    await c.query(`insert into ai_messages (conversation_id, sender_type, content, model_name, provider, token_usage) values ($1,'assistant',$2,$3,$4,$5)`, [cid, out!.text, out!.model, out!.provider, JSON.stringify(out!.usage)]);
  });
  res.json({ answer: out!.text, model: out!.model });
});
tutorRouter.get('/lessons/:lessonId/messages', async (req, res) => {
  const rows = await q(`select m.sender_type as role, m.content, m.created_at as "createdAt" from ai_messages m join ai_conversations c on c.id=m.conversation_id where c.user_id=$1 and c.lesson_id=$2 order by m.created_at`, [req.user!.id, parse(uuid, req.params.lessonId)]);
  res.json(rows);
});
void bad; void audit; void SYLLABUS_STATS;
