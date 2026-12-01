import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { q, q1, tx } from '../db';
import { config } from '../config';
import { audit } from '../lib/audit';
import { HttpError, bad, notFound, parse, uuid } from '../lib/http';
import { getSetting } from '../lib/settings';
import { requireRole } from '../middleware/auth';
import { ALLOWED_EXT, ExtractError, extractText, sniffKind } from '../lib/extract';
import { chunkText } from '../lib/chunk';
import { parseSyllabusText } from '../lib/parseSyllabus';
import { MAX_TOPICS, buildTree, clampDepth, countTopics, type TopicIn } from '../lib/syllabus';
import { SYLLABUS_STATS, getOwnedSyllabus, getTopicsWithProgress, logActivity, pct, summarizeProgress } from '../lib/learning';
import { aiStatus, getProvider } from '../ai';
import { extractJson } from '../ai/provider';
import { syllabusStructurePrompt } from '../ai/prompts';
import { rateLimit } from 'express-rate-limit';

export const syllabiRouter = Router();
syllabiRouter.use(requireRole('student'));

const topicIn: z.ZodType<TopicIn, z.ZodTypeDef, any> = z.lazy(() => z.object({
  id: uuid.optional(),
  title: z.string().trim().min(1, 'Cada tema necesita un título').max(200),
  description: z.string().max(2000).optional().default(''),
  objectives: z.array(z.string().trim().max(300)).max(10).optional().default([]),
  children: z.array(topicIn).max(100).optional().default([]),
}));
const topicsSchema = z.array(topicIn).max(MAX_TOPICS);

/** Reemplaza el árbol conservando el progreso de los temas existentes (por id) y archivando los eliminados. */
async function replaceTopics(c: PoolClient, syllabusId: string, tree: TopicIn[]) {
  try { countTopics(tree); } catch (e) { throw bad((e as Error).message); }
  if (countTopics(tree) > MAX_TOPICS) throw bad(`El temario admite hasta ${MAX_TOPICS} temas`);
  const existing = new Set((await c.query('select id from syllabus_topics where syllabus_id=$1', [syllabusId])).rows.map((r) => r.id));
  const keep: string[] = [];
  const walk = async (nodes: TopicIn[], parent: string | null) => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      let id: string;
      const args = [parent, n.title, n.description ?? '', JSON.stringify(n.objectives ?? []), i];
      if (n.id && existing.has(n.id)) {
        id = n.id;
        await c.query(`update syllabus_topics set parent_topic_id=$2, title=$3, description=$4, learning_objectives=$5, position=$6, status='active' where id=$1`, [id, ...args]);
      } else {
        id = (await c.query(`insert into syllabus_topics (syllabus_id, parent_topic_id, title, description, learning_objectives, position) values ($6,$1,$2,$3,$4,$5) returning id`, [...args, syllabusId])).rows[0].id;
      }
      keep.push(id);
      await walk(n.children ?? [], id);
    }
  };
  await walk(tree, null);
  await c.query(`update syllabus_topics set status='archived' where syllabus_id=$1 and id <> all($2::uuid[])`, [syllabusId, keep]);
  return keep.length;
}

const levelId = async (c: { query: Function }, code: string | null | undefined, fallback: string | null) => {
  if (!code) return fallback;
  const r = (await c.query(`select id from educational_levels where code=$1 and status='active'`, [code])).rows[0];
  if (!r) throw bad('Nivel educativo no válido');
  return r.id as string;
};
const LEVEL = z.enum(['primaria', 'secundaria', 'preparatoria', 'universidad']);
const metaSchema = z.object({
  title: z.string().trim().min(2, 'Escribe el nombre de la materia').max(200),
  description: z.string().max(2000).optional().default(''),
  studyGoal: z.string().max(500).optional().default(''),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().or(z.literal('').transform(() => null)),
  levelCode: LEVEL.optional(),
});

