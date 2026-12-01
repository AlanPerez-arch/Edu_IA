import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ApiError } from './api';
import { Icon } from './icons';

// ===== Avisos y confirmaciones =====
interface Toast { id: number; kind: 'ok' | 'err'; text: string }
interface UiCtx { toast: (text: string, kind?: 'ok' | 'err') => void; confirm: (o: { title: string; text?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean> }
const Ctx = createContext<UiCtx>(null as any);
export const useUi = () => useContext(Ctx);
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Ocurrió un error inesperado');

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dlg, setDlg] = useState<{ o: any; res: (v: boolean) => void } | null>(null);
  const toast = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const confirm = useCallback((o: any) => new Promise<boolean>((res) => setDlg({ o, res })), []);
  const close = (v: boolean) => { dlg?.res(v); setDlg(null); };
  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
      {dlg && (
        <Modal title={dlg.o.title} onClose={() => close(false)} small>
          {dlg.o.text && <p>{dlg.o.text}</p>}
          <div className="row end gap">
            <button className="btn ghost" onClick={() => close(false)}>Cancelar</button>
            <button className={`btn ${dlg.o.danger ? 'danger' : ''}`} onClick={() => close(true)} autoFocus>{dlg.o.confirmLabel ?? 'Confirmar'}</button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  );
}

export function Modal({ title, onClose, children, small, wide }: { title: string; onClose: () => void; children: ReactNode; small?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    ref.current?.focus();
    return () => { document.removeEventListener('keydown', k); prev?.focus(); };
  }, [onClose]);
  const id = useId();
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} className={`modal ${small ? 'small' : ''} ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="row between"><h2 id={id}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Cerrar"><Icon name="x" size={18} /></button></div>
        {children}
      </div>
    </div>
  );
}

// ===== Formularios =====
export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = useId();
  const d = error ? id + '-e' : hint ? id + '-h' : undefined;
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, d)}
      {error ? <div className="err" id={id + '-e'} role="alert">{error}</div> : hint ? <div className="hint" id={id + '-h'}>{hint}</div> : null}
    </div>
  );
}
type FProps = { label: string; error?: string; hint?: string };
export const Input = ({ label, error, hint, ...p }: FProps & InputHTMLAttributes<HTMLInputElement>) => <Field label={label} error={error} hint={hint}>{(id, d) => <input id={id} aria-describedby={d} aria-invalid={!!error} {...p} />}</Field>;
export const TextArea = ({ label, error, hint, ...p }: FProps & TextareaHTMLAttributes<HTMLTextAreaElement>) => <Field label={label} error={error} hint={hint}>{(id, d) => <textarea id={id} aria-describedby={d} aria-invalid={!!error} {...p} />}</Field>;
export const Select = ({ label, error, hint, children, ...p }: FProps & SelectHTMLAttributes<HTMLSelectElement>) => <Field label={label} error={error} hint={hint}>{(id, d) => <select id={id} aria-describedby={d} {...p}>{children}</select>}</Field>;
export const Check = ({ label, ...p }: { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) => <label className="check"><input type="checkbox" {...p} /><span>{label}</span></label>;

export function Btn({ busy, children, variant, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'ghost' | 'danger' | 'soft' }) {
  return <button {...p} className={`btn ${variant ?? ''} ${p.className ?? ''}`} disabled={p.disabled || busy}>{busy ? <span className="spinner" aria-hidden /> : null}{children}</button>;
}

// ===== Estados =====
export const Skeleton = ({ h = 16, w = '100%', n = 1 }: { h?: number; w?: string | number; n?: number }) => <>{Array.from({ length: n }).map((_, i) => <div key={i} className="skeleton" style={{ height: h, width: w }} />)}</>;
export const PageLoading = () => <div className="stack" aria-busy="true" aria-label="Cargando"><Skeleton h={34} w="40%" /><div className="grid cols-3"><Skeleton h={110} /><Skeleton h={110} /><Skeleton h={110} /></div><Skeleton h={220} /></div>;
export const Empty = ({ icon = 'inbox', title, text, children }: { icon?: string; title: string; text?: string; children?: ReactNode }) => <div className="empty"><div className="big" aria-hidden><Icon name={icon} size={40} /></div><strong>{title}</strong>{text && <p>{text}</p>}{children}</div>;
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="errorbox" role="alert"><strong>No se pudo cargar</strong><p>{errMsg(error)}</p>{retry && <button className="btn soft" onClick={retry}>Reintentar</button>}</div>;
}
export function Async({ state, children, skeleton }: { state: { data: any; error: any; loading: boolean; reload: () => void }; children: (d: any) => ReactNode; skeleton?: ReactNode }) {
  if (state.error && !state.data) return <ErrorBox error={state.error} retry={state.reload} />;
  if (!state.data) return <>{skeleton ?? <PageLoading />}</>;
  return <>{children(state.data)}</>;
}
export const Card = ({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>{(title || action) && <div className="row between card-h"><h3>{title}</h3>{action}</div>}{children}</section>
);
export const Stat = ({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: string; icon?: string }) => <div className="stat card"><span className="stat-l">{icon && <span className="stat-i" aria-hidden><Icon name={icon} size={16} /></span>}{label}</span><strong className="stat-v">{value}</strong>{sub && <span className="stat-s">{sub}</span>}</div>;
export const Badge = ({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'info' }) => <span className={`badge ${tone}`}>{children}</span>;
export const Progress = ({ value, label, big }: { value: number; label?: string; big?: boolean }) => (
  <div className={`progress ${big ? 'big' : ''}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? 'Progreso'}><div style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>
);
export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map((t) => <button key={t.key} role="tab" aria-selected={value === t.key} className={value === t.key ? 'on' : ''} onClick={() => onChange(t.key)}>{t.label}</button>)}</div>;
}
const TONES = ['#4338ca', '#0f766e', '#b45309', '#be185d', '#1d4ed8', '#6d28d9', '#15803d', '#475569'];
export const avatarTones = TONES;
export function Avatar({ user, size = 36 }: { user: { fullName: string; avatarUrl: string | null }; size?: number }) {
  const a = user.avatarUrl;
  const s = { width: size, height: size, fontSize: size * 0.4 };
  const initials = user.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  if (a?.startsWith('https://')) return <img className="avatar" style={s} src={a} alt="" referrerPolicy="no-referrer" />;
  if (a?.startsWith('tone:')) return <span className="avatar" style={{ ...s, background: TONES[Number(a.slice(5)) - 1] ?? TONES[0], color: '#fff' }} aria-hidden>{initials}</span>;
  return <span className="avatar" style={s} aria-hidden>{initials}</span>;
}

