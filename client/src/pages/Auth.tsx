import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { Btn, Check, Input, Select, errMsg } from '../ui';
import { useFetch } from '../hooks';

function Shell({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-side">
        <div className="logo" style={{ color: '#fff' }}><svg viewBox="0 0 32 32" width="32" aria-hidden><rect width="32" height="32" rx="9" fill="#fff" /><path d="M8 21V11l8-4 8 4v10l-8 4z" fill="none" stroke="#0f766e" strokeWidth="2" /></svg>EduIA</div>
        <div><h1>Aprende a tu ritmo, con un tutor que te acompaña.</h1><p>Sube tu temario y estudia tema por tema, con explicaciones adaptadas a tu nivel y evaluaciones para comprobar lo que realmente entendiste.</p></div>
        <div className="board">Primaria · Secundaria<br />Preparatoria · Universidad</div>
      </div>
      <div className="auth-form"><div className="box"><h2 style={{ fontSize: '1.6rem' }}>{title}</h2>{sub && <p className="muted">{sub}</p>}<div style={{ marginTop: 18 }}>{children}</div></div></div>
    </div>
  );
}
const useForm = <T extends Record<string, any>>(init: T) => {
  const [v, setV] = useState(init);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof T) => (e: any) => setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(''); setFe({});
    try { await fn(); } catch (e) { setErr(errMsg(e)); if (e instanceof ApiError && e.fields) setFe(e.fields); } finally { setBusy(false); }
  };
  return { v, set, fe, err, busy, run, setV };
};

export function Login() {
  const { setSession } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as any;
  const f = useForm({ email: '', password: '' });
  const [pending, setPending] = useState(false);
  const submit = (e: FormEvent) => { e.preventDefault(); f.run(async () => {
    try { setSession(await api.post('/auth/login', f.v)); nav(loc.state?.from ?? '/', { replace: true }); }
    catch (x) { if (x instanceof ApiError && x.code === 'EMAIL_NOT_VERIFIED') setPending(true); throw x; }
  }); };
  return (
    <Shell title="Iniciar sesión" sub="Bienvenido de nuevo.">
      <form onSubmit={submit} noValidate>
        <Input label="Correo electrónico" type="email" autoComplete="email" value={f.v.email} onChange={f.set('email')} error={f.fe.email} required />
        <Input label="Contraseña" type="password" autoComplete="current-password" value={f.v.password} onChange={f.set('password')} error={f.fe.password} required />
        {f.err && <div className="banner warn" role="alert" style={{ marginBottom: 12 }}>{f.err}</div>}
        {pending && <button type="button" className="btn soft" style={{ marginBottom: 12 }} onClick={() => api.post('/auth/resend-verification', { email: f.v.email }).then(() => setPending(false))}>Reenviar correo de verificación</button>}
        <Btn type="submit" busy={f.busy} style={{ width: '100%' }}>Entrar</Btn>
      </form>
      <p className="center"><Link to="/forgot">¿Olvidaste tu contraseña?</Link></p>
      <p className="center muted">¿Aún no tienes cuenta? <Link to="/register">Regístrate</Link></p>
    </Shell>
  );
}

