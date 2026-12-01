import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../icons';
import { api, ApiError } from '../api';
import { Badge, Btn, Card, Empty, ErrorBox, Modal, PageLoading, Progress, Skeleton, errMsg, useUi } from '../ui';
import { Markdown } from '../markdown';
import { AssessmentRunner } from './Assessments';
import { fmtDateTime, useFetch } from '../hooks';

const QUICK = [
  { action: 'simpler', label: 'Explícalo más sencillo' }, { action: 'example', label: 'Dame un ejemplo' }, { action: 'summary', label: 'Resumen' },
  { action: 'exercise', label: 'Ejercicio guiado' }, { action: 'hint', label: 'Una pista' }, { action: 'check', label: 'Compruébame' },
];
const ST: Record<string, { i: string; t: string }> = { pending: { i: '○', t: 'Pendiente' }, in_progress: { i: '◐', t: 'En estudio' }, completed: { i: '●', t: 'Completado' } };
const ACT_LABEL: Record<string, string> = { explain: 'Explícame este tema', simpler: 'Explícalo más sencillo', example: 'Dame un ejemplo', summary: 'Hazme un resumen', exercise: 'Propón un ejercicio guiado', hint: 'Dame una pista', check: 'Compruébame con una pregunta', reinforce: 'Necesito refuerzo en este tema' };
const userText = (c: string) => { const m = c.match(/^\[(\w+)\]$|^\((\w+)\)$/); return m ? ACT_LABEL[m[1] ?? m[2]] ?? c : c; };
const MASTERY: Record<string, string> = { unassessed: 'Sin evaluar', needs_review: 'Requiere refuerzo', developing: 'En desarrollo', demonstrated: 'Dominio demostrado' };

export default function Tutor() {
  const { id } = useParams();
  const nav = useNavigate();
  const list = useFetch<any[]>(id ? null : '/syllabi');
  const status = useFetch('/tutor/status');
  if (!id) {
    if (list.loading || !list.data) return list.error ? <ErrorBox error={list.error} retry={list.reload} /> : <PageLoading />;
    const active = list.data.filter((s) => s.status === 'active' || s.status === 'completed');
    return (
      <div className="stack" style={{ maxWidth: 760 }}>
        <h1>Tutor IA</h1>
        {status.data && !status.data.available && <div className="banner warn" role="alert"><strong>Tutor no disponible.</strong> {status.data.message} Podrás crear y organizar temarios, pero no recibir explicaciones hasta que se configure.</div>}
        {active.length ? <Card title="Elige un temario para estudiar">{active.map((s) => (
          <button key={s.id} className="list-item" style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderBottom: '1px solid var(--line)', font: 'inherit', color: 'inherit', cursor: 'pointer' }} onClick={() => nav(`/tutor/${s.id}`)}>
            <div className="grow"><strong>{s.title}</strong><div className="muted small-t">{s.currentTopic ? `Tema actual: ${s.currentTopic}` : 'Sin iniciar'} · {s.completed}/{s.total} temas</div><Progress value={s.percentage} /></div>
            {s.sessionStatus === 'paused' ? <Badge tone="warn">En pausa</Badge> : s.status === 'completed' ? <Badge tone="ok">Completado</Badge> : null}
          </button>))}</Card>
          : <Card><Empty icon="book" title="Aún no tienes temarios" text="Sube tu temario (PDF, DOCX o TXT) o créalo manualmente. El tutor lo enseñará tema por tema."><Link className="btn" to="/syllabi/new">Crear temario</Link></Empty></Card>}
        {active.length > 0 && <Link to="/syllabi/new">+ Crear otro temario</Link>}
      </div>
    );
  }
  return <TutorSession key={id} id={id} aiOk={status.data ? status.data.available : true} aiMsg={status.data?.message} />;
}

