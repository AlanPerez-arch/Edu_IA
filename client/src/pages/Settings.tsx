import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth, type Settings as S } from '../auth';
import { Async, Avatar, Badge, Btn, Card, Check, Input, Select, TextArea, avatarTones, errMsg, useUi } from '../ui';
import { fmtDateTime, useFetch } from '../hooks';

const TABS = [['profile', 'Mi perfil'], ['security', 'Seguridad'], ['appearance', 'Apariencia'], ['notifications', 'Notificaciones'], ['learning', 'Aprendizaje'], ['privacy', 'Privacidad y datos'], ['account', 'Gestión de cuenta']] as const;
const TZ = ['America/Mexico_City', 'America/Bogota', 'America/Lima', 'America/Santiago', 'America/Argentina/Buenos_Aires', 'America/New_York', 'America/Los_Angeles', 'Europe/Madrid', 'UTC'];

export default function Settings() {
  const { tab = 'profile' } = useParams();
  const nav = useNavigate();
  return (
    <div className="stack">
      <h1>Configuración de cuenta</h1>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(190px, 230px) 1fr', alignItems: 'start' }}>
        <nav className="card" aria-label="Secciones de configuración" style={{ padding: 8 }}>{TABS.map(([k, l]) => <button key={k} className={`topic ${tab === k ? 'cur' : ''}`} onClick={() => nav(`/settings/${k}`)} aria-current={tab === k ? 'page' : undefined}>{l}</button>)}</nav>
        <div>{{ profile: <Profile />, security: <Security />, appearance: <Appearance />, notifications: <Notifs />, learning: <Learning />, privacy: <Privacy />, account: <Account /> }[tab as 'profile'] ?? <Profile />}</div>
      </div>
    </div>
  );
}

/** Guarda en la base de datos y devuelve el estado "sucio" para Guardar / Cancelar. */
function useSettingsForm<T>(pick: (s: S) => T) {
  const { settings, setSession, user } = useAuth();
  const ui = useUi();
  const base = pick(settings!);
  const [v, setV] = useState<T>(base);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const save = async (body: any) => { setBusy(true); try { setSession(await api.patch('/me/settings', body)); ui.toast('Preferencias guardadas'); } catch (e) { ui.toast(errMsg(e), 'err'); } finally { setBusy(false); } };
  const actions = (body: any) => <div className="row gap"><Btn busy={busy} disabled={!dirty} onClick={() => save(body)}>Guardar cambios</Btn><Btn variant="ghost" disabled={!dirty} onClick={() => setV(base)}>Cancelar cambios</Btn></div>;
  return { v, setV, actions, save, user };
}

