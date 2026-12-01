import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Icon } from '../icons';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, BarChart, Btn, Card, Check, Empty, Input, Modal, Progress, Select, Stat, Tabs, TextArea, errMsg, useUi } from '../ui';
import { Markdown } from '../markdown';
import { fmtDate, fmtDateTime, useFetch } from '../hooks';

const STATUS: Record<string, [string, 'ok' | 'neutral' | 'warn']> = { published: ['Publicado', 'ok'], draft: ['Borrador', 'neutral'], inactive: ['Inactivo', 'warn'] };

export function Courses() {
  const { user } = useAuth();
  return user!.role === 'student' ? <StudentCourses /> : <ManagedCourses />;
}

function StudentCourses() {
  const ui = useUi();
  const [tab, setTab] = useState('mine');
  const [q, setQ] = useState('');
  const mine = useFetch<any[]>('/courses/mine');
  const cat = useFetch<any>(tab === 'catalog' ? `/courses/catalog?q=${encodeURIComponent(q)}` : null);
  return (
    <div className="stack">
      <h1>Cursos</h1>
      <Tabs tabs={[{ key: 'mine', label: 'Mis cursos' }, { key: 'catalog', label: 'Explorar catálogo' }]} value={tab} onChange={setTab} />
      {tab === 'mine' ? <Async state={mine}>{(l: any[]) => l.length ? <div className="grid cols-3">{l.map((c) => <Card key={c.id}><h3>{c.title}</h3><p className="muted small-t">Docente: {c.teacher}</p><Progress value={c.percentage} /><div className="small-t muted">{c.done_lessons}/{c.total_lessons} lecciones</div><Link className="btn sm" style={{ marginTop: 10 }} to={`/courses/${c.id}`}>Continuar</Link></Card>)}</div> : <Card><Empty icon="grad" title="No estás inscrito en cursos" text="Explora el catálogo de tu nivel educativo."><Btn onClick={() => setTab('catalog')}>Ver catálogo</Btn></Empty></Card>}</Async> : (
        <>
          <form onSubmit={(e) => { e.preventDefault(); cat.reload(); }} className="row gap"><input aria-label="Buscar cursos" placeholder="Buscar cursos…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} /><Btn type="submit" variant="soft">Buscar</Btn></form>
          <Async state={cat}>{(d: any) => d.items.length ? <div className="grid cols-3">{d.items.map((c: any) => <Card key={c.id}><h3>{c.title}</h3><p className="muted small-t">{c.subject ?? 'General'} · {c.teacher} · {c.lessons} lecciones</p><p>{c.description?.slice(0, 120)}</p>
            {c.enrolled ? <Link className="btn soft sm" to={`/courses/${c.id}`}>Abrir</Link> : <Btn className="sm" onClick={async () => { try { await api.post(`/courses/${c.id}/enroll`); ui.toast('Inscripción realizada'); cat.reload(); mine.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } }}>Inscribirme</Btn>}</Card>)}</div> : <Card><Empty icon="search" title="No hay cursos publicados para tu nivel" text="Prueba con otra búsqueda o vuelve más tarde." /></Card>}</Async>
        </>
      )}
    </div>
  );
}

