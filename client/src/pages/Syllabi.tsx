import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../icons';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, Empty, Input, Progress, Select, Tabs, TextArea, errMsg, useUi } from '../ui';
import { fmtDate, useFetch } from '../hooks';

// ===== Editor de árbol de temas (agregar, editar, reordenar, anidar, eliminar) =====
export interface TNode { key: string; id?: string; title: string; description: string; objectives: string[]; children: TNode[] }
let seq = 0;
const nk = () => `n${++seq}`;
export const newNode = (title = ''): TNode => ({ key: nk(), title, description: '', objectives: [], children: [] });
export function toTree(flat: any[]): TNode[] {
  const map = new Map<string, TNode>();
  flat.forEach((t) => map.set(t.id, { key: nk(), id: t.id, title: t.title, description: t.description ?? '', objectives: t.objectives ?? [], children: [] }));
  const roots: TNode[] = [];
  flat.forEach((t) => { const n = map.get(t.id)!; const p = t.parentId ? map.get(t.parentId) : null; (p ? p.children : roots).push(n); });
  return roots;
}
const payload = (n: TNode): any => ({ id: n.id, title: n.title.trim(), description: n.description, objectives: n.objectives, children: n.children.map(payload) });
export const treePayload = (t: TNode[]) => t.map(payload);
const countAll = (t: TNode[]): number => t.reduce((n, x) => n + 1 + countAll(x.children), 0);

