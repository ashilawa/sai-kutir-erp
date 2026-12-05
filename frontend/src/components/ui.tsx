import { alpha, Avatar, Box, Chip, Divider, Drawer, IconButton, InputAdornment, Stack, TextField, Typography, useTheme } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { ReactNode } from 'react';
import { Row } from '../api';

/** Colours used for statuses across bills, receipts and adjustments. */
export const STATUS_COLORS: Record<string, string> = {
  OPEN: '#ed6c02', PARTIAL: '#0288d1', PAID: '#2e7d32', CANCELLED: '#9e9e9e', PENDING: '#ed6c02', APPROVED: '#2e7d32',
  REJECTED: '#c62828', ACTIVE: '#7b1fa2', ENDED: '#9e9e9e', DRAFT: '#78909c', PROFORMA: '#7b1fa2', GENERATED: '#2e7d32', CLOSED: '#455a64',
};
export const STATUS_LABEL: Record<string, string> = { OPEN: 'Due', PARTIAL: 'Part paid', PAID: 'Paid', CANCELLED: 'Cancelled', PROFORMA: 'Proforma ready', GENERATED: 'Posted', DRAFT: 'Not generated' };

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const c = STATUS_COLORS[status] ?? '#607d8b';
  return <Chip size="small" label={label ?? STATUS_LABEL[status] ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ')}
    sx={{ bgcolor: alpha(c, 0.12), color: c, fontWeight: 700, border: `1px solid ${alpha(c, 0.25)}` }} />;
}

const AVATAR_COLORS = ['#3949ab', '#00897b', '#7b1fa2', '#ef6c00', '#1565c0', '#c2185b', '#2e7d32', '#5d4037'];
export function NameAvatar({ name, size = 34 }: { name?: string | null; size?: number }) {
  const n = (name ?? '?').trim();
  const initials = n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const color = AVATAR_COLORS[[...n].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return <Avatar sx={{ width: size, height: size, fontSize: size * 0.38, fontWeight: 700, bgcolor: alpha(color, 0.14), color }}>{initials}</Avatar>;
}

/** Compact coloured KPI tile. */
export function MiniStat({ label, value, sub, color, icon, onClick, active }: {
  label: string; value: ReactNode; sub?: ReactNode; color: string; icon?: ReactNode; onClick?: () => void; active?: boolean;
}) {
  return (
    <Box onClick={onClick} sx={{
      p: 2, borderRadius: 3, position: 'relative', overflow: 'hidden', cursor: onClick ? 'pointer' : 'default',
      bgcolor: '#fff', border: `1px solid ${active ? color : alpha(color, 0.18)}`,
      background: `linear-gradient(135deg, ${alpha(color, 0.10)} 0%, #ffffff 65%)`,
      boxShadow: active ? `0 0 0 3px ${alpha(color, 0.15)}` : '0 1px 2px rgba(16,24,40,.04)',
      transition: 'transform .15s, box-shadow .15s', '&:hover': onClick ? { transform: 'translateY(-1px)', boxShadow: `0 6px 18px ${alpha(color, 0.18)}` } : {},
    }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        {icon && <Box sx={{ width: 38, height: 38, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: alpha(color, 0.14), color }}>{icon}</Box>}
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 800, lineHeight: 1.2, color }}>{value}</Typography>
          {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
        </Box>
      </Stack>
    </Box>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'grid', gap: 1.5, mb: 2.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>{children}</Box>;
}

/** Segmented filter with counts. */
export function FilterChips({ options, value, onChange }: { options: { value: string; label: string; count?: number }[]; value: string; onChange: (v: string) => void }) {
  const theme = useTheme();
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Chip key={o.value} onClick={() => onChange(o.value)} clickable
            label={<span>{o.label}{o.count !== undefined && <Box component="span" sx={{ ml: 0.75, opacity: 0.7, fontWeight: 800 }}>{o.count}</Box>}</span>}
            sx={on ? { bgcolor: theme.palette.primary.main, color: '#fff', '&:hover': { bgcolor: theme.palette.primary.dark } }
              : { bgcolor: '#fff', border: `1px solid ${theme.palette.divider}` }} />
        );
      })}
    </Stack>
  );
}

export function SearchField({ value, onChange, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <TextField value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} sx={{ minWidth: { md: 280 }, bgcolor: '#fff', borderRadius: 2 }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
  );
}

/** Toolbar row above a table: filters on the left, search / actions on the right. */
export function Toolbar({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
      <Box>{left}</Box>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>{right}</Stack>
    </Stack>
  );
}

/** Right-hand detail panel opened from a table row. */
export function DetailDrawer({ open, onClose, title, subtitle, avatar, chips, actions, children, width = 460 }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; avatar?: ReactNode; chips?: ReactNode;
  actions?: ReactNode; children: ReactNode; width?: number;
}) {
  const theme = useTheme();
  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: width }, borderRadius: '16px 0 0 16px' } }}>
      <Box sx={{ p: 2.5, pb: 2, background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.12)}, ${alpha(theme.palette.primary.main, 0.02)})` }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          {avatar}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h6" sx={{ lineHeight: 1.25 }}>{title}</Typography>
            {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
            {chips && <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>{chips}</Stack>}
          </Box>
          <IconButton onClick={onClose} size="small"><CloseRoundedIcon /></IconButton>
        </Stack>
        {actions && <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>{actions}</Stack>}
      </Box>
      <Divider />
      <Box sx={{ p: 2.5, overflowY: 'auto', flex: 1 }}>{children}</Box>
    </Drawer>
  );
}

export function DrawerSection({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="overline" sx={{ color: 'text.secondary', fontWeight: 700, letterSpacing: '.08em' }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

export function KV({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Stack direction="row" spacing={2} sx={{ py: 0.75, borderBottom: '1px dashed', borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 130 }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, wordBreak: 'break-word' }}>{value ?? '—'}</Typography>
    </Stack>
  );
}

/** Downloads rows as CSV (opens in Excel). */
export function downloadCsv(filename: string, columns: { key: string; label: string; value?: (r: Row) => unknown }[], rows: Row[]) {
  const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(c.value ? c.value(r) : r[c.key])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export const sum = (rows: Row[] | undefined, key: string) => (rows ?? []).reduce((a, r) => a + Number(r[key] ?? 0), 0);
