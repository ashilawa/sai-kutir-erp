import { Avatar, Box, Button, Checkbox, Chip, Divider, Drawer, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography, alpha } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../api';
import { StatusChip, pretty, useToast } from './common';
import { initials } from './Layout';

export const when = (v: unknown) => (v ? new Date(String(v)).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
export const PRIORITY_COLOR: Record<string, string> = { LOW: '#78909c', MEDIUM: '#1e88e5', HIGH: '#fb8c00', URGENT: '#e53935' };

/** Right-hand drawer showing one ticket with its conversation. `mode` decides which API and controls are used. */
export default function TicketThread({ id, mode, onClose }: { id: number; mode: 'admin' | 'member'; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [msg, setMsg] = useState('');
  const [internal, setInternal] = useState(false);
  const base = `/${mode}/tickets/${id}`;
  const t = useQuery({ queryKey: ['ticket', mode, id], queryFn: () => api.get<Row>(base).then((r) => r.data) });
  const meta = useQuery({ queryKey: ['ticket-meta'], queryFn: () => api.get<Row>(`/${mode}/tickets/meta`).then((r) => r.data) });
  const after = (d: Row) => { qc.setQueryData(['ticket', mode, id], d); qc.invalidateQueries({ queryKey: ['tickets'] }); qc.invalidateQueries({ queryKey: ['tickets-summary'] }); };

  const comment = useMutation({
    mutationFn: () => api.post<Row>(`${base}/comments`, { body: msg, internal }).then((r) => r.data),
    onSuccess: (d) => { setMsg(''); after(d); }, onError: (e) => toast.fail(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: (p: Row) => api.put<Row>(base, p).then((r) => r.data),
    onSuccess: (d) => { toast.ok('Updated'); after(d); }, onError: (e) => toast.fail(errMsg(e)),
  });
  const close = useMutation({
    mutationFn: () => api.post<Row>(`${base}/close`).then((r) => r.data),
    onSuccess: (d) => { toast.ok('Ticket closed'); after(d); }, onError: (e) => toast.fail(errMsg(e)),
  });

  const d = t.data;
  const open = d && !['CLOSED', 'REJECTED'].includes(d.status);
  return (
    <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 520 } } }}>
      {!d ? <Box sx={{ p: 3 }}>Loading…</Box> : (
        <Stack sx={{ height: '100%' }}>
          <Box sx={{ p: 2.5, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" alignItems="flex-start" spacing={1}>
              <Box sx={{ flex: 1 }}>
                <Typography variant="caption" color="text.secondary">{d.ticket_no} · {d.category}{d.unit ? ` · Unit ${d.unit}` : d.is_common_area ? ' · Common area' : ''}</Typography>
                <Typography variant="h6" sx={{ lineHeight: 1.3 }}>{d.subject}</Typography>
              </Box>
              <IconButton onClick={onClose}><CloseRoundedIcon /></IconButton>
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center" flexWrap="wrap" useFlexGap>
              <StatusChip status={d.status} />
              <Chip size="small" label={pretty(d.priority)} sx={{ bgcolor: alpha(PRIORITY_COLOR[d.priority] ?? '#999', 0.12), color: PRIORITY_COLOR[d.priority], fontWeight: 600 }} />
              {d.assigned_to && <Chip size="small" variant="outlined" label={`Assigned: ${d.assigned_to}`} />}
              <Typography variant="caption" color="text.secondary">Raised by {d.raised_by_name} · {when(d.created_at)}</Typography>
            </Stack>
          </Box>

          {mode === 'admin' && (
            <Box sx={{ p: 2, display: 'grid', gap: 1.5, gridTemplateColumns: '1fr 1fr', bgcolor: 'action.hover' }}>
              <TextField select size="small" label="Status" value={d.status} onChange={(e) => update.mutate({ status: e.target.value })}>
                {(meta.data?.statuses ?? []).map((s: string) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Priority" value={d.priority} onChange={(e) => update.mutate({ priority: e.target.value })}>
                {(meta.data?.priorities ?? []).map((s: string) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Assigned to (person / vendor)" defaultValue={d.assigned_to ?? ''} sx={{ gridColumn: '1 / -1' }}
                onBlur={(e) => { if (e.target.value !== (d.assigned_to ?? '')) update.mutate({ assignedTo: e.target.value }); }} />
            </Box>
          )}

          <Box sx={{ flex: 1, overflowY: 'auto', p: 2.5 }}>
            <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'background.default', mb: 2, whiteSpace: 'pre-wrap' }}>
              <Typography variant="body2">{d.description}</Typography>
            </Box>
            <Stack spacing={1.5}>
              {(d.comments as Row[]).map((c) => c.status_change && c.body.startsWith('Status changed') ? (
                <Divider key={c.id}><Typography variant="caption" color="text.secondary">{c.author} · {c.body} · {when(c.created_at)}</Typography></Divider>
              ) : (
                <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start">
                  <Avatar sx={{ width: 30, height: 30, fontSize: 12, bgcolor: c.by_committee ? 'primary.main' : 'grey.500' }}>{initials(c.author)}</Avatar>
                  <Box sx={{ flex: 1, p: 1.5, borderRadius: 2, bgcolor: c.is_internal ? alpha('#ffb300', 0.12) : c.by_committee ? alpha('#3949ab', 0.06) : 'background.default' }}>
                    <Typography variant="caption" color="text.secondary">
                      <b>{c.author}</b>{c.by_committee ? ' · Committee' : ''}{c.is_internal ? ' · internal note' : ''} · {when(c.created_at)}
                      {c.status_change ? ` · marked ${pretty(c.status_change)}` : ''}
                    </Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{c.body}</Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Box>

          <Box sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider' }}>
            <TextField fullWidth multiline minRows={2} placeholder={mode === 'admin' ? 'Reply to the resident or add a note…' : 'Add a message…'}
              value={msg} onChange={(e) => setMsg(e.target.value)} />
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
              {mode === 'admin' && <FormControlLabel control={<Checkbox size="small" checked={internal} onChange={(e) => setInternal(e.target.checked)} />} label={<Typography variant="body2">Internal note (committee only)</Typography>} />}
              <Box sx={{ flex: 1 }} />
              {mode === 'member' && open && <Button color="inherit" onClick={() => { if (window.confirm('Close this ticket? Use this if the issue is sorted.')) close.mutate(); }}>Close ticket</Button>}
              {mode === 'admin' && open && d.status !== 'RESOLVED' && (
                <Button color="success" variant="outlined" disabled={update.isPending} onClick={() => update.mutate({ status: 'RESOLVED', comment: msg || undefined, internal })}>Resolve</Button>
              )}
              <Button variant="contained" disabled={!msg.trim() || comment.isPending} onClick={() => comment.mutate()}>Send</Button>
            </Stack>
          </Box>
        </Stack>
      )}
    </Drawer>
  );
}