// ===== Listado =====
syllabiRouter.get('/', async (req, res) => {
  const rows = await q(`select s.id, s.title, s.description, s.status, s.target_date, s.updated_at, l.code as level_code, x.total, x.completed,
      ls.session_status, (select title from syllabus_topics where id = ls.current_topic_id) as current_topic
    from personal_syllabi s join educational_levels l on l.id=s.educational_level_id ${SYLLABUS_STATS}
    left join learning_sessions ls on ls.syllabus_id=s.id and ls.user_id=s.user_id
    where s.user_id=$1 and s.deleted_at is null and s.status<>'archived' order by s.updated_at desc`, [req.user!.id]);
  res.json(rows.map((r) => ({ id: r.id, title: r.title, description: r.description, status: r.status, targetDate: r.target_date, updatedAt: r.updated_at, levelCode: r.level_code,
    total: r.total, completed: r.completed, percentage: pct(r.completed, r.total), sessionStatus: r.session_status, currentTopic: r.current_topic })));
});

// ===== Método B: crear manualmente =====
syllabiRouter.post('/', async (req, res) => {
  const b = parse(metaSchema.extend({ topics: topicsSchema.min(1, 'Agrega al menos un tema') }), req.body);
  const id = await tx(async (c) => {
    const lid = await levelId(c, b.levelCode, req.user!.levelId);
    const s = (await c.query(`insert into personal_syllabi (user_id, title, description, study_goal, target_date, educational_level_id, status) values ($1,$2,$3,$4,$5,$6,'active') returning id`,
      [req.user!.id, b.title, b.description, b.studyGoal, b.targetDate || null, lid])).rows[0];
    await replaceTopics(c, s.id, b.topics);
    return s.id as string;
  });
  await audit(req.user!.id, 'syllabus.create', 'syllabus', id, { method: 'manual' });
  res.status(201).json({ id });
});

// ===== Método A: subir archivo =====
const uploadLimiter = rateLimit({ windowMs: 60 * 60_000, limit: config.env === 'test' ? 1000 : 20, keyGenerator: (r) => r.user!.id, validate: { }, message: { error: 'Demasiadas cargas. Inténtalo más tarde.', code: 'RATE_LIMIT' } });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

async function structureWithAi(text: string): Promise<{ title: string | null; topics: TopicIn[] } | null> {
  const ai = getProvider();
  if (!ai || !(await aiStatus()).available) return null;
  try {
    const p = syllabusStructurePrompt(text);
    const out = await ai.complete({ system: p.system, messages: [{ role: 'user', content: p.user }], maxTokens: 4000 });
    const data = z.object({ title: z.string().nullable().optional(), topics: z.array(topicIn).min(1) }).parse(extractJson(out.text));
    return { title: data.title ?? null, topics: clampDepth(data.topics) };
  } catch (e) { console.error('[AI structure]', (e as Error).message); return null; }
}

