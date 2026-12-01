import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export interface User { id: string; fullName: string; email: string; role: 'admin' | 'teacher' | 'student'; avatarUrl: string | null; bio: string; institution: string; birthDate: string | null; status: string; emailVerified: boolean; level: { id: string; code: string; name: string } | null; guardianEmail: string | null }
export interface Settings { theme: 'light' | 'dark' | 'system'; language: string; timezone: string; textSize: 'small' | 'medium' | 'large' | 'xlarge'; reduceMotion: boolean; notificationPreferences: any; learningPreferences: any; privacyPreferences: any }
interface Ctx { user: User | null; settings: Settings | null; loading: boolean; setSession: (d: { user: User; settings: Settings } | null) => void; refresh: () => Promise<void>; logout: () => Promise<void> }
const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

function applyPrefs(user: User | null, s: Settings | null) {
  const el = document.documentElement;
  if (s && s.theme !== 'system') el.dataset.theme = s.theme; else delete el.dataset.theme;
  el.dataset.text = s?.textSize ?? 'medium';
  el.dataset.motion = s?.reduceMotion ? 'reduce' : 'full';
  el.dataset.level = user?.role === 'student' && user.level ? user.level.code : 'default';
  el.lang = s?.language ?? 'es';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const setSession = useCallback((d: { user: User; settings: Settings } | null) => { setUser(d?.user ?? null); setSettings(d?.settings ?? null); }, []);
  const refresh = useCallback(async () => { try { setSession(await api.get('/auth/me')); } catch { setSession(null); } }, [setSession]);
  useEffect(() => { refresh().finally(() => setLoading(false)); }, [refresh]);
  useEffect(() => { const f = () => setSession(null); window.addEventListener('eduia:unauth', f); return () => window.removeEventListener('eduia:unauth', f); }, [setSession]);
  useEffect(() => applyPrefs(user, settings), [user, settings]);
  const logout = useCallback(async () => { await api.post('/auth/logout').catch(() => {}); setSession(null); }, [setSession]);
  return <AuthCtx.Provider value={{ user, settings, loading, setSession, refresh, logout }}>{children}</AuthCtx.Provider>;
}