function Profile() {
  const { user, setSession } = useAuth();
  const ui = useUi();
  const levels = useFetch<any[]>('/catalog/levels');
  const base = { fullName: user!.fullName, bio: user!.bio, institution: user!.institution, avatarUrl: user!.avatarUrl ?? '' };
  const [f, setF] = useState(base);
  const [busy, setBusy] = useState(false);
  const [fe, setFe] = useState<Record<string, string>>({});
  const dirty = JSON.stringify(f) !== JSON.stringify(base);
  const { settings } = useAuth();
  const [pref, setPref] = useState({ language: settings!.language, timezone: settings!.timezone });
  const [emailForm, setEmailForm] = useState<any>(null);
  const save = async () => {
    setBusy(true); setFe({});
    try { await api.patch('/me/profile', { fullName: f.fullName, bio: f.bio, institution: f.institution, avatarUrl: f.avatarUrl || null }); setSession(await api.patch('/me/settings', pref)); ui.toast('Perfil actualizado'); }
    catch (e: any) { ui.toast(errMsg(e), 'err'); setFe(e.fields ?? {}); } finally { setBusy(false); }
  };
  return (
    <Card title="Mi perfil">
      <div className="row gap-l wrap" style={{ marginBottom: 16 }}><Avatar user={{ fullName: f.fullName, avatarUrl: f.avatarUrl || null }} size={72} />
        <div><div className="small-t muted" id="av">Avatar</div><div className="row gap wrap" role="group" aria-labelledby="av">{avatarTones.map((c, i) => <button key={c} type="button" className="chip" aria-label={`Color ${i + 1}`} aria-pressed={f.avatarUrl === `tone:${i + 1}`} onClick={() => setF({ ...f, avatarUrl: `tone:${i + 1}` })} style={{ width: 34, height: 34, padding: 0, background: c, borderColor: f.avatarUrl === `tone:${i + 1}` ? 'var(--ink)' : 'transparent', borderWidth: 3 }} />)}<button type="button" className="chip" onClick={() => setF({ ...f, avatarUrl: '' })}>Solo iniciales</button></div></div></div>
      <div className="grid cols-2"><Input label="Nombre y apellidos" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} error={fe.fullName} />
        <Input label="Institución educativa (opcional)" value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value })} /></div>
      <TextArea label="Descripción personal (opcional)" value={f.bio} maxLength={500} onChange={(e) => setF({ ...f, bio: e.target.value })} />
      <div className="grid cols-2"><Select label="Idioma preferido" value={pref.language} onChange={(e) => setPref({ ...pref, language: e.target.value })}><option value="es">Español</option><option value="en">English (interfaz en español por ahora)</option></Select>
        <Select label="Zona horaria" value={pref.timezone} onChange={(e) => setPref({ ...pref, timezone: e.target.value })}>{[...new Set([pref.timezone, ...TZ])].map((z) => <option key={z}>{z}</option>)}</Select></div>
      <div className="grid cols-2">
        <div className="field"><label>Correo electrónico</label><div className="row gap"><input value={user!.email} readOnly /><Btn variant="ghost" className="sm" onClick={() => setEmailForm({ newEmail: '', password: '' })}>Cambiar</Btn></div><div className="hint">{user!.emailVerified ? 'Verificado' : 'Sin verificar'} · requiere tu contraseña</div></div>
        {user!.role === 'student' ? <LevelPicker levels={levels.data ?? []} /> : <div className="field"><label>Rol</label><input readOnly value={user!.role === 'admin' ? 'Administrador' : 'Docente'} /><div className="hint">El rol solo lo puede cambiar un administrador.</div></div>}
      </div>
      <div className="row gap"><Btn busy={busy} disabled={!dirty && pref.language === settings!.language && pref.timezone === settings!.timezone} onClick={save}>Guardar cambios</Btn><Btn variant="ghost" onClick={() => { setF(base); setPref({ language: settings!.language, timezone: settings!.timezone }); }}>Cancelar cambios</Btn></div>
      {emailForm && <div className="banner info" style={{ marginTop: 16 }}><strong>Cambiar correo</strong><Input label="Nuevo correo" type="email" value={emailForm.newEmail} onChange={(e) => setEmailForm({ ...emailForm, newEmail: e.target.value })} /><Input label="Contraseña actual" type="password" value={emailForm.password} onChange={(e) => setEmailForm({ ...emailForm, password: e.target.value })} />
        <div className="row gap"><Btn onClick={async () => { try { setSession(await api.patch('/me/email', emailForm)); ui.toast('Correo actualizado. Verifícalo con el enlace que te enviamos.'); setEmailForm(null); } catch (e) { ui.toast(errMsg(e), 'err'); } }}>Confirmar</Btn><Btn variant="ghost" onClick={() => setEmailForm(null)}>Cancelar</Btn></div></div>}
    </Card>
  );
}
function LevelPicker({ levels }: { levels: any[] }) {
  const { user, setSession } = useAuth();
  const ui = useUi();
  return <Select label="Nivel educativo" value={user!.level?.code ?? ''} hint="Cambiarlo adapta tu panel y el tutor; tu historial se conserva." onChange={async (e) => {
    if (!(await ui.confirm({ title: 'Cambiar nivel educativo', text: 'Tu panel y las explicaciones del tutor se adaptarán al nuevo nivel. Tu avance y evaluaciones anteriores se conservan.', confirmLabel: 'Cambiar nivel' }))) return;
    try { setSession(await api.patch('/me/level', { levelCode: e.target.value })); ui.toast('Nivel actualizado'); } catch (x) { ui.toast(errMsg(x), 'err'); } }}>
    {levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</Select>;
}

function Security() {
  const ui = useUi();
  const sess = useFetch<any[]>('/me/sessions');
  const ev = useFetch<any[]>('/me/security-events');
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [fe, setFe] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <Card title="Cambiar contraseña"><form onSubmit={async (e) => { e.preventDefault(); setFe({});
        if (f.newPassword !== f.confirm) return setFe({ confirm: 'Las contraseñas no coinciden' });
        setBusy(true); try { await api.post('/me/password', { currentPassword: f.currentPassword, newPassword: f.newPassword }); ui.toast('Contraseña actualizada. Se cerraron tus otras sesiones.'); setF({ currentPassword: '', newPassword: '', confirm: '' }); sess.reload(); } catch (x: any) { setFe(x.fields ?? { newPassword: errMsg(x) }); } finally { setBusy(false); } }}>
        <Input label="Contraseña actual" type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} error={fe.currentPassword} />
        <Input label="Nueva contraseña" type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} error={fe.newPassword} hint="Mínimo 8 caracteres, con letras y números." />
        <Input label="Confirmar nueva contraseña" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} error={fe.confirm} /><Btn type="submit" busy={busy}>Cambiar contraseña</Btn></form></Card>
      <Card title="Sesiones activas" action={<Btn className="sm" variant="ghost" onClick={async () => { await api.post('/me/sessions/revoke-others'); ui.toast('Otras sesiones cerradas'); sess.reload(); }}>Cerrar las demás</Btn>}>
        <Async state={sess} skeleton={<p>Cargando…</p>}>{(l: any[]) => l.map((x) => <div key={x.id} className="list-item"><div className="grow"><strong>{(x.userAgent ?? 'Dispositivo desconocido').slice(0, 70)}</strong>{x.current && <> <Badge tone="ok">Esta sesión</Badge></>}<div className="muted small-t">IP {x.ip ?? '—'} · último uso {fmtDateTime(x.lastSeenAt)}</div></div>{!x.current && <Btn className="sm" variant="ghost" onClick={async () => { await api.del(`/me/sessions/${x.id}`); sess.reload(); }}>Cerrar</Btn>}</div>)}</Async></Card>
      <Card title="Eventos de seguridad recientes"><Async state={ev} skeleton={<p>Cargando…</p>}>{(l: any[]) => l.length ? l.slice(0, 10).map((x, i) => <div key={i} className="list-item"><span className="grow">{({ 'auth.login': 'Inicio de sesión', 'auth.logout': 'Cierre de sesión', 'auth.password_change': 'Cambio de contraseña', 'auth.password_reset': 'Restablecimiento de contraseña', 'auth.login_failed': 'Intento de acceso fallido', 'auth.sessions_revoked': 'Sesiones cerradas', 'auth.email_verified': 'Correo verificado', 'auth.password_reset_requested': 'Solicitud de restablecimiento' } as any)[x.action] ?? x.action}</span><span className="muted small-t">{fmtDateTime(x.at)}</span></div>) : <p className="muted">Sin eventos.</p>}</Async></Card>
      <Card title="Verificación en dos pasos"><p className="muted">La autenticación multifactor aún no está disponible en esta versión. La recuperación de cuenta se hace por correo con un enlace temporal.</p></Card>
    </div>
  );
}