function ManagedCourses() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const ui = useUi();
  const s = useFetch<any[]>('/courses/mine');
  const levels = useFetch<any[]>('/catalog/levels');
  const subjects = useFetch<any[]>('/catalog/subjects');
  const [f, setF] = useState({ title: '', description: '', levelId: '', subjectId: '' });
  const [fe, setFe] = useState<Record<string, string>>({});
  const nav = useNavigate();
  const open = sp.get('new') === '1';
  const subs = (subjects.data ?? []).filter((x) => !f.levelId || x.levelId === f.levelId);
  const adminSetStatus = async (id: string, status: string) => { try { await api.post(`/courses/${id}/status`, { status }); s.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  return (
    <div className="stack">
      <div className="row between wrap gap"><h1>{user!.role === 'admin' ? 'Cursos de la plataforma' : 'Mis cursos'}</h1><Btn onClick={() => setSp({ new: '1' })}>+ Nuevo curso</Btn></div>
      <Async state={s}>{(l: any[]) => l.length ? <Card><div className="tbl-wrap"><table><thead><tr><th>Curso</th><th>Nivel</th><th>Estudiantes</th><th>Estado</th><th /></tr></thead><tbody>{l.map((c) => <tr key={c.id}><td><Link to={`/courses/${c.id}`}><strong>{c.title}</strong></Link><div className="muted small-t">{c.subject ?? ''}</div></td><td>{c.level}</td><td>{c.students}</td><td><Badge tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Badge></td>
        <td className="row gap"><Link className="btn ghost sm" to={`/courses/${c.id}`}>Gestionar</Link>{user!.role === 'admin' && (c.status === 'published' ? <Btn variant="ghost" className="sm" onClick={() => adminSetStatus(c.id, 'inactive')}>Desactivar</Btn> : <Btn variant="ghost" className="sm" onClick={() => adminSetStatus(c.id, 'published')}>Publicar</Btn>)}</td></tr>)}</tbody></table></div></Card>
        : <Card><Empty icon="grad" title="Aún no hay cursos" text="Crea un curso y organiza unidades, lecciones y evaluaciones."><Btn onClick={() => setSp({ new: '1' })}>Crear curso</Btn></Empty></Card>}</Async>
      {open && <Modal title="Nuevo curso" onClose={() => setSp({})}>
        <form onSubmit={async (e) => { e.preventDefault(); setFe({}); try { const r = await api.post('/courses', { title: f.title, description: f.description, levelId: f.levelId, subjectId: f.subjectId || null }); nav(`/courses/${r.id}`); } catch (x: any) { setFe({ ...(x.fields ?? {}), _: errMsg(x) }); } }}>
          <Input label="Título" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={fe.title} required />
          <Select label="Nivel educativo" value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value, subjectId: '' })} error={fe.levelId} required><option value="">Selecciona…</option>{levels.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
          <Select label="Materia (opcional)" value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}><option value="">Sin materia</option>{subs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <TextArea label="Descripción" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          {fe._ && !fe.title && !fe.levelId && <div className="err">{fe._}</div>}
          <div className="row end gap"><Btn type="button" variant="ghost" onClick={() => setSp({})}>Cancelar</Btn><Btn type="submit">Crear</Btn></div>
        </form></Modal>}
    </div>
  );
}

// ===================== Detalle del curso =====================
export function CourseDetail() {
  const { id } = useParams();
  const s = useFetch(`/courses/${id}`);
  return <Async state={s}>{(d) => d.manage ? <Manage d={d} reload={s.reload} /> : <StudentView d={d} reload={s.reload} />}</Async>;
}