function NodeEditor({ nodes, setNodes, depth }: { nodes: TNode[]; setNodes: (n: TNode[]) => void; depth: number }) {
  const upd = (i: number, p: Partial<TNode>) => setNodes(nodes.map((n, j) => (j === i ? { ...n, ...p } : n)));
  const move = (i: number, d: number) => { const a = [...nodes]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setNodes(a); };
  return (
    <ul style={{ listStyle: 'none', margin: 0, paddingLeft: depth ? 22 : 0 }}>
      {nodes.map((n, i) => (
        <li key={n.key} style={{ margin: '8px 0' }}>
          <div className="row gap">
            <input aria-label={`Título del ${depth ? 'subtema' : 'tema o unidad'} ${i + 1}`} value={n.title} maxLength={200} placeholder={depth ? 'Subtema' : 'Unidad o tema'} onChange={(e) => upd(i, { title: e.target.value })} style={{ fontWeight: depth ? 400 : 700 }} />
            <button type="button" className="icon-btn" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="icon-btn" aria-label="Bajar" disabled={i === nodes.length - 1} onClick={() => move(i, 1)}>↓</button>
            {depth < 2 && <button type="button" className="icon-btn" aria-label="Agregar subtema" onClick={() => upd(i, { children: [...n.children, newNode()] })}>＋</button>}
            <button type="button" className="icon-btn" aria-label={`Eliminar ${n.title || 'tema'}`} onClick={() => setNodes(nodes.filter((_, j) => j !== i))}><Icon name="trash" size={16} /></button>
          </div>
          {n.objectives.length > 0 && <div className="small-t muted" style={{ marginLeft: 6 }}>{n.objectives.join(' · ')}</div>}
          {n.children.length > 0 && <NodeEditor nodes={n.children} setNodes={(c) => upd(i, { children: c })} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}
export function TopicTreeEditor({ tree, setTree }: { tree: TNode[]; setTree: (t: TNode[]) => void }) {
  return (
    <div>
      <NodeEditor nodes={tree} setNodes={setTree} depth={0} />
      <Btn type="button" variant="soft" className="sm" onClick={() => setTree([...tree, newNode()])}>+ Agregar tema o unidad</Btn>
      <span className="muted small-t" style={{ marginLeft: 10 }}>{countAll(tree)} elemento(s). El tutor enseña los temas finales (hojas) en este orden.</span>
    </div>
  );
}

// ===== Lista =====
export function SyllabiList() {
  const ui = useUi();
  const s = useFetch<any[]>('/syllabi');
  const docs = useFetch<any[]>('/documents');
  return (
    <div className="stack">
      <div className="row between wrap gap"><h1>Mis temarios</h1><Link className="btn" to="/syllabi/new">+ Nuevo temario</Link></div>
      <Async state={s}>{(list: any[]) => list.length ? (
        <div className="grid cols-3">{list.map((x) => (
          <Card key={x.id}>
            <div className="row between"><h3>{x.title}</h3><Badge tone={x.status === 'draft' ? 'warn' : x.status === 'completed' ? 'ok' : 'info'}>{{ draft: 'Borrador', active: 'Activo', completed: 'Completado' }[x.status as 'draft'] ?? x.status}</Badge></div>
            <p className="muted small-t">{x.total} temas · {x.targetDate ? `meta ${fmtDate(x.targetDate)}` : 'sin fecha objetivo'}</p>
            <Progress value={x.percentage} label={`Avance de ${x.title}`} /><div className="small-t muted">{x.percentage}% completado</div>
            <div className="row gap wrap" style={{ marginTop: 12 }}>
              {x.status === 'draft' ? <Link className="btn sm" to={`/syllabi/${x.id}`}>Revisar y confirmar</Link> : <><Link className="btn sm" to={`/tutor/${x.id}`}>Estudiar</Link><Link className="btn ghost sm" to={`/syllabi/${x.id}`}>Editar</Link></>}
              <Btn variant="ghost" className="sm" onClick={async () => { if (await ui.confirm({ title: `Eliminar “${x.title}”`, text: 'Se quitará el temario y su ruta. Esta acción no se puede deshacer.', confirmLabel: 'Eliminar', danger: true })) { try { await api.del(`/syllabi/${x.id}`); ui.toast('Temario eliminado'); s.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } } }}>Eliminar</Btn>
            </div>
          </Card>))}</div>
      ) : <Card><Empty icon="book" title="Todavía no tienes temarios" text="Sube un archivo o créalo manualmente."><Link className="btn" to="/syllabi/new">Crear temario</Link></Empty></Card>}</Async>
      {docs.data && docs.data.length > 0 && <Card title="Mis documentos subidos" action={<span className="muted small-t">Almacenados de forma privada; solo tú puedes verlos.</span>}>
        {docs.data.map((d) => <div key={d.id} className="list-item"><div className="grow"><strong>{d.fileName}</strong><div className="muted small-t">{d.fileType.toUpperCase()} · {(d.size / 1024).toFixed(0)} KB · {fmtDate(d.createdAt)}</div>{d.error && <div className="err small-t">{d.error}</div>}</div>
          <Badge tone={d.processing === 'done' ? 'ok' : d.processing === 'failed' ? 'bad' : 'neutral'}>{{ done: 'Procesado', failed: 'Con error', processing: 'Procesando', pending: 'Pendiente' }[d.processing as 'done']}</Badge>
          <a className="btn ghost sm" href={`/api/documents/${d.id}/file`}>Descargar</a>
          <Btn variant="ghost" className="sm" onClick={async () => { if (await ui.confirm({ title: 'Eliminar documento', text: 'Se borrará el archivo y su texto extraído.', danger: true, confirmLabel: 'Eliminar' })) { await api.del(`/documents/${d.id}`).catch((e) => ui.toast(errMsg(e), 'err')); docs.reload(); } }}>Eliminar</Btn></div>)}
      </Card>}
    </div>
  );
}

// ===== Crear (archivo o manual) =====
export function SyllabusNew() {
  const nav = useNavigate();
  const ui = useUi();
  const { user } = useAuth();
  const [tab, setTab] = useState('file');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const levels = useFetch<any[]>('/catalog/levels');
  const [f, setF] = useState({ title: '', description: '', studyGoal: '', targetDate: '', levelCode: user?.level?.code ?? '' });
  const [tree, setTree] = useState<TNode[]>([newNode('')]);
  const [fe, setFe] = useState<Record<string, string>>({});

  const upload = async (file: File) => {
    setBusy(true); setMsg('');
    const fd = new FormData(); fd.append('file', file);
    try {
      const r = await api.upload('/syllabi/upload', fd);
      ui.toast(r.warning ?? `Se detectaron ${r.detectedTopics} temas (${r.method === 'ai' ? 'con IA' : 'detección automática por formato'}). Revísalos antes de confirmar.`);
      nav(`/syllabi/${r.id}`);
    } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setFe({}); setMsg('');
    try {
      const r = await api.post('/syllabi', { ...f, targetDate: f.targetDate || null, topics: treePayload(tree.filter((n) => n.title.trim() || n.children.length)) });
      ui.toast('Temario guardado'); nav(`/tutor/${r.id}`);
    } catch (x: any) { setMsg(errMsg(x)); setFe(x.fields ?? {}); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <h1>Nuevo temario</h1>
      <Tabs tabs={[{ key: 'file', label: 'Subir archivo' }, { key: 'manual', label: 'Escribirlo yo' }]} value={tab} onChange={setTab} />
      {tab === 'file' ? (
        <Card>
          <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const x = e.dataTransfer.files[0]; if (x) upload(x); }}
            style={{ border: `2px dashed ${drag ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 'var(--radius)', padding: 36, textAlign: 'center' }}>
            <div style={{ color: 'var(--muted)' }} aria-hidden><Icon name="file" size={46} /></div><p><strong>Arrastra tu temario aquí</strong> o</p>
            <input ref={fileRef} type="file" hidden accept=".pdf,.docx,.txt,.md" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); e.target.value = ''; }} />
            <Btn busy={busy} onClick={() => fileRef.current?.click()}>Elegir archivo</Btn>
            <p className="muted small-t">PDF, DOCX, TXT o MD. Se valida el tipo y el tamaño, se guarda de forma privada y se extrae el texto. No se admiten escaneos sin texto (no hay OCR).</p>
          </div>
          {busy && <p role="status">Procesando el documento… esto puede tardar unos segundos.</p>}
          {msg && <div className="banner warn" role="alert" style={{ marginTop: 12 }}>{msg}</div>}
        </Card>
      ) : (
        <form onSubmit={submit} noValidate><Card>
          <Input label="Nombre de la materia" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} error={fe.title} required />
          <TextArea label="Descripción (opcional)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <div className="grid cols-2">
            <Select label="Nivel educativo" value={f.levelCode} onChange={(e) => setF({ ...f, levelCode: e.target.value })}>{levels.data?.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</Select>
            <Input label="Fecha objetivo (opcional)" type="date" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} />
          </div>
          <Input label="Objetivo del estudio" value={f.studyGoal} onChange={(e) => setF({ ...f, studyGoal: e.target.value })} placeholder="Ej. aprobar el examen final" />
          <h3 style={{ margin: '12px 0 6px' }}>Unidades, temas y subtemas</h3>
          <TopicTreeEditor tree={tree} setTree={setTree} />
          {msg && <div className="banner warn" role="alert" style={{ margin: '12px 0' }}>{msg}</div>}
          <div className="row end" style={{ marginTop: 16 }}><Btn type="submit" busy={busy}>Guardar y comenzar</Btn></div>
        </Card></form>
      )}
    </div>
  );
}

// ===== Vista previa, edición y confirmación =====
export function SyllabusEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const ui = useUi();
  const s = useFetch(`/syllabi/${id}`);
  const [tree, setTree] = useState<TNode[] | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (s.data) { setTree(toTree(s.data.topics)); setMeta({ title: s.data.title, description: s.data.description, studyGoal: s.data.studyGoal, targetDate: s.data.targetDate ?? '' }); } }, [s.data]);
  if (!s.data || !tree || !meta) return <Async state={s}>{() => null}</Async>;
  const d = s.data;
  const save = async (confirm = false) => {
    if (!tree.some((n) => n.title.trim())) { ui.toast('Agrega al menos un tema', 'err'); return; }
    setBusy(true);
    try {
      await api.patch(`/syllabi/${id}`, { ...meta, targetDate: meta.targetDate || null });
      const clean = (t: TNode[]): TNode[] => t.filter((n) => n.title.trim()).map((n) => ({ ...n, children: clean(n.children) }));
      await api.put(`/syllabi/${id}/topics`, { topics: treePayload(clean(tree)) });
      if (confirm) { await api.post(`/syllabi/${id}/confirm`); ui.toast('Ruta de aprendizaje creada'); nav(`/tutor/${id}`); } else { ui.toast('Cambios guardados'); s.reload(); }
    } catch (e) { ui.toast(errMsg(e), 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="row between wrap gap"><h1>{d.status === 'draft' ? 'Vista previa del temario' : 'Editar temario'}</h1>{d.document && <Badge tone="info">{d.document.fileName}</Badge>}</div>
      {d.status === 'draft' && <div className="banner info">Revisa lo que se detectó. Corrige títulos, reordena, agrega o elimina temas. <strong>Nada se enseña hasta que confirmes.</strong></div>}
      <Card>
        <Input label="Nombre de la materia" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
        <div className="grid cols-2"><Input label="Objetivo del estudio" value={meta.studyGoal} onChange={(e) => setMeta({ ...meta, studyGoal: e.target.value })} /><Input label="Fecha objetivo" type="date" value={meta.targetDate} onChange={(e) => setMeta({ ...meta, targetDate: e.target.value })} /></div>
        <h3 style={{ margin: '8px 0' }}>Estructura</h3>
        {tree.length ? null : <p className="muted">No se detectaron temas. Agrégalos manualmente.</p>}
        <TopicTreeEditor tree={tree} setTree={setTree} />
        <div className="row end gap" style={{ marginTop: 18 }}>
          <Link className="btn ghost" to="/syllabi">Cancelar</Link>
          <Btn variant="soft" busy={busy} onClick={() => save(false)}>Guardar cambios</Btn>
          {d.status === 'draft' && <Btn busy={busy} onClick={() => save(true)}>Confirmar y crear ruta</Btn>}
        </div>
      </Card>
    </div>
  );
}
