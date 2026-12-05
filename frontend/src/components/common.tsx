import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar, Stack, Typography } from '@mui/material';
import { createContext, ReactNode, useCallback, useContext, useState } from 'react';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
      <Box>
        <Typography variant="h5" fontWeight={600}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{actions}</Stack>
    </Stack>
  );
}

export function FormDialog({ open, title, onClose, onSubmit, busy, children, submitLabel = 'Save', maxWidth = 'sm' }: {
  open: boolean; title: string; onClose: () => void; onSubmit: () => void; busy?: boolean;
  children: ReactNode; submitLabel?: string; maxWidth?: 'xs' | 'sm' | 'md';
}) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth={maxWidth}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>{children}</Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={onSubmit} disabled={busy}>{busy ? 'Working…' : submitLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

interface Toasts { ok: (m: string) => void; fail: (m: string) => void }
const ToastCtx = createContext<Toasts>({ ok: () => {}, fail: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const ok = useCallback((text: string) => setMsg({ text, kind: 'success' }), []);
  const fail = useCallback((text: string) => setMsg({ text, kind: 'error' }), []);
  return (
    <ToastCtx.Provider value={{ ok, fail }}>
      {children}
      <Snackbar open={!!msg} autoHideDuration={5000} onClose={() => setMsg(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {msg ? <Alert severity={msg.kind} onClose={() => setMsg(null)} variant="filled">{msg.text}</Alert> : undefined}
      </Snackbar>
    </ToastCtx.Provider>
  );
}

export function Empty({ text }: { text: string }) {
  return <Typography color="text.secondary" sx={{ p: 3, textAlign: 'center' }}>{text}</Typography>;
}

/** Tiny dependency-free bar chart for the dashboard. */
export function BarChart({ data, series }: { data: Record<string, any>[]; series: { key: string; label: string; color: string }[] }) {
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0))));
  const w = 36, gap = 10, group = series.length * w + gap;
  const width = Math.max(320, data.length * group + 20);
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <svg width={width} height={200} role="img" aria-label="Monthly billed, collected and spent">
        {data.map((d, i) => (
          <g key={d.month} transform={`translate(${10 + i * group},0)`}>
            {series.map((s, j) => {
              const h = (Number(d[s.key] ?? 0) / max) * 140;
              return <rect key={s.key} x={j * w} y={160 - h} width={w - 4} height={h} fill={s.color} rx={2}><title>{`${s.label}: ${d[s.key]}`}</title></rect>;
            })}
            <text x={(series.length * w) / 2 - 2} y={180} fontSize={10} textAnchor="middle" fill="#666">{String(d.month).slice(2)}</text>
          </g>
        ))}
      </svg>
      <Stack direction="row" spacing={2}>
        {series.map((s) => (
          <Stack key={s.key} direction="row" spacing={0.5} alignItems="center">
            <Box sx={{ width: 10, height: 10, bgcolor: s.color, borderRadius: 0.5 }} />
            <Typography variant="caption">{s.label}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
