import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, BarChart, Btn, Card, Check, Empty, Input, Modal, Select, Stat, TextArea, errMsg, useUi } from '../ui';
import { fmtDateTime, useFetch } from '../hooks';

const TABS = ['users', 'catalogs', 'ai', 'audit', 'reports', 'settings'];
export default function AdminPage() {
  const { tab = 'users' } = useParams();
  if (!TABS.includes(tab)) return <Navigate to="/admin/users" replace />;
  return { users: <Users />, catalogs: <Catalogs />, ai: <AiPanel />, audit: <Audit />, reports: <Reports />, settings: <PlatformSettings /> }[tab as 'users'];
}
const ROLE: Record<string, string> = { admin: 'Administrador', teacher: 'Docente', student: 'Estudiante' };
const STATUS: Record<string, [string, 'ok' | 'warn' | 'bad' | 'neutral']> = { active: ['Activo', 'ok'], pending: ['Pendiente', 'warn'], suspended: ['Suspendido', 'bad'], deactivated: ['Desactivado', 'neutral'] };

function Users() {
  const ui = useUi();
  const { user: me } = useAuth();
  const [f, setF] = useState({ search: '', role: '', status: '', page: 1 });
  const qs = `/admin/users?page=${f.page}&search=${encodeURIComponent(f.search)}&role=${f.role}&status=${f.status}`;
  const s = useFetch(qs);
  const levels = useFetch<any[]>('/catalog/levels');
  const [form, setForm] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [err, setErr] = useState('');
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); ui.toast(ok); s.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  return (
    <div className="stack">
      <div className="row between wrap gap"><h1>Usuarios</h1><Btn onClick={() => { setErr(''); setForm({ fullName: '', email: '', role: 'teacher', levelCode: '' }); }}>+ Registrar usuario</Btn></div>
      <Card>
        <div className="grid cols-4"><Input label="Buscar" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })} placeholder="Nombre o correo" />
          <Select label="Rol" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, page: 1 })}><option value="">Todos</option>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select label="Estado" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">Todos</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</Select></div>
        <Async state={s} skeleton={<p>Cargando…</p>}>{(d) => d.items.length ? <>
          <div className="tbl-wrap"><table><thead><tr><th>Usuario</th><th>Rol</th><th>Nivel</th><th>Estado</th><th /></tr></thead><tbody>{d.items.map((u: any) => <tr key={u.id}><td><strong>{u.fullName}</strong><div className="muted small-t">{u.email}</div></td><td>{ROLE[u.role]}</td><td>{u.level ?? '—'}</td><td><Badge tone={STATUS[u.status][1]}>{STATUS[u.status][0]}</Badge></td>
            <td className="row gap wrap"><Btn className="sm" variant="ghost" onClick={() => setEdit({ id: u.id, fullName: u.fullName, role: u.role, levelCode: u.levelCode ?? '' })}>Editar</Btn>
              {u.id !== me!.id && (u.status === 'suspended' ? <Btn className="sm" variant="soft" onClick={() => act(() => api.post(`/admin/users/${u.id}/reactivate`), 'Usuario reactivado')}>Reactivar</Btn> : <Btn className="sm" variant="ghost" onClick={async () => { if (await ui.confirm({ title: `Suspender a ${u.fullName}`, text: 'Se cerrarán sus sesiones y no podrá ingresar.', danger: true, confirmLabel: 'Suspender' })) act(() => api.post(`/admin/users/${u.id}/suspend`), 'Usuario suspendido'); }}>Suspender</Btn>)}</td></tr>)}</tbody></table></div>
          <div className="row between" style={{ marginTop: 12 }}><span className="muted small-t">{d.total} usuarios</span><div className="row gap"><Btn className="sm" variant="ghost" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>← Anterior</Btn><Btn className="sm" variant="ghost" disabled={f.page * d.pageSize >= d.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Siguiente →</Btn></div></div></> : <Empty icon="users" title="Sin resultados" />}</Async>
      </Card>
      {form && <Modal title="Registrar usuario" onClose={() => setForm(null)}>
        <p className="muted small-t">La persona recibirá un enlace para definir su contraseña. El administrador nunca ve contraseñas.</p>
        <form onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await api.post('/admin/users', { ...form, levelCode: form.levelCode || undefined }); ui.toast('Invitación enviada'); setForm(null); s.reload(); } catch (x) { setErr(errMsg(x)); } }}>
          <Input label="Nombre completo" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required /><Input label="Correo" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          <Select label="Rol" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select label="Nivel educativo" value={form.levelCode} onChange={(e) => setForm({ ...form, levelCode: e.target.value })}><option value="">{form.role === 'student' ? 'Selecciona…' : 'No aplica'}</option>{levels.data?.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</Select>
          {err && <div className="err">{err}</div>}<div className="row end gap"><Btn type="button" variant="ghost" onClick={() => setForm(null)}>Cancelar</Btn><Btn type="submit">Registrar</Btn></div></form></Modal>}
      {edit && <Modal title="Editar usuario" onClose={() => setEdit(null)}>
        <form onSubmit={async (e) => { e.preventDefault(); try { await api.patch(`/admin/users/${edit.id}`, { fullName: edit.fullName, role: edit.role, levelCode: edit.levelCode || undefined }); ui.toast('Usuario actualizado'); setEdit(null); s.reload(); } catch (x) { ui.toast(errMsg(x), 'err'); } }}>
          <Input label="Nombre" value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} />
          <Select label="Rol" value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select label="Nivel educativo autorizado" value={edit.levelCode} onChange={(e) => setEdit({ ...edit, levelCode: e.target.value })}><option value="">Sin nivel</option>{levels.data?.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</Select>
          <p className="muted small-t">Cambiar el nivel conserva el historial académico. Cambiar el rol cierra las sesiones del usuario.</p>
          <div className="row end gap"><Btn type="button" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Btn><Btn type="submit">Guardar</Btn></div></form></Modal>}
    </div>
  );
}

