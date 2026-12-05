import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { api, clearSession, loadSession, saveSession, Session } from './api';

interface AuthCtx {
  session: Session | null;
  login: (email: string, password: string) => Promise<Session>;
  selectSociety: (societyId: number) => Promise<Session>;
  enterPlatform: () => void;
  patchSociety: (p: Partial<Pick<Session, 'brandColor' | 'societyName' | 'societyType'>>) => void;
  logout: () => void;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(loadSession());

  const update = useCallback((s: Session | null) => {
    if (s) saveSession(s); else clearSession();
    setSession(s);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { data } = await api.post('/auth/login', { email, password });
    const s: Session = { token: data.token, user: data.user, societies: data.societies };
    update(s);
    return s;
  }, [update]);

  // Every switch asks the server again, which re-checks membership and issues a fresh token.
  const selectSociety = useCallback(async (societyId: number) => {
    const { data } = await api.post('/auth/select-society', { societyId });
    const base = loadSession()!;
    const s: Session = {
      ...base, token: data.token, societyId: data.society.id, societyName: data.society.name, role: data.role,
      brandColor: data.society.brandColor, societyType: data.society.societyType,
    };
    update(s);
    return s;
  }, [update]);

  const enterPlatform = useCallback(() => {
    const base = loadSession();
    if (base) update({ ...base, societyId: undefined, societyName: undefined, role: undefined, brandColor: undefined });
  }, [update]);

  /** Applies a new brand colour / name immediately after the committee changes it in Settings. */
  const patchSociety = useCallback((p: Partial<Pick<Session, 'brandColor' | 'societyName' | 'societyType'>>) => {
    const base = loadSession();
    if (base) update({ ...base, ...p });
  }, [update]);

  const logout = useCallback(() => update(null), [update]);

  const value = useMemo(() => ({ session, login, selectSociety, enterPlatform, patchSociety, logout }),
    [session, login, selectSociety, enterPlatform, patchSociety, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const ADMIN_ROLES = ['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT', 'AUDITOR'];
export const WRITE_ROLES = ['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT'];
export const homeFor = (s: Session) =>
  s.role ? (s.role === 'MEMBER' ? '/member' : '/admin') : s.user.platformAdmin ? '/platform' : '/select-society';