function StudentView({ d, reload }: { d: any; reload: () => void }) {
  const ui = useUi();
  const c = d.course;
  const [tab, setTab] = useState('lessons');
  const [chat, setChat] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(null);
  const ann = useFetch<any[]>(d.enrolled ? `/courses/${c.id}/announcements` : null);
  const asm = useFetch<any[]>(d.enrolled ? `/courses/${c.id}/assessments` : null);
  const all = d.units.flatMap((u: any) => u.lessons);
  const done = all.filter((l: any) => l.done).length;
  const toggle = async (l: any) => { try { l.done ? await api.del(`/lessons/${l.id}/complete`) : await api.post(`/lessons/${l.id}/complete`); reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  return (
    <div className="stack">
      <div className="row between wrap gap"><div><h1>{c.title}</h1><p className="muted">{c.level} · {c.subject ?? 'General'} · Docente: {c.teacher}</p></div>
        {d.enrolled ? <Btn variant="ghost" onClick={async () => { if (await ui.confirm({ title: 'Salir del curso', text: 'Conservarás tu historial, pero dejarás de ver el contenido.', confirmLabel: 'Salir', danger: true })) { await api.del(`/courses/${c.id}/enroll`); reload(); } }}>Salir del curso</Btn> : <Btn onClick={async () => { try { await api.post(`/courses/${c.id}/enroll`); reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } }}>Inscribirme</Btn>}</div>
      {c.description && <p>{c.description}</p>}
      {d.enrolled ? <>
        <Card><div className="row between small-t muted"><span>Progreso</span><b>{done}/{all.length} lecciones</b></div><Progress value={all.length ? (done / all.length) * 100 : 0} big />
          <p className="small-t muted">Completar lecciones indica avance; el dominio se demuestra con las evaluaciones.</p></Card>
        <Tabs tabs={[{ key: 'lessons', label: 'Contenido' }, { key: 'assess', label: 'Evaluaciones' }, { key: 'ann', label: 'Anuncios' }]} value={tab} onChange={setTab} />
        {tab === 'lessons' && d.units.map((u: any) => <Card key={u.id} title={u.title}>{u.description && <p className="muted">{u.description}</p>}{u.lessons.map((l: any) => (
          <div key={l.id}><div className="list-item"><input type="checkbox" aria-label={`Marcar “${l.title}” como completada`} checked={l.done} onChange={() => toggle(l)} style={{ width: 20, height: 20 }} />
            <button className="grow" style={{ background: 'none', border: 0, textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer', fontWeight: 700 }} onClick={() => setOpen(open === l.id ? null : l.id)}>{l.title}</button>{l.estimated_duration && <span className="muted small-t">{l.estimated_duration} min</span>}</div>
            {open === l.id && <div style={{ padding: '4px 0 12px 32px' }}><Markdown text={l.content || '_Sin contenido de texto._'} />{l.resources.map((r: any) => <div key={r.id}><a href={r.resource_url} target="_blank" rel="noopener noreferrer">{r.title}</a></div>)}<Btn variant="soft" className="sm" style={{ marginTop: 8 }} onClick={() => setChat(l)}>Preguntar al tutor sobre esta lección</Btn></div>}</div>))}{!u.lessons.length && <p className="muted">Sin lecciones publicadas.</p>}</Card>)}
        {tab === 'assess' && <Async state={asm}>{(l: any[]) => l.length ? <Card>{l.map((a) => <Link key={a.id} className="list-item" to={`/assessments/${a.id}`} style={{ textDecoration: 'none', color: 'inherit' }}><div className="grow"><strong>{a.title}</strong><div className="muted small-t">{a.questions} preguntas{a.dueAt ? ` · vence ${fmtDate(a.dueAt)}` : ''}</div></div>{a.bestScore != null ? <Badge tone={a.bestScore >= a.passingScore ? 'ok' : 'warn'}>Mejor: {Math.round(a.bestScore)}</Badge> : <Badge>Sin intentos</Badge>}</Link>)}</Card> : <Card><Empty icon="clipboard" title="Sin evaluaciones publicadas" /></Card>}</Async>}
        {tab === 'ann' && <Async state={ann}>{(l: any[]) => l.length ? l.map((a) => <Card key={a.id} title={a.title}><p>{a.body}</p><span className="muted small-t">{a.author} · {fmtDateTime(a.createdAt)}</span></Card>) : <Card><Empty icon="megaphone" title="Sin anuncios" /></Card>}</Async>}
      </> : <Card title="Contenido del curso"><p className="muted">Inscríbete para ver las lecciones y recursos.</p>{d.units.map((u: any) => <div key={u.id}><strong>{u.title}</strong><ul>{u.lessons.map((l: any) => <li key={l.id}>{l.title}</li>)}</ul></div>)}</Card>}
      {chat && <LessonChat lesson={chat} onClose={() => setChat(null)} />}
    </div>
  );
}

function LessonChat({ lesson, onClose }: { lesson: any; onClose: () => void }) {
  const ui = useUi();
  const hist = useFetch<any[]>(`/tutor/lessons/${lesson.id}/messages`);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [t, setT] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (hist.data) setMsgs(hist.data); }, [hist.data]);
  const send = async () => {
    if (!t.trim() || busy) return; const m = t.trim(); setBusy(true); setT('');
    setMsgs((x) => [...x, { role: 'user', content: m }]);
    try { const r = await api.post(`/tutor/lessons/${lesson.id}/chat`, { message: m }); setMsgs((x) => [...x, { role: 'assistant', content: r.answer }]); }
    catch (e) { ui.toast(errMsg(e), 'err'); setMsgs((x) => x.slice(0, -1)); setT(m); } finally { setBusy(false); }
  };
  return <Modal title={`Tutor: ${lesson.title}`} wide onClose={onClose}>
    <div className="chat-log" style={{ maxHeight: '50vh', border: '1px solid var(--line)', borderRadius: 10 }}>{msgs.length ? msgs.map((m, i) => m.role === 'user' ? <div key={i} className="msg user">{m.content}</div> : <div key={i} className="msg ai"><span className="tag">Respuesta generada por IA</span><Markdown text={m.content} /></div>) : <Empty icon="message" title="Haz tu primera pregunta sobre esta lección" />}{busy && <div className="msg ai"><span className="typing"><span /><span /><span /></span></div>}</div>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}><textarea aria-label="Tu pregunta" value={t} onChange={(e) => setT(e.target.value)} maxLength={3000} /><Btn type="submit" busy={busy} disabled={!t.trim()}>Enviar</Btn></form></Modal>;
}

// ===================== Gestión del curso (docente / admin) =====================
function Manage({ d, reload }: { d: any; reload: () => void }) {
  const ui = useUi();
  const nav = useNavigate();
  const c = d.course;
  const [tab, setTab] = useState('content');
  const run = async (fn: () => Promise<any>, ok?: string) => { try { await fn(); if (ok) ui.toast(ok); reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  return (
    <div className="stack">
      <div className="row between wrap gap"><div><h1>{c.title}</h1><p className="muted">{c.level} · {c.subject ?? 'General'} · <Badge tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Badge></p></div>
        <div className="row gap wrap">
          {c.status !== 'published' ? <Btn onClick={() => run(() => api.post(`/courses/${c.id}/status`, { status: 'published' }), 'Curso publicado')}>Publicar</Btn> : <Btn variant="ghost" onClick={() => run(() => api.post(`/courses/${c.id}/status`, { status: 'inactive' }), 'Curso desactivado')}>Desactivar</Btn>}
          <Btn variant="ghost" onClick={async () => { if (await ui.confirm({ title: 'Eliminar curso', text: 'Solo es posible si no tiene estudiantes inscritos.', danger: true, confirmLabel: 'Eliminar' })) run(async () => { await api.del(`/courses/${c.id}`); nav('/courses'); }); }}>Eliminar</Btn>
        </div></div>
      <Tabs tabs={[{ key: 'content', label: 'Contenido' }, { key: 'assess', label: 'Evaluaciones' }, { key: 'students', label: 'Estudiantes' }, { key: 'stats', label: 'Estadísticas' }, { key: 'ann', label: 'Anuncios' }, { key: 'info', label: 'Datos del curso' }]} value={tab} onChange={setTab} />
      {tab === 'content' && <ContentEditor d={d} run={run} />}
      {tab === 'assess' && <AssessmentsManager courseId={c.id} />}
      {tab === 'students' && <StudentsTab courseId={c.id} />}
      {tab === 'stats' && <StatsTab courseId={c.id} />}
      {tab === 'ann' && <AnnouncementsTab courseId={c.id} />}
      {tab === 'info' && <InfoTab c={c} run={run} />}
    </div>
  );
}

function InfoTab({ c, run }: { c: any; run: any }) {
  const [f, setF] = useState({ title: c.title, description: c.description ?? '' });
  return <Card><Input label="Título" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /><TextArea label="Descripción" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /><Btn onClick={() => run(() => api.patch(`/courses/${c.id}`, f), 'Datos guardados')}>Guardar</Btn></Card>;
}

function ContentEditor({ d, run }: { d: any; run: (fn: () => Promise<any>, ok?: string) => void }) {
  const ui = useUi();
  const [unitForm, setUnitForm] = useState(false);
  const [uTitle, setUTitle] = useState('');
  const [lesson, setLesson] = useState<any>(null);
  const [res, setRes] = useState<any>(null);
  return (
    <div className="stack">
      {d.units.map((u: any) => (
        <Card key={u.id} title={u.title} action={<div className="row gap"><Btn className="sm" variant="soft" onClick={() => setLesson({ unitId: u.id, title: '', content: '', status: 'draft', estimatedDuration: '' })}>+ Lección</Btn><Btn className="sm" variant="ghost" onClick={async () => { if (await ui.confirm({ title: `Eliminar unidad “${u.title}”`, text: 'Se eliminarán sus lecciones y recursos.', danger: true, confirmLabel: 'Eliminar' })) run(() => api.del(`/units/${u.id}`)); }}>Eliminar</Btn></div>}>
          {u.lessons.map((l: any) => <div key={l.id} className="list-item"><div className="grow"><strong>{l.title}</strong> <Badge tone={l.status === 'published' ? 'ok' : 'neutral'}>{l.status === 'published' ? 'Publicada' : 'Borrador'}</Badge><div className="muted small-t">{l.resources.length} recurso(s)</div></div>
            <Btn className="sm" variant="ghost" onClick={() => setRes(l)}>Recursos</Btn><Btn className="sm" variant="ghost" onClick={() => setLesson({ id: l.id, title: l.title, content: l.content, status: l.status, estimatedDuration: l.estimated_duration ?? '' })}>Editar</Btn>
            <Btn className="sm" variant="ghost" onClick={async () => { if (await ui.confirm({ title: 'Eliminar lección', danger: true, confirmLabel: 'Eliminar' })) run(() => api.del(`/lessons/${l.id}`)); }}>Quitar</Btn></div>)}
          {!u.lessons.length && <p className="muted">Sin lecciones todavía.</p>}
        </Card>))}
      {!d.units.length && <Card><Empty icon="layers" title="Aún no hay unidades" text="Empieza creando una unidad y agrega lecciones."/></Card>}
      <div><Btn variant="soft" onClick={() => setUnitForm(true)}>+ Nueva unidad</Btn></div>
      {unitForm && <Modal title="Nueva unidad" onClose={() => setUnitForm(false)} small><form onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/courses/${d.course.id}/units`, { title: uTitle }), 'Unidad creada'); setUnitForm(false); setUTitle(''); }}><Input label="Título" value={uTitle} onChange={(e) => setUTitle(e.target.value)} required /><div className="row end"><Btn type="submit">Crear</Btn></div></form></Modal>}
      {lesson && <Modal title={lesson.id ? 'Editar lección' : 'Nueva lección'} wide onClose={() => setLesson(null)}>
        <form onSubmit={(e) => { e.preventDefault(); const body = { title: lesson.title, content: lesson.content, status: lesson.status, estimatedDuration: lesson.estimatedDuration ? Number(lesson.estimatedDuration) : null };
          run(() => lesson.id ? api.patch(`/lessons/${lesson.id}`, body) : api.post(`/units/${lesson.unitId}/lessons`, body), 'Lección guardada'); setLesson(null); }}>
          <Input label="Título" value={lesson.title} onChange={(e) => setLesson({ ...lesson, title: e.target.value })} required />
          <TextArea label="Contenido (admite Markdown)" rows={10} value={lesson.content} onChange={(e) => setLesson({ ...lesson, content: e.target.value })} style={{ minHeight: 200 }} />
          <div className="grid cols-2"><Input label="Duración estimada (min)" type="number" min={1} value={lesson.estimatedDuration} onChange={(e) => setLesson({ ...lesson, estimatedDuration: e.target.value })} /><Select label="Estado" value={lesson.status} onChange={(e) => setLesson({ ...lesson, status: e.target.value })}><option value="draft">Borrador</option><option value="published">Publicada</option></Select></div>
          <div className="row end gap"><Btn type="button" variant="ghost" onClick={() => setLesson(null)}>Cancelar</Btn><Btn type="submit">Guardar</Btn></div></form></Modal>}
      {res && <ResourcesModal lesson={res} onClose={() => setRes(null)} run={run} />}
    </div>
  );
}
function ResourcesModal({ lesson, onClose, run }: { lesson: any; onClose: () => void; run: any }) {
  const [f, setF] = useState({ title: '', url: '', type: 'link' });
  const [list, setList] = useState<any[]>(lesson.resources);
  const [err, setErr] = useState('');
  return <Modal title={`Recursos: ${lesson.title}`} onClose={onClose}>
    {list.map((r) => <div key={r.id} className="list-item"><a className="grow" href={r.resource_url} target="_blank" rel="noopener noreferrer">{r.title}</a><Btn className="sm" variant="ghost" onClick={async () => { await api.del(`/resources/${r.id}`); setList(list.filter((x) => x.id !== r.id)); run(async () => {}); }}>Quitar</Btn></div>)}
    <form onSubmit={async (e) => { e.preventDefault(); setErr(''); try { const r = await api.post(`/lessons/${lesson.id}/resources`, f); setList([...list, { id: r.id, title: f.title, resource_url: f.url }]); setF({ title: '', url: '', type: 'link' }); run(async () => {}); } catch (x) { setErr(errMsg(x)); } }} style={{ marginTop: 12 }}>
      <Input label="Título" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /><Input label="Enlace (https://…)" type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} required />
      <Select label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="link">Enlace</option><option value="document">Documento</option><option value="video">Video</option></Select>
      {err && <div className="err">{err}</div>}<Btn type="submit">Agregar recurso</Btn></form></Modal>;
}

// ===== Constructor de evaluaciones =====
const blankQ = (type = 'multiple_choice'): any => type === 'multiple_choice' ? { type, text: '', options: ['', ''], correct: 0, explanation: '', points: 1 } : type === 'true_false' ? { type, text: '', correct: true, explanation: '', points: 1 } : { type, text: '', reference: '', explanation: '', points: 1 };
function AssessmentsManager({ courseId }: { courseId: string }) {
  const ui = useUi();
  const s = useFetch<any[]>(`/courses/${courseId}/assessments`);
  const [edit, setEdit] = useState<any>(null);
  const [results, setResults] = useState<any>(null);
  const openEdit = async (a?: any) => { if (!a) return setEdit({ title: '', description: '', type: 'quiz', timeLimitMinutes: '', passingScore: 60, dueAt: '', questions: [blankQ()] }); try { const m = await api.get(`/assessments/${a.id}/manage`); setEdit({ ...m, timeLimitMinutes: m.timeLimitMinutes ?? '', dueAt: m.dueAt ? m.dueAt.slice(0, 16) : '', locked: a.attempts > 0 }); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  const save = async () => {
    const body = { title: edit.title, description: edit.description, type: edit.type, passingScore: Number(edit.passingScore), timeLimitMinutes: edit.timeLimitMinutes ? Number(edit.timeLimitMinutes) : null, dueAt: edit.dueAt ? new Date(edit.dueAt).toISOString() : null,
      questions: edit.questions.map((q: any) => ({ ...q, points: Number(q.points) || 1 })) };
    try { edit.id ? await api.put(`/assessments/${edit.id}`, body) : await api.post(`/courses/${courseId}/assessments`, body); ui.toast('Evaluación guardada'); setEdit(null); s.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); }
  };
  const setQ = (i: number, p: any) => setEdit({ ...edit, questions: edit.questions.map((q: any, j: number) => (j === i ? { ...q, ...p } : q)) });
  return (
    <div className="stack">
      <div><Btn onClick={() => openEdit()}>+ Nueva evaluación</Btn></div>
      <Async state={s}>{(l: any[]) => l.length ? <Card>{l.map((a) => <div key={a.id} className="list-item"><div className="grow"><strong>{a.title}</strong> <Badge tone={a.status === 'published' ? 'ok' : 'neutral'}>{{ published: 'Publicada', draft: 'Borrador', archived: 'Archivada' }[a.status as 'draft']}</Badge><div className="muted small-t">{a.questions} preguntas · {a.attempts} intentos{a.dueAt ? ` · vence ${fmtDate(a.dueAt)}` : ''}</div></div>
        <Btn className="sm" variant="ghost" onClick={async () => setResults({ a, rows: await api.get(`/assessments/${a.id}/results`) })}>Resultados</Btn>
        {a.status !== 'published' ? <Btn className="sm" onClick={async () => { await api.post(`/assessments/${a.id}/status`, { status: 'published' }); ui.toast('Publicada y notificada a los estudiantes'); s.reload(); }}>Publicar</Btn> : <Btn className="sm" variant="ghost" onClick={async () => { await api.post(`/assessments/${a.id}/status`, { status: 'archived' }); s.reload(); }}>Archivar</Btn>}
        <Btn className="sm" variant="ghost" onClick={() => openEdit(a)}>{a.attempts ? 'Ver' : 'Editar'}</Btn></div>)}</Card> : <Card><Empty icon="clipboard" title="Sin evaluaciones" text="Crea cuestionarios con preguntas de opción múltiple, verdadero/falso o abiertas." /></Card>}</Async>
      {edit && <Modal title={edit.id ? 'Evaluación' : 'Nueva evaluación'} wide onClose={() => setEdit(null)}>
        {edit.locked && <div className="banner warn">Ya existen intentos: las preguntas no se pueden modificar.</div>}
        <Input label="Título" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} disabled={edit.locked} />
        <TextArea label="Instrucciones" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} disabled={edit.locked} />
        <div className="grid cols-3"><Input label="Tiempo límite (min)" type="number" min={1} value={edit.timeLimitMinutes} onChange={(e) => setEdit({ ...edit, timeLimitMinutes: e.target.value })} disabled={edit.locked} /><Input label="Puntaje para aprobar" type="number" min={0} max={100} value={edit.passingScore} onChange={(e) => setEdit({ ...edit, passingScore: e.target.value })} disabled={edit.locked} /><Input label="Fecha límite" type="datetime-local" value={edit.dueAt} onChange={(e) => setEdit({ ...edit, dueAt: e.target.value })} disabled={edit.locked} /></div>
        {edit.questions.map((q: any, i: number) => <Card key={i} className="" title={`Pregunta ${i + 1}`} action={!edit.locked && <Btn className="sm" variant="ghost" onClick={() => setEdit({ ...edit, questions: edit.questions.filter((_: any, j: number) => j !== i) })}>Quitar</Btn>}>
          <div className="grid cols-2"><Select label="Tipo" value={q.type} disabled={edit.locked} onChange={(e) => setQ(i, blankQ(e.target.value))}><option value="multiple_choice">Opción múltiple</option><option value="true_false">Verdadero / Falso</option><option value="open">Abierta</option></Select><Input label="Puntos" type="number" min={0.5} step={0.5} value={q.points} onChange={(e) => setQ(i, { points: e.target.value })} disabled={edit.locked} /></div>
          <TextArea label="Enunciado" value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} disabled={edit.locked} />
          {q.type === 'multiple_choice' && <>{q.options.map((o: string, j: number) => <div key={j} className="row gap" style={{ marginBottom: 6 }}><input type="radio" name={`c${i}`} aria-label={`Opción ${j + 1} es la correcta`} checked={q.correct === j} onChange={() => setQ(i, { correct: j })} disabled={edit.locked} style={{ width: 20 }} /><input aria-label={`Opción ${j + 1}`} value={o} placeholder={`Opción ${j + 1}`} onChange={(e) => setQ(i, { options: q.options.map((x: string, k: number) => (k === j ? e.target.value : x)) })} disabled={edit.locked} />{q.options.length > 2 && !edit.locked && <button type="button" className="icon-btn" aria-label="Quitar opción" onClick={() => setQ(i, { options: q.options.filter((_: any, k: number) => k !== j), correct: q.correct >= j && q.correct > 0 ? q.correct - 1 : q.correct })}><Icon name="x" size={16} /></button>}</div>)}{q.options.length < 6 && !edit.locked && <Btn type="button" variant="soft" className="sm" onClick={() => setQ(i, { options: [...q.options, ''] })}>+ Opción</Btn>}</>}
          {q.type === 'true_false' && <Select label="Respuesta correcta" value={String(q.correct)} onChange={(e) => setQ(i, { correct: e.target.value === 'true' })} disabled={edit.locked}><option value="true">Verdadero</option><option value="false">Falso</option></Select>}
          {q.type === 'open' && <TextArea label="Criterios de la respuesta esperada" value={q.reference} onChange={(e) => setQ(i, { reference: e.target.value })} disabled={edit.locked} />}
          <TextArea label="Explicación / retroalimentación (opcional)" value={q.explanation} onChange={(e) => setQ(i, { explanation: e.target.value })} disabled={edit.locked} />
        </Card>)}
        {!edit.locked && <Btn variant="soft" onClick={() => setEdit({ ...edit, questions: [...edit.questions, blankQ()] })}>+ Agregar pregunta</Btn>}
        <div className="row end gap" style={{ marginTop: 14 }}><Btn variant="ghost" onClick={() => setEdit(null)}>Cerrar</Btn>{!edit.locked && <Btn onClick={save}>Guardar</Btn>}</div></Modal>}
      {results && <Modal title={`Resultados: ${results.a.title}`} wide onClose={() => setResults(null)}>{results.rows.length ? <div className="tbl-wrap"><table><thead><tr><th>Estudiante</th><th>Nota</th><th>Estado</th><th>Entrega</th></tr></thead><tbody>{results.rows.map((r: any) => <tr key={r.attemptId}><td>{r.student}</td><td>{r.score != null ? Math.round(r.score) : '—'}</td><td>{r.status === 'pending_review' ? <Badge tone="warn">Por revisar</Badge> : 'Calificada'}{r.late && <Badge tone="bad">Tarde</Badge>}</td><td>{fmtDateTime(r.submittedAt)}</td></tr>)}</tbody></table></div> : <Empty title="Aún no hay entregas" />}</Modal>}
    </div>
  );
}

function StudentsTab({ courseId }: { courseId: string }) {
  const s = useFetch<any[]>(`/courses/${courseId}/students`);
  return <Async state={s}>{(l: any[]) => <Card action={<a className="btn ghost sm" href={`/api/courses/${courseId}/export`}>Exportar CSV</a>}>{l.length ? <div className="tbl-wrap"><table><thead><tr><th>Estudiante</th><th>Inscrito</th><th>Avance</th><th>Promedio</th></tr></thead><tbody>{l.map((x) => <tr key={x.id}><td><strong>{x.fullName}</strong><div className="muted small-t">{x.email}</div></td><td>{fmtDate(x.enrolledAt)}</td>{x.sharesProgress ? <><td style={{ minWidth: 130 }}><Progress value={x.percentage} /> {x.percentage}%</td><td>{x.avgScore ?? '—'}</td></> : <td colSpan={2} className="muted small-t">El estudiante no comparte su progreso</td>}</tr>)}</tbody></table></div> : <Empty icon="user" title="Aún no hay estudiantes inscritos" />}</Card>}</Async>;
}
function StatsTab({ courseId }: { courseId: string }) {
  const s = useFetch(`/courses/${courseId}/analytics`);
  return <Async state={s}>{(d) => <div className="stack"><div className="grid cols-3"><Stat label="Estudiantes" value={d.students} /><Stat label="Progreso promedio" value={`${d.avgProgress}%`} sub="solo estudiantes que comparten su avance" /><Stat label="Evaluaciones calificadas" value={d.distribution.reduce((n: number, x: any) => n + x.n, 0)} /></div>
    <div className="grid cols-2"><Card title="Distribución de calificaciones">{d.distribution.some((x: any) => x.n) ? <BarChart data={d.distribution.map((x: any) => ({ label: x.bucket, value: x.n }))} /> : <Empty icon="chart" title="Sin calificaciones aún" />}</Card>
      <Card title="Preguntas con mayor dificultad">{d.hardest.length ? d.hardest.map((h: any, i: number) => <div key={i} className="list-item"><div className="grow">{h.question}<div className="muted small-t">{h.assessment} · {h.answers} respuestas</div></div><Badge tone={h.accuracy < 50 ? 'bad' : 'warn'}>{h.accuracy}%</Badge></div>) : <Empty icon="search" title="Datos insuficientes" text="Se necesitan al menos 3 respuestas por pregunta." />}</Card></div></div>}</Async>;
}
function AnnouncementsTab({ courseId }: { courseId: string }) {
  const ui = useUi();
  const s = useFetch<any[]>(`/courses/${courseId}/announcements`);
  const [f, setF] = useState({ title: '', body: '' });
  return <div className="stack"><Card title="Nuevo anuncio"><form onSubmit={async (e) => { e.preventDefault(); try { await api.post(`/courses/${courseId}/announcements`, f); ui.toast('Anuncio enviado a los estudiantes'); setF({ title: '', body: '' }); s.reload(); } catch (x) { ui.toast(errMsg(x), 'err'); } }}><Input label="Asunto" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /><TextArea label="Mensaje" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /><Btn type="submit">Publicar y notificar</Btn></form></Card>
    <Async state={s}>{(l: any[]) => l.length ? l.map((a) => <Card key={a.id} title={a.title}><p>{a.body}</p><span className="muted small-t">{fmtDateTime(a.createdAt)}</span></Card>) : null}</Async></div>;
}
void Check;