syllabiRouter.post('/upload', uploadLimiter, upload.single('file'), async (req, res) => {
  const f = req.file;
  if (!f) throw bad('Selecciona un archivo');
  const maxMb = await getSetting('max_upload_mb', 10);
  if (f.size > maxMb * 1024 * 1024) throw new HttpError(413, `El archivo supera el límite de ${maxMb} MB`, 'FILE_TOO_LARGE');
  const ext = path.extname(f.originalname || '').toLowerCase();
  const displayName = path.basename(f.originalname || 'documento').replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 120);
  let kind;
  try { kind = sniffKind(f.buffer, ext); } catch (e) { if (e instanceof ExtractError) throw new HttpError(415, e.message, 'BAD_FILE'); throw e; }

  // Almacenamiento privado: nombre aleatorio, fuera de cualquier carpeta pública, nunca se ejecuta
  const dir = path.resolve(config.uploadDir, req.user!.id);
  await fs.mkdir(dir, { recursive: true });
  const storageName = crypto.randomUUID() + '.bin';
  await fs.writeFile(path.join(dir, storageName), f.buffer, { mode: 0o600 });
  const doc = (await q1(`insert into uploaded_documents (user_id, file_name, file_type, file_size, sha256, storage_path, processing_status) values ($1,$2,$3,$4,$5,$6,'processing') returning id`,
    [req.user!.id, displayName, kind, f.size, crypto.createHash('sha256').update(f.buffer).digest('hex'), path.join(req.user!.id, storageName)]))!;

  let text: string;
  try { text = await extractText(f.buffer, kind); }
  catch (e) {
    const ee = e instanceof ExtractError ? e : new ExtractError('Error al procesar el archivo', 'failed');
    await q(`update uploaded_documents set processing_status='failed', extraction_status=$2, error_message=$3, processed_at=now() where id=$1`, [doc.id, ee.kind === 'empty' ? 'empty' : 'failed', ee.message]);
    throw new HttpError(422, ee.message, ee.kind === 'empty' ? 'NO_TEXT' : 'EXTRACT_FAILED');
  }

  const ai = await structureWithAi(text);
  let parsed = ai ?? parseSyllabusText(text);
  let method = ai ? 'ai' : 'heuristic';
  parsed = { ...parsed, topics: clampDepth(parsed.topics) };
  if (countTopics(parsed.topics) > MAX_TOPICS) { parsed = parseSyllabusText(text); parsed.topics = clampDepth(parsed.topics); method = 'heuristic'; }
  const chunks = chunkText(text);
  const syllabusId = await tx(async (c) => {
    await c.query(`update uploaded_documents set processing_status='done', extraction_status='ok', text_length=$2, processed_at=now() where id=$1`, [doc.id, text.length]);
    for (let i = 0; i < chunks.length; i++) await c.query('insert into document_chunks (document_id, user_id, chunk_index, content) values ($1,$2,$3,$4)', [doc.id, req.user!.id, i, chunks[i]]);
    const title = (parsed.title || displayName.replace(/\.[^.]+$/, '')).slice(0, 200);
    const s = (await c.query(`insert into personal_syllabi (user_id, title, educational_level_id, source_document_id, status) values ($1,$2,$3,$4,'draft') returning id`,
      [req.user!.id, title, req.user!.levelId, doc.id])).rows[0];
    if (parsed.topics.length) await replaceTopics(c, s.id, parsed.topics);
    return s.id as string;
  });
  await audit(req.user!.id, 'syllabus.upload', 'syllabus', syllabusId, { type: kind, bytes: f.size, method });
  res.status(201).json({ id: syllabusId, method, detectedTopics: parsed.topics.length, warning: parsed.topics.length ? null : 'No se detectaron temas automáticamente. Puedes agregarlos manualmente en la vista previa.' });
});

// ===== Detalle, edición, confirmación =====
async function detail(userId: string, id: string) {
  const s = await getOwnedSyllabus(userId, id);
  const flat = await getTopicsWithProgress(userId, id);
  const doc = s.source_document_id ? await q1('select id, file_name, file_type, extraction_status from uploaded_documents where id=$1 and user_id=$2', [s.source_document_id, userId]) : null;
  return {
    id: s.id, title: s.title, description: s.description, studyGoal: s.study_goal, targetDate: s.target_date, status: s.status,
    level: { code: s.level_code, name: s.level_name }, document: doc ? { id: doc.id, fileName: doc.file_name, fileType: doc.file_type } : null,
    progress: summarizeProgress(flat),
    topics: flat.map((t) => ({ id: t.id, parentId: t.parent_topic_id, title: t.title, description: t.description, objectives: t.learning_objectives, depth: t.depth, isLeaf: t.isLeaf, status: t.status, mastery: t.mastery })),
  };
}
syllabiRouter.get('/:id', async (req, res) => res.json(await detail(req.user!.id, parse(uuid, req.params.id))));