function Catalogs() {
  const ui = useUi();
  const lv = useFetch<any[]>('/admin/levels');
  const sb = useFetch<any[]>('/admin/subjects');
  const [f, setF] = useState({ name: '', knowledgeArea: '', levelId: '' });
  const toggle = (path: string, id: string, status: string, r: () => void) => api.patch(`${path}/${id}`, { status: status === 'active' ? 'inactive' : 'active' }).then(r).catch((e) => ui.toast(errMsg(e), 'err'));
  return (
    <div className="stack"><h1>Catálogos</h1>
      <Card title="Niveles educativos"><Async state={lv}>{(l: any[]) => l.map((x) => <div key={x.id} className="list-item"><div className="grow"><strong>{x.name}</strong><div className="muted small-t">{x.description}</div></div><Badge tone={x.status === 'active' ? 'ok' : 'neutral'}>{x.status === 'active' ? 'Activo' : 'Inactivo'}</Badge><Btn className="sm" variant="ghost" onClick={() => toggle('/admin/levels', x.id, x.status, lv.reload)}>{x.status === 'active' ? 'Desactivar' : 'Activar'}</Btn></div>)}</Async></Card>
      <Card title="Materias y áreas de conocimiento">
        <form className="grid cols-4" onSubmit={async (e) => { e.preventDefault(); try { await api.post('/admin/subjects', f); ui.toast('Materia creada'); setF({ ...f, name: '' }); sb.reload(); } catch (x) { ui.toast(errMsg(x), 'err'); } }}>
          <Input label="Materia" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /><Input label="Área de conocimiento" value={f.knowledgeArea} onChange={(e) => setF({ ...f, knowledgeArea: e.target.value })} />
          <Select label="Nivel" value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value })} required><option value="">Selecciona…</option>{lv.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select><div style={{ alignSelf: 'end', marginBottom: 12 }}><Btn type="submit">Agregar</Btn></div></form>
        <Async state={sb}>{(l: any[]) => <div className="tbl-wrap"><table><thead><tr><th>Materia</th><th>Área</th><th>Nivel</th><th /></tr></thead><tbody>{l.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.knowledgeArea}</td><td>{x.levelName}</td><td><Btn className="sm" variant="ghost" onClick={() => toggle('/admin/subjects', x.id, x.status, sb.reload)}>{x.status === 'active' ? 'Desactivar' : 'Activar'}</Btn></td></tr>)}</tbody></table></div>}</Async></Card>
    </div>
  );
}

function AiPanel() {
  const s = useFetch('/admin/ai-stats');
  return <Async state={s}>{(d) => <div className="stack"><h1>Supervisión del tutor de IA</h1>
    <div className={`banner ${d.status.available ? 'info' : 'warn'}`}>{d.status.available ? <>Operativo: <b>{d.status.provider}</b> · modelo <b>{d.status.model}</b></> : <>{d.status.message}</>}</div>
    <div className="grid cols-4"><Stat label="Preguntas (30 d)" value={d.totals.questions} /><Stat label="Respuestas generadas" value={d.totals.answers} /><Stat label="Usuarios activos con IA" value={d.totals.users} /><Stat label="Tokens entrada / salida" value={`${d.totals.inputTokens} / ${d.totals.outputTokens}`} /></div>
    <Card title="Preguntas por día (14 días)"><BarChart data={d.daily.map((x: any) => ({ label: x.day.slice(8), value: x.n }))} /></Card>
    <p className="muted small-t">Solo se muestran métricas agregadas; el contenido de las conversaciones es privado del estudiante.</p></div>}</Async>;
}

