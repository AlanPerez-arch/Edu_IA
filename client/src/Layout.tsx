import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './auth';
import { Avatar } from './ui';
import { Icon } from './icons';

const Logo = () => (
  <Link to="/" className="logo" aria-label="EduIA, ir al inicio">
    <svg viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="9" fill="var(--accent)" /><path d="M8 21V11l8-4 8 4v10l-8 4z" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round" /><circle cx="16" cy="16" r="2.4" fill="#fff" /></svg>
    EduIA
  </Link>
);

type Item = { to: string; label: string; ico: string; end?: boolean };
const NAV: Record<string, { sec?: string; items: Item[] }[]> = {
  student: [{ items: [
    { to: '/', label: 'Inicio', ico: 'home', end: true }, { to: '/tutor', label: 'Tutor IA', ico: 'bot' }, { to: '/syllabi', label: 'Mis temarios', ico: 'book' },
    { to: '/courses', label: 'Cursos', ico: 'grad' }, { to: '/assessments', label: 'Evaluaciones', ico: 'clipboard' }, { to: '/goals', label: 'Metas y calendario', ico: 'target' },
  ] }],
  teacher: [{ items: [
    { to: '/', label: 'Inicio', ico: 'home', end: true }, { to: '/courses', label: 'Mis cursos', ico: 'grad' },
  ] }],
  admin: [{ items: [{ to: '/', label: 'Panel global', ico: 'chart', end: true }] }, { sec: 'Gestión', items: [
    { to: '/admin/users', label: 'Usuarios', ico: 'users' }, { to: '/courses', label: 'Cursos', ico: 'grad' }, { to: '/admin/catalogs', label: 'Catálogos', ico: 'folder' },
  ] }, { sec: 'Supervisión', items: [
    { to: '/admin/ai', label: 'Tutor de IA', ico: 'bot' }, { to: '/admin/audit', label: 'Auditoría', ico: 'shield' }, { to: '/admin/reports', label: 'Reportes', ico: 'file' }, { to: '/admin/settings', label: 'Configuración', ico: 'settings' },
  ] }],
};

function Bell() {
  const [n, setN] = useState(0);
  const loc = useLocation();
  useEffect(() => {
    let live = true;
    const load = () => api.get('/notifications').then((d) => live && setN(d.unread)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, [loc.pathname]);
  return <Link to="/notifications" className="icon-btn" aria-label={`Notificaciones${n ? `, ${n} sin leer` : ''}`}><Icon name="bell" size={20} />{n > 0 && <span className="dot-badge">{n > 9 ? '9+' : n}</span>}</Link>;
}

function AccountMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', f); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', k); };
  }, []);
  const roleName = { admin: 'Administrador', teacher: 'Docente', student: user?.level?.name ?? 'Estudiante' }[user!.role];
  return (
    <div className="rel" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="Menú de cuenta"><Avatar user={user!} /></button>
      {open && (
        <div className="menu" role="menu" onClick={() => setOpen(false)}>
          <div className="who"><strong>{user!.fullName}</strong><div className="muted small-t">{user!.email}</div><div className="muted small-t">{roleName}</div></div>
          <Link to="/settings" role="menuitem">Configuración de cuenta</Link>
          <button role="menuitem" onClick={logout}>Cerrar sesión</button>
        </div>
      )}
    </div>
  );
}

export function Layout({ title }: { title?: ReactNode }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="app">
      <a href="#main" className="skip">Saltar al contenido</a>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Navegación principal">
        <Logo />
        <nav className="nav">
          {NAV[user!.role].map((g, i) => (
            <div key={i}>{g.sec && <div className="nav-sec">{g.sec}</div>}
              {g.items.map((it) => <NavLink key={it.to} to={it.to} end={it.end}><span className="ico"><Icon name={it.ico} size={18} /></span>{it.label}</NavLink>)}
            </div>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Abrir menú"><Icon name="menu" size={20} /></button>
          <div className="title">{title ?? 'EduIA'}</div>
          <Bell /><AccountMenu />
        </header>
        <main id="main" className="content" tabIndex={-1}><Outlet /></main>
      </div>
    </div>
  );
}
