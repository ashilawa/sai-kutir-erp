import axios from 'axios';

export type Row = Record<string, any>;

export interface SocietyRef { id: number; name: string; role: string }
export interface Session {
  token: string;
  user: { id: number; name: string; email: string; platformAdmin: boolean };
  societies: SocietyRef[];
  societyId?: number;
  societyName?: string;
  societyType?: string;
  brandColor?: string;
  role?: string;
  designation?: string;
  hasUnits?: boolean;
  logoVersion?: number | null;
  requests?: Row[];
}

const KEY = 'erp.session';

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}
export function saveSession(s: Session) { sessionStorage.setItem(KEY, JSON.stringify(s)); }
export function clearSession() { sessionStorage.removeItem(KEY); }

export const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((cfg) => {
  const s = loadSession();
  if (s?.token) cfg.headers.Authorization = `Bearer ${s.token}`;
  return cfg;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    const url: string = err?.config?.url ?? '';
    if (err?.response?.status === 401 && !url.includes('/auth/login')) {
      clearSession();
      window.location.href = '/login';
    }
    return Promise.reject(err);
  },
);

export function errMsg(e: any): string {
  return e?.response?.data?.error ?? e?.message ?? 'Something went wrong';
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
export const money = (v: unknown) => inr.format(Number(v ?? 0));
export const dateStr = (v: unknown) => {
  if (!v) return '';
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const today = () => new Date().toISOString().slice(0, 10);
