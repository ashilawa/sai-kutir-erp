import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { api, clearSession, loadSession, saveSession, Session } from './api';

interface AuthCtx {
  session: Session | null;
  login: (email: string, password: string) => Promise<Session>;
  /** Signs in with a one-time code sent by e-mail or SMS. */
  loginOtp: (login: string, channel: 'EMAIL' | 'SMS', code: string) => Promise<Session>;
  /** Replaces the token after a password change (the server revokes all older tokens). */
  replaceToken: (token: string) => void;
  selectSociety: (societyId: number) => Promise<Session>;
  enterPlatform: () => void;
  patchSociety: (p: Partial<Pick<Session, 'brandColor' | 'societyName' | 'societyType' | 'logoVersion'>>) => void;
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

  const adopt = useCallback((data: { token: string; user: Session['user']; societies: Session['societies']; requests: Session['requests'] }) => {
    const s: Session = { token: data.token, user: data.user, societies: data.societies, requests: data.requests };
    update(s);
    return s;
  }, [update]);

  const login = useCallback(async (email: string, password: string) => {
    const { data } = await api.post('/auth/login', { email, password });
    return adopt(data);
  }, [adopt]);

  const loginOtp = useCallback(async (login: string, channel: 'EMAIL' | 'SMS', code: string) => {
    const { data } = await api.post('/auth/otp/verify', { login, channel, code });
    return adopt(data);
  }, [adopt]);

  const replaceToken = useCallback((token: string) => {
    const base = loadSession();
    if (base) update({ ...base, token });
  }, [update]);

  // Every switch asks the server again, which re-checks membership and issues a fresh token.
  const selectSociety = useCallback(async (societyId: number) => {
    const { data } = await api.post('/auth/select-society', { societyId });
    const base = loadSession()!;
    const s: Session = {
      ...base, token: data.token, societyId: data.society.id, societyName: data.society.name, role: data.role,
      brandColor: data.society.brandColor, societyType: data.society.societyType, logoVersion: data.society.logoVersion,
      designation: data.designation, hasUnits: data.hasUnits,
    };
    update(s);
    return s;
  }, [update]);

  const enterPlatform = useCallback(() => {
    const base = loadSession();
    if (base) update({ ...base, societyId: undefined, societyName: undefined, role: undefined, brandColor: undefined, logoVersion: undefined, designation: undefined, hasUnits: undefined });
  }, [update]);

  /** Applies a new brand colour / name immediately after the committee changes it in Settings. */
  const patchSociety = useCallback((p: Partial<Pick<Session, 'brandColor' | 'societyName' | 'societyType' | 'logoVersion'>>) => {
    const base = loadSession();
    if (base) update({ ...base, ...p });
  }, [update]);

  const logout = useCallback(() => update(null), [update]);

  const value = useMemo(() => ({ session, login, loginOtp, replaceToken, selectSociety, enterPlatform, patchSociety, logout }),
    [session, login, loginOtp, replaceToken, selectSociety, enterPlatform, patchSociety, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT', 'AUDITOR', 'COMMITTEE'];
export const WRITE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT'];
/** Run the society: settings, ownership changes, notices. */
export const COMMITTEE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER'];
/** Approve resident sign-ups and family access. */
export const APPROVER_ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY'];
/** Add committee logins and change access roles. */
export const MANAGER_ROLES = ['SUPER_ADMIN', 'ADMIN'];
export const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Super admin', ADMIN: 'Admin', CHAIRMAN: 'Chairman', SECRETARY: 'Secretary', TREASURER: 'Treasurer',
  ACCOUNTANT: 'Accountant', AUDITOR: 'Auditor', COMMITTEE: 'Committee member (view)', MEMBER: 'Member',
};
export const ROLE_HELP: Record<string, string> = {
  SUPER_ADMIN: 'Everything, including granting or removing Super admin',
  ADMIN: 'Everything except granting or removing Super admin',
  CHAIRMAN: 'Runs the society and approves residents; cannot change access roles',
  SECRETARY: 'Runs the society and approves residents; cannot change access roles',
  TREASURER: 'Finance and settings; cannot approve residents or change roles',
  ACCOUNTANT: 'Bills, receipts and expenses only',
  AUDITOR: 'Read-only view of accounts',
  COMMITTEE: 'Managing committee member: read-only view of the society, members and accounts',
  MEMBER: 'Resident: own bills, ledger, profile, vehicles and family',
};
/** Can see committee pages read-only. */
export const VIEW_ROLES = [...COMMITTEE_ROLES, 'COMMITTEE'];
export const hasRole = (s: Session | null | undefined, roles: string[]) => !!s?.role && roles.includes(s.role);
export const homeFor = (s: Session) =>
  s.role ? (s.role === 'MEMBER' ? '/member' : '/admin') : s.user.platformAdmin ? '/platform' : '/select-society';