function Appearance() {
  const { v, setV, actions } = useSettingsForm((s) => ({ theme: s.theme, textSize: s.textSize, reduceMotion: s.reduceMotion }));
  // vista previa inmediata sin guardar
  useEffect(() => { const el = document.documentElement; if (v.theme !== 'system') el.dataset.theme = v.theme; else delete el.dataset.theme; el.dataset.text = v.textSize; el.dataset.motion = v.reduceMotion ? 'reduce' : 'full'; }, [v]);
  const { settings } = useAuth();
  useEffect(() => () => { const el = document.documentElement; const s = settings!; if (s.theme !== 'system') el.dataset.theme = s.theme; else delete el.dataset.theme; el.dataset.text = s.textSize; el.dataset.motion = s.reduceMotion ? 'reduce' : 'full'; }, [settings]);
  return <Card title="Apariencia"><fieldset style={{ border: 0, padding: 0 }}><legend><strong>Tema</strong></legend>{[['light', 'Claro'], ['dark', 'Oscuro'], ['system', 'Según mi dispositivo']].map(([k, l]) => <label key={k} className="q-opt"><input type="radio" name="theme" checked={v.theme === k} onChange={() => setV({ ...v, theme: k as any })} />{l}</label>)}</fieldset>
    <Select label="Tamaño de texto" value={v.textSize} onChange={(e) => setV({ ...v, textSize: e.target.value as any })}><option value="small">Pequeño</option><option value="medium">Mediano</option><option value="large">Grande</option><option value="xlarge">Muy grande</option></Select>
    <Check checked={v.reduceMotion} onChange={(e) => setV({ ...v, reduceMotion: e.target.checked })} label="Reducir animaciones" />{actions(v)}</Card>;
}

