import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Btn, Card, Empty, ErrorBox, PageLoading, Progress, errMsg, useUi } from '../ui';
import { Markdown } from '../markdown';
import { fmtDate, fmtDateTime, useFetch } from '../hooks';

const OFFSET = (i: number) => String.fromCharCode(65 + i);

/** Presenta y entrega una evaluación. Las respuestas correctas solo llegan del servidor tras entregar. */
export function AssessmentRunner({ assessmentId, onFinished, compact }: { assessmentId: string; onFinished?: (r: any) => void; compact?: boolean }) {
  const ui = useUi();
  const [run, setRun] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const submitRef = useRef<() => void>(() => {});

  useEffect(() => { api.post(`/assessments/${assessmentId}/start`).then(setRun).catch(setError); }, [assessmentId]);
  useEffect(() => {
    if (!run?.timeLimitMinutes) return;
    const end = new Date(run.startedAt).getTime() + run.timeLimitMinutes * 60000;
    const t = setInterval(() => { const s = Math.round((end - Date.now()) / 1000); setLeft(s); if (s <= 0) { clearInterval(t); submitRef.current(); } }, 1000);
    return () => clearInterval(t);
  }, [run]);

  const submit = async () => {
    if (busy || result) return;
    setBusy(true);
    try { const r = await api.post(`/attempts/${run.attemptId}/submit`, { answers }); setResult(r); onFinished?.(r); }
    catch (e) { ui.toast(errMsg(e), 'err'); } finally { setBusy(false); }
  };
  submitRef.current = submit;

  if (error) return <ErrorBox error={error} />;
  if (!run) return <PageLoading />;
  if (result) return <ResultView r={result} compact={compact} />;
  const answered = run.questions.filter((q: any) => answers[q.id] !== undefined && answers[q.id] !== '').length;
  return (
    <div className="stack">
      {!compact && <div><h1>{run.title}</h1>{run.description && <p className="muted">{run.description}</p>}</div>}
      <div className="row between wrap gap"><span className="muted">{answered} de {run.questions.length} respondidas · aprobación {run.passingScore}</span>{left !== null && <Badge tone={left < 60 ? 'bad' : 'info'}>{Math.max(0, Math.floor(left / 60))}:{String(Math.max(0, left % 60)).padStart(2, '0')}</Badge>}</div>
      <Progress value={(answered / run.questions.length) * 100} label="Preguntas respondidas" />
      {run.questions.map((q: any, i: number) => (
        <fieldset key={q.id} className="card" style={{ border: '1px solid var(--line)' }}>
          <legend className="sr-only">Pregunta {i + 1}</legend>
          <strong>{i + 1}. {q.text}</strong>
          {q.type === 'multiple_choice' && q.options.map((o: string, j: number) => <label key={j} className="q-opt"><input type="radio" name={q.id} checked={answers[q.id] === j} onChange={() => setAnswers({ ...answers, [q.id]: j })} /><span><b>{OFFSET(j)}.</b> {o}</span></label>)}
          {q.type === 'true_false' && [true, false].map((v) => <label key={String(v)} className="q-opt"><input type="radio" name={q.id} checked={answers[q.id] === v} onChange={() => setAnswers({ ...answers, [q.id]: v })} /><span>{v ? 'Verdadero' : 'Falso'}</span></label>)}
          {q.type === 'open' && <textarea aria-label={`Respuesta a la pregunta ${i + 1}`} value={answers[q.id] ?? ''} maxLength={5000} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder="Escribe tu respuesta…" style={{ marginTop: 8 }} />}
        </fieldset>
      ))}
      <div className="row end"><Btn busy={busy} onClick={async () => { if (answered < run.questions.length && !(await ui.confirm({ title: 'Entregar con preguntas sin responder', text: `Te faltan ${run.questions.length - answered} pregunta(s). Las no respondidas cuentan como incorrectas.`, confirmLabel: 'Entregar' }))) return; submit(); }}>Entregar evaluación</Btn></div>
    </div>
  );
}