// ===== Gráficas (SVG con etiquetas legibles; solo reciben datos reales) =====
export function BarChart({ data, height = 160, unit = '' }: { data: { label: string; value: number }[]; height?: number; unit?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / data.length;
  return (
    <figure className="chart" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}${unit}`).join(', ')}>
      <svg viewBox={`0 0 100 ${height / 3}`} preserveAspectRatio="none" style={{ height, width: '100%' }}>
        {data.map((d, i) => { const h = (d.value / max) * (height / 3 - 6); return <rect key={i} x={i * w + w * 0.18} y={height / 3 - h} width={w * 0.64} height={h} rx="1" className="bar" />; })}
      </svg>
      <div className="chart-x">{data.map((d, i) => <span key={i}><b>{d.value}{unit}</b>{d.label}</span>)}</div>
    </figure>
  );
}
export function LineChart({ points, height = 140 }: { points: { label: string; value: number }[]; height?: number }) {
  if (points.length < 2) return <Empty icon="chart" title="Aún no hay suficientes datos" text="Completa al menos dos evaluaciones para ver tu tendencia." />;
  const max = 100, W = 300, H = 100;
  const xy = points.map((p, i) => [ (i / (points.length - 1)) * (W - 20) + 10, H - 10 - (p.value / max) * (H - 20) ]);
  return (
    <figure className="chart" role="img" aria-label={`Evolución de calificaciones: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height, width: '100%' }}>
        {[0, 50, 100].map((g) => <line key={g} x1="0" x2={W} y1={H - 10 - (g / max) * (H - 20)} y2={H - 10 - (g / max) * (H - 20)} className="grid-line" />)}
        <polyline points={xy.map((p) => p.join(',')).join(' ')} className="line" fill="none" />
        {xy.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3" className="dot"><title>{points[i].label}: {points[i].value}</title></circle>)}
      </svg>
      <div className="chart-x">{points.map((p, i) => <span key={i}><b>{p.value}</b>{p.label}</span>)}</div>
    </figure>
  );
}
export function Ring({ value, size = 96, label }: { value: number; size?: number; label?: string }) {
  const r = 40, c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={`${label ?? 'Avance'}: ${value}%`}>
      <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r={r} className="ring-bg" /><circle cx="50" cy="50" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} transform="rotate(-90 50 50)" /></svg>
      <span>{value}%</span>
    </div>
  );
}