function Notifs() {
  const { v, setV, actions } = useSettingsForm((s) => s.notificationPreferences);
  const toggles: [string, string][] = [['progress', 'Progreso y logros'], ['reminders', 'Recordatorios de estudio'], ['assessments', 'Evaluaciones y fechas importantes'], ['academic', 'Avisos académicos y anuncios'], ['email', 'También por correo electrónico']];
  return <Card title="Notificaciones">{toggles.map(([k, l]) => <Check key={k} checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} label={l} />)}
    <Select label="Frecuencia de recordatorios" value={v.frequency} onChange={(e) => setV({ ...v, frequency: e.target.value })}><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="off">Desactivados</option></Select>
    <p className="muted small-t">Los recordatorios por correo requieren que el servidor tenga SMTP configurado y la tarea de recordatorios programada.</p>{actions({ notificationPreferences: v })}</Card>;
}

function Learning() {
  const { user } = useAuth();
  const { v, setV, actions } = useSettingsForm((s) => s.learningPreferences);
  const pref = (k: string) => v.preferred.includes(k);
  if (user!.role !== 'student') return <Card title="Preferencias de aprendizaje"><p className="muted">Estas preferencias aplican a cuentas de estudiante.</p></Card>;
  return <Card title="Preferencias de aprendizaje"><p className="muted small-t">Orientan las explicaciones del tutor. No cambian tus permisos ni tus calificaciones.</p>
    <Input label="Materias de interés (separadas por coma)" value={v.subjects.join(', ')} onChange={(e) => setV({ ...v, subjects: e.target.value.split(',').map((x: string) => x.trimStart()).slice(0, 20) })} />
    <TextArea label="Objetivos de estudio" value={v.goals} maxLength={500} onChange={(e) => setV({ ...v, goals: e.target.value })} />
    <div className="grid cols-2"><Select label="Momento preferido de estudio" value={v.studyTime} onChange={(e) => setV({ ...v, studyTime: e.target.value })}><option value="morning">Mañana</option><option value="afternoon">Tarde</option><option value="evening">Noche temprana</option><option value="night">Noche</option></Select>
      <Select label="Explicaciones" value={v.explanationStyle} onChange={(e) => setV({ ...v, explanationStyle: e.target.value })}><option value="brief">Breves</option><option value="balanced">Equilibradas</option><option value="detailed">Detalladas</option></Select></div>
    <strong>Prefiero aprender con…</strong>{[['examples', 'Ejemplos'], ['exercises', 'Ejercicios'], ['summaries', 'Resúmenes']].map(([k, l]) => <Check key={k} checked={pref(k)} onChange={(e) => setV({ ...v, preferred: e.target.checked ? [...v.preferred, k] : v.preferred.filter((x: string) => x !== k) })} label={l} />)}
    <div style={{ marginTop: 12 }}>{actions({ learningPreferences: { ...v, subjects: v.subjects.map((x: string) => x.trim()).filter(Boolean) } })}</div></Card>;
}