export function ResultView({ r, compact }: { r: any; compact?: boolean }) {
  const a = r.attempt ?? r;
  const pending = a.status === 'pending_review';
  const passed = a.score != null && a.score >= r.assessment.passingScore;
  return (
    <div className="stack">
      <div className={`banner ${pending ? 'warn' : passed ? 'info' : 'warn'}`}>
        {pending ? <><strong>Pendiente de calificación</strong><p>Algunas respuestas abiertas aún no se calificaron (la IA no estuvo disponible o requiere revisión del docente).</p></> :
          <><strong style={{ fontSize: '1.3rem' }}>{Math.round(a.score)} / 100</strong> · {passed ? 'Alcanzaste el puntaje de aprobación.' : `No alcanzaste el mínimo (${r.assessment.passingScore}). Repasa los temas indicados y vuelve a intentarlo.`}
            {r.topic?.passed && <p>El tema quedó completado con dominio demostrado.</p>}{a.late && <p>Entregada fuera del tiempo límite.</p>}</>}
      </div>
      {r.results.map((q: any, i: number) => (
        <div key={q.questionId} className="card">
          <div className="row between gap"><strong>{i + 1}. {q.text}</strong>{q.isCorrect === true ? <Badge tone="ok">Correcta</Badge> : q.isCorrect === false ? <Badge tone="bad">Incorrecta</Badge> : <Badge>Pendiente</Badge>}</div>
          {q.type === 'multiple_choice' && q.options.map((o: string, j: number) => <div key={j} className={`q-opt ${j === q.correctAnswer ? 'good' : String(j) === String(q.yourAnswer) ? 'wrong' : ''}`}><span><b>{OFFSET(j)}.</b> {o} {j === q.correctAnswer && '(correcta)'} {String(j) === String(q.yourAnswer) && j !== q.correctAnswer && '(tu respuesta)'}</span></div>)}
          {q.type === 'true_false' && <p>Tu respuesta: <b>{q.yourAnswer === 'true' ? 'Verdadero' : q.yourAnswer === 'false' ? 'Falso' : 'Sin responder'}</b> · Correcta: <b>{q.correctAnswer ? 'Verdadero' : 'Falso'}</b></p>}
          {q.type === 'open' && <><p><b>Tu respuesta:</b> {q.yourAnswer || <em>Sin responder</em>}</p><p className="muted"><b>Criterios esperados:</b> {q.correctAnswer}</p></>}
          {q.feedback && <p className="small-t">{q.feedback}</p>}
          {q.explanation && <div className="banner info small-t"><Markdown text={q.explanation} /></div>}
        </div>
      ))}
      {!compact && <Link className="btn ghost" to="/assessments">Volver a evaluaciones</Link>}
    </div>
  );
}

export function AssessmentTake() {
  const { id } = useParams();
  const info = useFetch(`/assessments/${id}/info`);
  const [started, setStarted] = useState(false);
  return <Async state={info}>{(d) => started ? <AssessmentRunner assessmentId={id!} /> : (
    <div className="stack" style={{ maxWidth: 640 }}>
      <h1>{d.title}</h1>{d.description && <p>{d.description}</p>}
      <Card><ul><li>{d.timeLimitMinutes ? `Tiempo límite: ${d.timeLimitMinutes} minutos` : 'Sin límite de tiempo'}</li><li>Puntaje de aprobación: {d.passingScore}</li>{d.dueAt && <li>Fecha límite: {fmtDate(d.dueAt)}</li>}</ul>
        {d.attempts.length > 0 && <><h3>Intentos anteriores</h3>{d.attempts.map((a: any) => <Link key={a.id} className="list-item" to={`/attempts/${a.id}`}>{fmtDateTime(a.submittedAt)} · {a.score != null ? Math.round(a.score) : 'pendiente'}</Link>)}</>}
        <Btn style={{ marginTop: 12 }} onClick={() => setStarted(true)}>{d.attempts.length ? 'Intentar de nuevo' : 'Comenzar'}</Btn></Card>
    </div>)}</Async>;
}

export function AttemptView() {
  const { id } = useParams();
  const s = useFetch(`/attempts/${id}`);
  return <Async state={s}>{(d) => <div className="stack"><h1>{d.assessment.title}</h1><ResultView r={d} /></div>}</Async>;
}

export function AssessmentsPage() {
  const s = useFetch('/assessments/mine/history');
  return (
    <Async state={s}>{(d) => (
      <div className="stack">
        <h1>Evaluaciones</h1>
        <Card title="Pendientes en mis cursos">{d.pending.length ? d.pending.map((p: any) => <Link key={p.id} to={`/assessments/${p.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}><div className="grow"><strong>{p.title}</strong><div className="muted small-t">{p.course}</div></div>{p.due_at && <Badge tone="warn">vence {fmtDate(p.due_at)}</Badge>}<span className="btn sm">Comenzar</span></Link>) : <Empty icon="check" title="No tienes evaluaciones pendientes" />}</Card>
        <Card title="Historial">{d.attempts.length ? <div className="tbl-wrap"><table><thead><tr><th>Evaluación</th><th>Origen</th><th>Fecha</th><th>Resultado</th></tr></thead><tbody>
          {d.attempts.map((a: any) => <tr key={a.id}><td><Link to={`/attempts/${a.id}`}>{a.title}</Link></td><td>{a.source === 'ai' ? <Badge tone="info">Generada por IA</Badge> : <Badge>Docente</Badge>}</td><td>{fmtDateTime(a.submittedAt)}</td><td>{a.score != null ? <Badge tone={a.score >= a.passingScore ? 'ok' : 'warn'}>{Math.round(a.score)}</Badge> : <Badge>Pendiente</Badge>}</td></tr>)}</tbody></table></div> : <Empty icon="clipboard" title="Aún no has hecho evaluaciones" text="Las evaluaciones de tus cursos y las que genera tu tutor aparecerán aquí." />}</Card>
      </div>
    )}</Async>
  );
}
void useNavigate;