function TutorSession({ id, aiOk, aiMsg }: { id: string; aiOk: boolean; aiMsg?: string }) {
  const ui = useUi();
  const nav = useNavigate();
  const [s, setS] = useState<any>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [sending, setSending] = useState(false);
  const [text, setText] = useState('');
  const [quiz, setQuiz] = useState<string | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [history, setHistory] = useState<any[] | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const log = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => { try { setS(await api.get(`/tutor/syllabi/${id}`)); setErr(null); } catch (e) { setErr(e as ApiError); } }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [s?.messages?.length, sending]);

  const act = async (fn: () => Promise<any>, ok?: string) => {
    try { const r = await fn(); if (r?.syllabus) setS(r); else if (r?.state) setS(r.state); if (ok) ui.toast(ok); return r; }
    catch (e) { ui.toast(errMsg(e), 'err'); }
  };
  const send = async (payload: { message?: string; action?: string }) => {
    if (sending) return;
    setSending(true);
    const optimistic = payload.message ?? `(${payload.action})`;
    setS((p: any) => ({ ...p, messages: [...p.messages, { id: 'tmp', role: 'user', content: optimistic, createdAt: new Date().toISOString() }] }));
    try {
      const r = await api.post(`/tutor/syllabi/${id}/chat`, payload);
      setS((p: any) => ({ ...p, messages: [...p.messages.filter((m: any) => m.id !== 'tmp'), ...r.messages] }));
      setText('');
    } catch (e) {
      setS((p: any) => ({ ...p, messages: p.messages.filter((m: any) => m.id !== 'tmp') }));
      if (payload.message) setText(payload.message);
      ui.toast(errMsg(e), 'err');
    } finally { setSending(false); }
  };

  if (err && !s) return <ErrorBox error={err} retry={load} />;
  if (!s) return <PageLoading />;
  if (s.syllabus.status === 'draft') return <Card><Empty icon="clipboard" title="Este temario aún es un borrador" text="Revisa y confirma la estructura para crear la ruta de aprendizaje."><Link className="btn" to={`/syllabi/${id}`}>Revisar temario</Link></Empty></Card>;

  const started = !!s.session;
  const paused = s.session?.status === 'paused';
  const done = s.session?.status === 'completed';
  const cur = s.current;
  const hasLesson = s.messages.some((m: any) => m.kind === 'lesson');
  const lastScore = s.assessments.find((a: any) => a.lastScore != null)?.lastScore;
  const canAdvance = cur?.status === 'completed';
  const openSummary = async () => { setSummary(await api.get(`/tutor/syllabi/${id}/summary`).catch((e) => { ui.toast(errMsg(e), 'err'); return null; })); };

  const genQuiz = async (final = false) => {
    setGenBusy(true);
    try { const r = await api.post(`/tutor/syllabi/${id}/${final ? 'final-assessment' : 'assessment'}`, {}); setQuiz(r.assessmentId); }
    catch (e) { ui.toast(errMsg(e), 'err'); } finally { setGenBusy(false); }
  };

  return (
    <div className="tutor">
      <aside className="tutor-side" style={sideOpen ? undefined : undefined}>
        <Card>
          <div className="row between"><h3>{s.syllabus.title}</h3></div>
          <div className="row between small-t muted" style={{ margin: '8px 0 4px' }}><span>{s.progress.completed} de {s.progress.total} temas</span><b>{s.progress.percentage}%</b></div>
          <Progress value={s.progress.percentage} label="Progreso del temario" big />
          <div className="row gap wrap" style={{ marginTop: 12 }}>
            {started && !done && (paused ? <Btn className="sm" onClick={() => act(() => api.post(`/tutor/syllabi/${id}/start`))}>Reanudar</Btn> : <Btn className="sm" variant="ghost" onClick={() => act(() => api.post(`/tutor/syllabi/${id}/pause`), 'Aprendizaje en pausa')}>Pausar</Btn>)}
            <Btn className="sm" variant="ghost" onClick={async () => setHistory(await api.get(`/tutor/syllabi/${id}/history`).catch(() => []))}>Sesiones</Btn>
            <Link className="btn ghost sm" to="/tutor">Otros temarios</Link>
          </div>
        </Card>
        <Card title="Ruta de aprendizaje">
          <nav aria-label="Temas del temario">
            {s.topics.map((t: any) => t.isLeaf ? (
              <button key={t.id} className={`topic ${cur?.id === t.id ? 'cur' : ''}`} style={{ paddingLeft: 8 + t.depth * 14 }} disabled={!started || t.status === 'pending'} aria-current={cur?.id === t.id ? 'step' : undefined}
                onClick={() => act(() => api.post(`/tutor/syllabi/${id}/select-topic`, { topicId: t.id }))} title={ST[t.status].t}>
                <span aria-hidden style={{ color: t.status === 'completed' ? 'var(--ok)' : 'var(--accent)' }}>{ST[t.status].i}</span><span className="grow">{t.title}</span><span className="sr-only">{ST[t.status].t}</span>
                {t.mastery === 'demonstrated' && <span title="Dominio demostrado" aria-label="Dominio demostrado"><Icon name="target" size={14} /></span>}{t.mastery === 'needs_review' && <span title="Requiere refuerzo" aria-label="Requiere refuerzo"><Icon name="alert" size={14} /></span>}
              </button>) : <div key={t.id} className="topic unit" style={{ paddingLeft: 8 + t.depth * 14 }}>{t.title}</div>)}
          </nav>
        </Card>
      </aside>

      <section className="card tutor-main" aria-label="Chat con el tutor">
        <div className="chat-head row between wrap gap">
          <div><strong>{cur ? cur.title : 'Tutor IA'}</strong><div className="small-t muted">{cur ? `${ST[cur.status].t} · ${MASTERY[cur.mastery]}` : ''}</div></div>
          <div className="row gap wrap">
            {started && cur && !paused && !done && <>
              <Btn className="sm" variant="soft" busy={genBusy} disabled={!aiOk || !hasLesson} title={!hasLesson ? 'Primero estudia el tema' : ''} onClick={() => genQuiz(false)}>Evaluarme</Btn>
              {cur.status !== 'completed' && s.criteria.allowManualCompletion && <Btn className="sm" variant="ghost" onClick={async () => { if (await ui.confirm({ title: 'Marcar como estudiado', text: 'El tema quedará completado pero SIN dominio demostrado. Para demostrarlo, aprueba su evaluación.', confirmLabel: 'Marcar como estudiado' })) act(() => api.post(`/tutor/syllabi/${id}/mark-studied`)); }}>Ya lo estudié</Btn>}
              {canAdvance && <Btn className="sm" onClick={async () => { const r = await act(() => api.post(`/tutor/syllabi/${id}/advance`)); if (r?.done) openSummary(); }}>Siguiente tema →</Btn>}
            </>}
            {done && <><Btn className="sm" onClick={openSummary}>Ver resumen final</Btn><Btn className="sm" variant="ghost" onClick={() => act(() => api.post(`/tutor/syllabi/${id}/reopen`))}>Repasar</Btn></>}
          </div>
        </div>

        {!aiOk && <div className="banner warn" role="alert" style={{ margin: 12 }}><strong>El tutor de IA no está disponible.</strong> {aiMsg} No se simularán respuestas.</div>}
        {paused && <div className="banner info" style={{ margin: 12 }}>El aprendizaje está en pausa. Pulsa “Reanudar” para continuar donde lo dejaste.</div>}

        <div className="chat-log" ref={log} aria-live="polite">
          {!started ? (
            <Empty icon="play" title="¿Listo para empezar?" text="El tutor te enseñará el primer tema y avanzarás en orden, tema por tema."><Btn disabled={!aiOk} onClick={() => act(() => api.post(`/tutor/syllabi/${id}/start`))}>Comenzar el temario</Btn></Empty>
          ) : (
            <>
              {!s.messages.length && cur && <Empty icon="book" title={`Tema: ${cur.title}`} text="Pide al tutor que te explique este tema."><Btn disabled={!aiOk || sending || paused} onClick={() => send({ action: 'explain' })}>Explícame este tema</Btn></Empty>}
              {s.messages.map((m: any) => m.role === 'user'
                ? <div key={m.id} className="msg user">{userText(m.content)}</div>
                : <div key={m.id} className="msg ai"><span className="tag">Respuesta generada por IA{m.model ? ` · ${m.model}` : ''}</span><Markdown text={m.content} /></div>)}
              {sending && <div className="msg ai" aria-label="El tutor está escribiendo"><span className="typing"><span /><span /><span /></span></div>}
              {lastScore != null && cur?.status !== 'completed' && lastScore < s.criteria.minScorePct && !sending && <div className="banner warn">Tu última evaluación fue {Math.round(lastScore)} (mínimo {s.criteria.minScorePct}). <button className="chip" onClick={() => send({ action: 'reinforce' })}>Pedir refuerzo</button></div>}
            </>
          )}
        </div>

        {started && !done && (
          <>
            <div className="quick" role="group" aria-label="Acciones rápidas">{QUICK.map((q) => <button key={q.action} className="chip" disabled={sending || !aiOk || paused || !cur} onClick={() => send({ action: q.action })}>{q.label}</button>)}</div>
            <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ message: text.trim() }); }}>
              <textarea aria-label="Escribe tu pregunta" value={text} maxLength={4000} rows={1} placeholder={aiOk ? 'Pregunta sobre el tema actual…' : 'Tutor no disponible'} disabled={!aiOk || paused}
                onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim()) send({ message: text.trim() }); } }} />
              <Btn type="submit" disabled={!text.trim() || !aiOk || paused} busy={sending} aria-label="Enviar mensaje">Enviar </Btn>
            </form>
            <div className="small-t muted" style={{ padding: '0 14px 10px' }}>Las respuestas las genera una IA y pueden contener errores. «[Del temario]» indica contenido de tu documento y «[Complemento]» información adicional del tutor.</div>
          </>
        )}
      </section>

      {quiz && <Modal title="Evaluación del tema" wide onClose={() => { setQuiz(null); load(); }}><AssessmentRunner assessmentId={quiz} compact onFinished={() => load()} /><div className="row end" style={{ marginTop: 12 }}><Btn variant="ghost" onClick={() => { setQuiz(null); load(); }}>Cerrar</Btn></div></Modal>}
      {history && <Modal title="Historial de sesiones" onClose={() => setHistory(null)}>{history.length ? history.map((h: any, i: number) => <div key={i} className="list-item"><span className="grow">{h.kind.replace(/_/g, ' ')}{h.topic && <span className="muted"> · {h.topic}</span>}</span><span className="muted small-t">{fmtDateTime(h.createdAt)}</span></div>) : <Empty title="Sin registros" />}</Modal>}
      {summary && (
        <Modal title={`Resumen: ${summary.title}`} wide onClose={() => setSummary(null)}>
          <p><b>{summary.progress.percentage}%</b> completado · {summary.progress.completed} de {summary.progress.total} temas</p>
          <div className="tbl-wrap"><table><thead><tr><th>Tema</th><th>Estado</th><th>Dominio</th><th>Mejor nota</th></tr></thead><tbody>{summary.topics.map((t: any) => <tr key={t.id}><td>{t.title}</td><td>{ST[t.status].t}</td><td>{MASTERY[t.mastery]}</td><td>{t.bestScore != null ? Math.round(t.bestScore) : '—'}</td></tr>)}</tbody></table></div>
          {summary.recommendations.length > 0 && <><h3 style={{ marginTop: 14 }}>Recomendaciones de repaso</h3><ul>{summary.recommendations.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul></>}
          {summary.finalAttempts.length > 0 && <p>Evaluación final: {summary.finalAttempts.map((a: any) => Math.round(a.score)).join(', ')}</p>}
          <p className="muted small-t">{summary.note}</p>
          <div className="row end gap"><Btn variant="ghost" onClick={() => setSummary(null)}>Cerrar</Btn><Btn busy={genBusy} disabled={!aiOk} onClick={async () => { setSummary(null); await genQuiz(true); }}>Hacer evaluación final</Btn></div>
        </Modal>
      )}
    </div>
  );
}
void Skeleton; void nav_unused;
function nav_unused() {}
