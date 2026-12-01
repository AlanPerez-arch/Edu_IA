import type { PoolClient } from 'pg';
import { pool, q, q1 } from '../db';
import { notFound } from './http';
import { orderTopics, studyable } from './syllabus';

type Db = Pick<PoolClient, 'query'>;

export async function logActivity(
  userId: string, syllabusId: string | null, topicId: string | null, kind: string,
  metadata: Record<string, unknown> = {}, db: Db = pool,
) {
  await db.query('insert into learning_activity (user_id, syllabus_id, topic_id, kind, metadata) values ($1,$2,$3,$4,$5)',
    [userId, syllabusId, topicId, kind, JSON.stringify(metadata)]);
}

/** Subconsulta: total de temas estudiables (hojas) y completados por temario. */
export const SYLLABUS_STATS = `
  left join lateral (
    select count(*)::int as total,
           count(*) filter (where p.status = 'completed')::int as completed,
           count(*) filter (where p.mastery_status = 'demonstrated')::int as demonstrated
      from syllabus_topics st
      left join student_progress p on p.topic_id = st.id and p.user_id = s.user_id
     where st.syllabus_id = s.id and st.status = 'active'
       and not exists (select 1 from syllabus_topics c where c.parent_topic_id = st.id and c.status = 'active')
  ) x on true`;

export const pct = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);

export async function getOwnedSyllabus(userId: string, id: string) {
  const s = await q1(
    `select s.*, l.code as level_code, l.name as level_name from personal_syllabi s
       join educational_levels l on l.id = s.educational_level_id
      where s.id = $1 and s.user_id = $2 and s.deleted_at is null`, [id, userId]);
  if (!s) throw notFound('Temario no encontrado');
  return s;
}

/** Temas activos en orden, con estado de progreso del estudiante. */
export async function getTopicsWithProgress(userId: string, syllabusId: string) {
  const rows = await q(
    `select t.id, t.parent_topic_id, t.title, t.description, t.position, t.learning_objectives,
            coalesce(p.status, 'pending') as status, coalesce(p.mastery_status, 'unassessed') as mastery,
            p.completed_at
       from syllabus_topics t
       left join student_progress p on p.topic_id = t.id and p.user_id = $1
      where t.syllabus_id = $2 and t.status = 'active'`, [userId, syllabusId]);
  return orderTopics(rows);
}

export function summarizeProgress(flat: { isLeaf: boolean; status: string }[]) {
  const leaves = studyable(flat);
  const done = leaves.filter((t) => t.status === 'completed').length;
  return { total: leaves.length, completed: done, percentage: pct(done, leaves.length) };
}

export async function ensureTopicStarted(db: Db, userId: string, syllabusId: string, topicId: string) {
  await db.query(
    `insert into student_progress (user_id, syllabus_id, topic_id, status, completion_percentage)
     values ($1,$2,$3,'in_progress',0)
     on conflict (user_id, topic_id) where topic_id is not null
     do update set last_accessed_at = now()`, [userId, syllabusId, topicId]);
}

/**
 * Aplica el resultado de una evaluación de tema:
 *  - aprobada  -> tema completado con dominio "demostrado"
 *  - no aprobada -> sigue en estudio y se marca para refuerzo
 * La finalización manual NO otorga dominio (mastery queda "unassessed").
 */
export async function applyTopicResult(db: Db, userId: string, topicId: string, scorePct: number, passing: number) {
  const t = (await db.query('select syllabus_id from syllabus_topics where id = $1', [topicId])).rows[0];
  if (!t) return null;
  const passed = scorePct >= passing;
  const mastery = passed ? 'demonstrated' : scorePct >= 50 ? 'developing' : 'needs_review';
  if (passed) {
    await db.query(
      `insert into student_progress (user_id, syllabus_id, topic_id, status, completion_percentage, mastery_status, completed_at)
       values ($1,$2,$3,'completed',100,'demonstrated',now())
       on conflict (user_id, topic_id) where topic_id is not null
       do update set status='completed', completion_percentage=100, mastery_status='demonstrated',
                     completed_at = coalesce(student_progress.completed_at, now()), last_accessed_at = now()`,
      [userId, t.syllabus_id, topicId]);
  } else {
    await db.query(
      `insert into student_progress (user_id, syllabus_id, topic_id, status, completion_percentage, mastery_status)
       values ($1,$2,$3,'in_progress',0,$4)
       on conflict (user_id, topic_id) where topic_id is not null
       do update set mastery_status = case when student_progress.mastery_status = 'demonstrated' then 'demonstrated' else $4 end,
                     last_accessed_at = now()`,
      [userId, t.syllabus_id, topicId, mastery]);
  }
  await logActivity(userId, t.syllabus_id, topicId, 'assessment_submitted', { score: Math.round(scorePct), passed }, db);
  return { passed, mastery, syllabusId: t.syllabus_id as string };
}

/** Recuperación de fragmentos por búsqueda de texto completo, aislada por usuario. */
export async function retrieveChunks(userId: string, documentId: string | null, query: string, limit = 5): Promise<string[]> {
  if (!documentId) return [];
  const tokens = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []))].slice(0, 14);
  if (!tokens.length) return [];
  const rows = await q<{ content: string }>(
    `select content from document_chunks
      where user_id = $1 and document_id = $2 and tsv @@ to_tsquery('spanish', $3)
      order by ts_rank(tsv, to_tsquery('spanish', $3)) desc limit $4`,
    [userId, documentId, tokens.join(' | '), limit]);
  return rows.map((r) => r.content.slice(0, 1500));
}

/** Calificación determinista de preguntas objetivas. */
export function gradeObjective(
  q: { question_type: string; correct_answer: string; points: number }, answer: unknown,
): { correct: boolean; points: number } {
  const given = answer == null ? '' : String(answer).trim().toLowerCase();
  const ok = given !== '' && given === String(q.correct_answer).trim().toLowerCase();
  return { correct: ok, points: ok ? Number(q.points) : 0 };
}