export function Register() {
  const levels = useFetch<any[]>('/catalog/levels');
  const f = useForm({ fullName: '', email: '', password: '', levelCode: '', birthDate: '', guardianEmail: '', guardianConsent: false, acceptTerms: false, acceptPrivacy: false });
  const [done, setDone] = useState<null | boolean>(null);
  const needsGuardian = f.v.levelCode === 'primaria';
  const submit = (e: FormEvent) => { e.preventDefault(); f.run(async () => {
    const r = await api.post('/auth/register', { ...f.v, guardianConsent: f.v.guardianConsent || undefined });
    setDone(r.needsVerification);
  }); };
  if (done !== null) return (
    <Shell title="¡Cuenta creada!">
      <p>{done ? 'Te enviamos un correo para verificar tu dirección. Ábrelo para activar tu cuenta.' : 'Ya puedes iniciar sesión con tu correo y contraseña.'}</p>
      <Link className="btn" to="/login">Ir a iniciar sesión</Link>
    </Shell>
  );
  return (
    <Shell title="Crea tu cuenta de estudiante" sub="Tu nivel educativo adapta la experiencia y las explicaciones del tutor.">
      <form onSubmit={submit} noValidate>
        <Input label="Nombre completo" autoComplete="name" value={f.v.fullName} onChange={f.set('fullName')} error={f.fe.fullName} required />
        <Input label="Correo electrónico" type="email" autoComplete="email" value={f.v.email} onChange={f.set('email')} error={f.fe.email} required />
        <Input label="Contraseña" type="password" autoComplete="new-password" value={f.v.password} onChange={f.set('password')} error={f.fe.password} hint="Mínimo 8 caracteres, con letras y números." required />
        <Select label="Nivel educativo" value={f.v.levelCode} onChange={f.set('levelCode')} error={f.fe.levelCode} required>
          <option value="">Selecciona…</option>{levels.data?.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
        </Select>
        <Input label="Fecha de nacimiento (opcional)" type="date" value={f.v.birthDate} onChange={f.set('birthDate')} error={f.fe.birthDate} />
        {needsGuardian && (
          <div className="banner info" style={{ marginBottom: 12 }}>
            <strong>Protección de menores</strong>
            <p className="small-t">Para estudiantes de primaria necesitamos el consentimiento de una madre, padre o tutor. Solo guardamos los datos mínimos y el historial del tutor se conserva 90 días.</p>
            <Input label="Correo del tutor" type="email" value={f.v.guardianEmail} onChange={f.set('guardianEmail')} error={f.fe.guardianEmail} />
            <Check checked={f.v.guardianConsent} onChange={f.set('guardianConsent')} label="Soy madre, padre o tutor y autorizo este registro." />
            {f.fe.guardianConsent && <div className="err">{f.fe.guardianConsent}</div>}
          </div>
        )}
        <Check checked={f.v.acceptTerms} onChange={f.set('acceptTerms')} label="Acepto los términos y condiciones" />{f.fe.acceptTerms && <div className="err">{f.fe.acceptTerms}</div>}
        <Check checked={f.v.acceptPrivacy} onChange={f.set('acceptPrivacy')} label="He leído el aviso de privacidad y sé que las conversaciones con el tutor las procesa un modelo de IA" />{f.fe.acceptPrivacy && <div className="err">{f.fe.acceptPrivacy}</div>}
        {f.err && !Object.keys(f.fe).length && <div className="banner warn" role="alert" style={{ margin: '12px 0' }}>{f.err}</div>}
        <Btn type="submit" busy={f.busy} style={{ width: '100%', marginTop: 12 }}>Crear cuenta</Btn>
      </form>
      <p className="center muted">¿Ya tienes cuenta? <Link to="/login">Inicia sesión</Link></p>
    </Shell>
  );
}

export function VerifyEmail() {
  const [sp] = useSearchParams();
  const [state, setState] = useState<'wait' | 'ok' | 'err'>('wait');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const t = sp.get('token');
    if (!t) { setState('err'); setMsg('Falta el enlace de verificación.'); return; }
    api.post('/auth/verify-email', { token: t }).then(() => setState('ok')).catch((e) => { setState('err'); setMsg(errMsg(e)); });
  }, [sp]);
  return <Shell title="Verificación de correo">{state === 'wait' ? <p>Verificando…</p> : state === 'ok' ? <><p>Tu correo fue verificado.</p><Link className="btn" to="/login">Iniciar sesión</Link></> : <><p className="err">{msg}</p><Link to="/login">Volver</Link></>}</Shell>;
}

export function Forgot() {
  const f = useForm({ email: '' });
  const [sent, setSent] = useState(false);
  return (
    <Shell title="Recuperar contraseña" sub="Te enviaremos un enlace para restablecerla.">
      {sent ? <p>Si el correo está registrado, recibirás un enlace en unos minutos.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); f.run(async () => { await api.post('/auth/forgot-password', f.v); setSent(true); }); }}>
          <Input label="Correo electrónico" type="email" value={f.v.email} onChange={f.set('email')} error={f.fe.email} required />
          {f.err && <div className="err">{f.err}</div>}
          <Btn type="submit" busy={f.busy}>Enviar enlace</Btn>
        </form>
      )}
      <p><Link to="/login">← Volver</Link></p>
    </Shell>
  );
}

export function Reset() {
  const [sp] = useSearchParams();
  const f = useForm({ password: '' });
  const [ok, setOk] = useState(false);
  return (
    <Shell title="Nueva contraseña">
      {ok ? <><p>Contraseña actualizada.</p><Link className="btn" to="/login">Iniciar sesión</Link></> : (
        <form onSubmit={(e) => { e.preventDefault(); f.run(async () => { await api.post('/auth/reset-password', { token: sp.get('token'), password: f.v.password }); setOk(true); }); }}>
          <Input label="Nueva contraseña" type="password" autoComplete="new-password" value={f.v.password} onChange={f.set('password')} error={f.fe.password} hint="Mínimo 8 caracteres, con letras y números." required />
          {f.err && !f.fe.password && <div className="err">{f.err}</div>}
          <Btn type="submit" busy={f.busy}>Guardar contraseña</Btn>
        </form>
      )}
    </Shell>
  );
}