syllabiRouter.patch('/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await getOwnedSyllabus(req.user!.id, id);
  const b = parse(metaSchema.partial(), req.body);
  await tx(async (c) => {
    const lid = b.levelCode ? await levelId(c, b.levelCode, null) : null;
    await c.query(`update personal_syllabi set title=coalesce($2,title), description=coalesce($3,description), study_goal=coalesce($4,study_goal),
      target_date = case when $5::boolean then $6::date else target_date end, educational_level_id=coalesce($7,educational_level_id) where id=$1`,
      [id, b.title ?? null, b.description ?? null, b.studyGoal ?? null, b.targetDate !== undefined, b.targetDate || null, lid]);
  });
  res.json(await detail(req.user!.id, id));
});

syllabiRouter.put('/:id/topics', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await getOwnedSyllabus(req.user!.id, id);
  const { topics } = parse(z.object({ topics: topicsSchema }), req.body);
  await tx(async (c) => { await replaceTopics(c, id, topics); await c.query('update personal_syllabi set updated_at=now() where id=$1', [id]); });
  await audit(req.user!.id, 'syllabus.topics_update', 'syllabus', id);
  res.json(await detail(req.user!.id, id));
});

syllabiRouter.post('/:id/confirm', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const s = await getOwnedSyllabus(req.user!.id, id);
  const flat = await getTopicsWithProgress(req.user!.id, id);
  if (!flat.length) throw new HttpError(409, 'Agrega al menos un tema antes de crear la ruta de aprendizaje', 'CONFLICT');
  if (s.status === 'draft') await q(`update personal_syllabi set status='active' where id=$1`, [id]);
  await audit(req.user!.id, 'syllabus.confirm', 'syllabus', id);
  res.json({ ok: true });
});

syllabiRouter.post('/:id/archive', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await getOwnedSyllabus(req.user!.id, id);
  await q(`update personal_syllabi set status='archived' where id=$1`, [id]);
  res.json({ ok: true });
});

syllabiRouter.delete('/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await getOwnedSyllabus(req.user!.id, id);
  await q('update personal_syllabi set deleted_at=now() where id=$1', [id]);
  await logActivity(req.user!.id, null, null, 'syllabus_deleted', { syllabusId: id });
  await audit(req.user!.id, 'syllabus.delete', 'syllabus', id);
  res.json({ ok: true });
});

// ===== Documentos propios =====
export const documentsRouter = Router();
documentsRouter.use(requireRole('student'));
documentsRouter.get('/', async (req, res) => {
  const rows = await q(`select id, file_name, file_type, file_size, processing_status, extraction_status, error_message, created_at from uploaded_documents where user_id=$1 order by created_at desc`, [req.user!.id]);
  res.json(rows.map((r) => ({ id: r.id, fileName: r.file_name, fileType: r.file_type, size: r.file_size, processing: r.processing_status, extraction: r.extraction_status, error: r.error_message, createdAt: r.created_at })));
});
documentsRouter.get('/:id/file', async (req, res) => {
  const d = await q1('select file_name, storage_path from uploaded_documents where id=$1 and user_id=$2', [parse(uuid, req.params.id), req.user!.id]);
  if (!d) throw notFound('Documento no encontrado');
  const full = path.resolve(config.uploadDir, d.storage_path);
  if (!full.startsWith(path.resolve(config.uploadDir) + path.sep)) throw notFound();
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.file_name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.sendFile(full);
});
documentsRouter.delete('/:id', async (req, res) => {
  const d = await q1('select id, storage_path from uploaded_documents where id=$1 and user_id=$2', [parse(uuid, req.params.id), req.user!.id]);
  if (!d) throw notFound('Documento no encontrado');
  await q('delete from uploaded_documents where id=$1', [d.id]);
  await fs.rm(path.resolve(config.uploadDir, d.storage_path), { force: true });
  await audit(req.user!.id, 'document.delete', 'document', d.id);
  res.json({ ok: true });
});
void buildTree;