function Audit() {
  const [p, setP] = useState(1);
  const [a, setA] = useState('');
  const s = useFetch(`/admin/audit?page=${p}&action=${encodeURIComponent(a)}`);
  return <div className="stack"><h1>Auditoría y seguridad</h1>
    <Card><Select label="Filtrar" value={a} onChange={(e) => { setA(e.target.value); setP(1); }}><option value="">Todos los eventos</option><option value="auth.">Autenticación</option><option value="auth.login_failed">Accesos fallidos</option><option value="admin.">Acciones administrativas</option><option value="account.">Cuentas</option><option value="privacy.">Privacidad</option></Select>
      <Async state={s}>{(d) => d.items.length ? <><div className="tbl-wrap"><table><thead><tr><th>Fecha</th><th>Evento</th><th>Actor</th><th>Entidad</th><th>Detalle</th></tr></thead><tbody>{d.items.map((r: any) => <tr key={r.id}><td>{fmtDateTime(r.created_at)}</td><td><code>{r.action}</code></td><td>{r.actor ?? '—'}</td><td className="small-t">{r.entity_type}</td><td className="small-t muted">{Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : ''}</td></tr>)}</tbody></table></div>
        <div className="row gap" style={{ marginTop: 10 }}><Btn className="sm" variant="ghost" disabled={p <= 1} onClick={() => setP(p - 1)}>← Anterior</Btn><Btn className="sm" variant="ghost" disabled={d.items.length < 50} onClick={() => setP(p + 1)}>Siguiente →</Btn></div></> : <Empty title="Sin eventos" />}</Async></Card>
    <p className="muted small-t">Los registros no contienen contraseñas, tokens ni datos personales innecesarios.</p></div>;
}

function Reports() {
  const ui = useUi();
  const [m, setM] = useState({ title: '', message: '', role: '' });
  return <div className="stack"><h1>Reportes y notificaciones</h1>
    <Card title="Exportar información (CSV)"><p className="muted">Cada exportación queda registrada en la auditoría. Los reportes no incluyen contraseñas ni conversaciones.</p>
      <div className="row gap wrap"><a className="btn soft" href="/api/admin/reports/users">Usuarios</a><a className="btn soft" href="/api/admin/reports/enrollments">Inscripciones</a><a className="btn soft" href="/api/admin/reports/ai_usage">Uso del tutor (agregado)</a></div></Card>
    <Card title="Enviar notificación del sistema"><form onSubmit={async (e) => { e.preventDefault(); try { const r = await api.post('/admin/notifications', { ...m, role: m.role || undefined }); ui.toast(`Enviada a ${r.sent} usuarios`); setM({ title: '', message: '', role: '' }); } catch (x) { ui.toast(errMsg(x), 'err'); } }}>
      <Input label="Título" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} required /><TextArea label="Mensaje" value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} required />
      <Select label="Destinatarios" value={m.role} onChange={(e) => setM({ ...m, role: e.target.value })}><option value="">Todos</option><option value="student">Estudiantes</option><option value="teacher">Docentes</option></Select><Btn type="submit">Enviar</Btn></form></Card></div>;
}

function PlatformSettings() {
  const ui = useUi();
  const s = useFetch('/admin/settings');
  const put = async (k: string, v: any) => { try { await api.put(`/admin/settings/${k}`, { value: v }); ui.toast('Configuración guardada'); s.reload(); } catch (e) { ui.toast(errMsg(e), 'err'); } };
  return <Async state={s}>{(d) => { const c = d.settings; return (
    <div className="stack"><h1>Configuración de la plataforma</h1>
      <Card title="Tutor de IA">
        <div className={`banner ${d.ai.available ? 'info' : 'warn'}`}>{d.ai.available ? `Proveedor: ${d.ai.provider} · ${d.ai.model}` : d.ai.message}</div>
        <p className="muted small-t">La clave del proveedor se define solo en las variables de entorno del servidor (nunca desde el navegador).</p>
        <Check checked={c.ai_enabled} onChange={(e) => put('ai_enabled', e.target.checked)} label="Tutor de IA habilitado" />
        <Input label="Límite de mensajes por estudiante por hora" type="number" min={1} defaultValue={c.ai_hourly_limit} onBlur={(e) => Number(e.target.value) !== c.ai_hourly_limit && put('ai_hourly_limit', Number(e.target.value))} />
      </Card>
      <Card title="Aprendizaje y evaluación">
        <Input label="Puntaje mínimo para dominar un tema (%)" type="number" min={1} max={100} defaultValue={c.completion_criteria.minScorePct} onBlur={(e) => put('completion_criteria', { ...c.completion_criteria, minScorePct: Number(e.target.value) })} />
        <Check checked={c.completion_criteria.allowManualCompletion} onChange={(e) => put('completion_criteria', { ...c.completion_criteria, allowManualCompletion: e.target.checked })} label="Permitir “marcar como estudiado” (no otorga dominio)" />
      </Card>
      <Card title="Cuentas y archivos">
        <Check checked={c.registration_open} onChange={(e) => put('registration_open', e.target.checked)} label="Registro público de estudiantes abierto" />
        <Input label="Tamaño máximo de documentos (MB)" type="number" min={1} max={25} defaultValue={c.max_upload_mb} onBlur={(e) => Number(e.target.value) !== c.max_upload_mb && put('max_upload_mb', Number(e.target.value))} />
      </Card>
      <Link to="/admin/audit" className="muted">Los cambios de configuración quedan en la auditoría.</Link></div>); }}</Async>;
}