function Privacy() {
  const { user } = useAuth();
  const ui = useUi();
  const { v, setV, actions } = useSettingsForm((s) => s.privacyPreferences);
  return (
    <div className="stack">
      <Card title="Datos almacenados en tu cuenta"><div className="tbl-wrap"><table><tbody><tr><th>Nombre</th><td>{user!.fullName}</td></tr><tr><th>Correo</th><td>{user!.email}</td></tr><tr><th>Rol</th><td>{user!.role}</td></tr><tr><th>Nivel</th><td>{user!.level?.name ?? '—'}</td></tr>{user!.guardianEmail && <tr><th>Correo del tutor</th><td>{user!.guardianEmail}</td></tr>}</tbody></table></div>
        <div className="row gap" style={{ marginTop: 12 }}><a className="btn soft" href="/api/me/export">Descargar copia de mis datos</a></div></Card>
      <Card title="Privacidad y conservación">
        {user!.role === 'student' && <Check checked={v.shareProgressWithTeachers} onChange={(e) => setV({ ...v, shareProgressWithTeachers: e.target.checked })} label="Permitir que mis docentes vean mi progreso y calificaciones en sus cursos" />}
        <Select label="Conservar mis conversaciones con el tutor" value={String(v.aiHistoryRetentionDays)} onChange={(e) => setV({ ...v, aiHistoryRetentionDays: Number(e.target.value) })}><option value="30">30 días</option><option value="90">90 días</option><option value="365">1 año</option><option value="0">Hasta que yo las borre</option></Select>
        {actions({ privacyPreferences: v })}</Card>
      <Card title="Cómo usamos las conversaciones con IA"><p className="small-t">Tus mensajes y fragmentos relevantes de tu temario se envían al proveedor del modelo de lenguaje configurado por la plataforma para generar respuestas. Se guardan en tu cuenta para que puedas retomar el estudio; solo tú puedes verlas (el administrador ve únicamente métricas agregadas). No se usan para calificarte sin que lo veas.</p>
        <Btn variant="danger" onClick={async () => { if (await ui.confirm({ title: 'Borrar mi historial con el tutor', text: 'Se eliminarán todas tus conversaciones. Tu progreso y evaluaciones se conservan.', danger: true, confirmLabel: 'Borrar historial' })) { const r = await api.del('/me/ai-history'); ui.toast(`${r.deleted} conversación(es) eliminadas`); } }}>Borrar historial de conversaciones</Btn></Card>
    </div>
  );
}

function Account() {
  const { user, logout } = useAuth();
  const ui = useUi();
  const [f, setF] = useState({ password: '', confirm: '' });
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Card title="Gestión de cuenta">
      <p>Cerrar sesión en este dispositivo.</p><Btn variant="ghost" onClick={logout}>Cerrar sesión</Btn>
      <hr style={{ margin: '20px 0', border: 0, borderTop: '1px solid var(--line)' }} />
      <h3>Eliminar mi cuenta</h3>
      {user!.role === 'admin' ? <p className="muted">Las cuentas de administrador no pueden eliminarse desde aquí.</p> : <>
        <p className="muted">Tu cuenta se desactiva de inmediato y tus datos personales, temarios, documentos y conversaciones se eliminan definitivamente a los 30 días.</p>
        {!open ? <Btn variant="danger" onClick={() => setOpen(true)}>Solicitar eliminación…</Btn> :
          <div className="banner warn"><Input label="Tu contraseña" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><Input label="Escribe ELIMINAR para confirmar" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />{err && <div className="err">{err}</div>}
            <div className="row gap"><Btn variant="danger" disabled={f.confirm !== 'ELIMINAR' || !f.password} onClick={async () => { if (!(await ui.confirm({ title: '¿Seguro que quieres eliminar tu cuenta?', text: 'Cerraremos tu sesión y no podrás volver a ingresar.', danger: true, confirmLabel: 'Sí, eliminar' }))) return; try { await api.post('/me/delete-account', f); window.location.href = '/login'; } catch (e) { setErr(errMsg(e)); } }}>Eliminar mi cuenta</Btn><Btn variant="ghost" onClick={() => { setOpen(false); setErr(''); }}>Cancelar</Btn></div></div>}</>}
    </Card>
  );
}
void Async;
