import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Btn, Card, Empty, Input, Progress, Select, errMsg, useUi } from '../ui';
import { fmtDate, fmtDateTime, useFetch } from '../hooks';

export function Notifications() {
  const s = useFetch('/notifications');
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div className="row between"><h1>Notificaciones</h1><Btn variant="ghost" className="sm" disabled={!s.data?.unread} onClick={async () => { await api.post('/notifications/read-all'); s.reload(); }}>Marcar todo como leído</Btn></div>
      <Async state={s}>{(d) => d.items.length ? <Card>{d.items.map((n: any) => {
        const inner = <><div className="grow"><strong>{n.title}</strong>{!n.read && <> <Badge tone="info">Nueva</Badge></>}<div className="muted">{n.message}</div></div><span className="muted small-t">{fmtDateTime(n.createdAt)}</span></>;
        const mark = () => { if (!n.read) api.post(`/notifications/${n.id}/read`).then(s.reload); };
        return n.link ? <Link key={n.id} to={n.link} onClick={mark} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}>{inner}</Link> : <div key={n.id} className="list-item" onClick={mark}>{inner}</div>;
      })}</Card> : <Card><Empty icon="bell" title="No tienes notificaciones" text="Aquí verás anuncios de tus docentes, evaluaciones y recordatorios." /></Card>}</Async>
    </div>
  );
}

export function Goals() {
  const ui = useUi();
  const s = useFetch<any[]>('/goals');
  const syl = useFetch<any[]>('/syllabi');
  const dates = useFetch('/dashboard');
  const [f, setF] = useState({ title: '', kind: 'weekly_topics', targetValue: '3', targetDate: '', syllabusId: '' });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.post('/goals', { title: f.title, kind: f.kind, targetValue: f.kind === 'weekly_topics' ? Number(f.targetValue) : null, targetDate: f.targetDate || null, syllabusId: f.syllabusId || null }); ui.toast('Meta creada'); setF({ ...f, title: '' }); s.reload(); dates.reload(); }
    catch (x) { ui.toast(errMsg(x), 'err'); }
  };
  const set = (id: string, status: string) => api.patch(`/goals/${id}`, { status }).then(() => { s.reload(); dates.reload(); }).catch((e) => ui.toast(errMsg(e), 'err'));
  return (
    <div className="stack">
      <h1>Metas y calendario</h1>
      <div className="grid cols-2">
        <Card title="Nueva meta"><form onSubmit={add}>
          <Input label="¿Qué quieres lograr?" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required placeholder="Ej. Terminar la unidad 2" />
          <Select label="Tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="weekly_topics">Temas completados por semana</option><option value="custom">Meta libre / fecha de examen</option></Select>
          {f.kind === 'weekly_topics' && <Input label="Temas por semana" type="number" min={1} max={50} value={f.targetValue} onChange={(e) => setF({ ...f, targetValue: e.target.value })} />}
          <Input label="Fecha objetivo (opcional)" type="date" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} />
          <Select label="Temario relacionado (opcional)" value={f.syllabusId} onChange={(e) => setF({ ...f, syllabusId: e.target.value })}><option value="">Todos</option>{syl.data?.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Select>
          <Btn type="submit">Crear meta</Btn></form></Card>
        <Card title="Próximas fechas"><Async state={dates} skeleton={<p>Cargando…</p>}>{(d) => d.dates.length ? d.dates.map((x: any, i: number) => <div className="list-item" key={i}><span className="grow">{x.title}</span><Badge>{fmtDate(x.date, { day: 'numeric', month: 'short' })}</Badge></div>) : <Empty icon="calendar" title="Sin fechas próximas" text="Las evaluaciones de tus cursos, fechas objetivo de temarios y metas aparecen aquí." />}</Async></Card>
      </div>
      <Card title="Mis metas"><Async state={s} skeleton={<p>Cargando…</p>}>{(l: any[]) => l.length ? l.map((g) => <div key={g.id} className="list-item"><div className="grow"><strong>{g.title}</strong> {g.status === 'achieved' && <Badge tone="ok">Lograda</Badge>}<div className="muted small-t">{g.syllabus ?? 'General'}{g.targetDate ? ` · para ${fmtDate(g.targetDate)}` : ''}</div>
        {g.progress && <><Progress value={Math.min(100, (g.progress.done / g.progress.target) * 100)} /><span className="small-t">{g.progress.done} de {g.progress.target} temas esta semana (calculado de tu progreso real)</span></>}</div>
        {g.status === 'active' ? <Btn className="sm" variant="soft" onClick={() => set(g.id, 'achieved')}>Marcar lograda</Btn> : <Btn className="sm" variant="ghost" onClick={() => set(g.id, 'active')}>Reabrir</Btn>}<Btn className="sm" variant="ghost" onClick={() => set(g.id, 'cancelled')}>Quitar</Btn></div>) : <Empty icon="target" title="Aún no tienes metas" />}</Async></Card>
    </div>
  );
}
