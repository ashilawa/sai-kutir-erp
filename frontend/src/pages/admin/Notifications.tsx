import { Alert, Box, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../../api';
import { WRITE_ROLES, hasRole, useAuth } from '../../auth';
import { useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { when } from '../../components/TicketThread';
import DueAlertSettings from '../../components/DueAlertSettings';

const COLOR: Record<string, 'success' | 'warning' | 'error' | 'default' | 'info'> = { SENT: 'success', QUEUED: 'info', SENDING: 'info', FAILED: 'error', NOT_CONFIGURED: 'warning', CANCELLED: 'default' };

/** Settings → Notifications: what this society sent by e-mail / SMS, delivery status, and retry. */
export default function Notifications() {
  const toast = useToast();
  const canRetry = hasRole(useAuth().session, WRITE_ROLES);
  const [f, setF] = useState({ status: 'ALL', channel: 'ALL', category: 'ALL' });
  const status = useQuery({ queryKey: ['notify-status'], queryFn: () => api.get<Row>('/admin/notifications/status').then((r) => r.data) });
  const log = useQuery({ queryKey: ['notify-log', f], queryFn: () => api.get<Row[]>('/admin/notifications', { params: f }).then((r) => r.data), refetchInterval: 15000 });
  const retry = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/notifications/${id}/retry`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.requeued} message(s) queued again`); log.refetch(); status.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const s = status.data;
  const on = (b: unknown) => (b ? 'on' : 'off');
  return (
    <Stack spacing={2}>
      <DueAlertSettings />
      {s && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 1.5 }}>
          <Alert severity={s.emailReady ? 'success' : 'warning'} icon={false}>
            <b>E-mail</b> — {s.emailReady ? (s.devLog ? 'development log (not really sent)' : 'ready') : 'not configured on the platform'}
          </Alert>
          <Alert severity={s.sms_enabled && s.smsReady ? 'success' : 'info'} icon={false}>
            <b>SMS alerts</b> — {s.sms_enabled ? (s.smsReady ? `on (${s.smsProvider})` : 'on, but no gateway') : 'off for this society'}
          </Alert>
          <Alert severity="info" icon={false}>
            <b>Sign-in</b> — password {on(s.login_password)} · e-mail OTP {on(s.login_email_otp)} · SMS OTP {on(s.login_sms_otp)}
          </Alert>
        </Box>
      )}
      <Typography variant="body2" color="text.secondary">
        Every bill e-mail, reminder, notice and SMS goes through one shared queue and is retried automatically (after 1, 5 and 30 minutes).
        Sign-in methods, online registration and SMS are switched on per society by the platform administrator.
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <TextField select size="small" label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} sx={{ minWidth: 160 }}>
          {['ALL', 'QUEUED', 'SENT', 'FAILED', 'NOT_CONFIGURED', 'CANCELLED'].map((v) => <MenuItem key={v} value={v}>{v === 'ALL' ? 'All' : v.replace('_', ' ').toLowerCase()}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Channel" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} sx={{ minWidth: 130 }}>
          {['ALL', 'EMAIL', 'SMS'].map((v) => <MenuItem key={v} value={v}>{v === 'ALL' ? 'All' : v === 'EMAIL' ? 'E-mail' : 'SMS'}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Type" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} sx={{ minWidth: 150 }}>
          {['ALL', 'BILL', 'REMINDER', 'NOTICE', 'APPROVAL', 'OTHER'].map((v) => <MenuItem key={v} value={v}>{v === 'ALL' ? 'All' : v.toLowerCase()}</MenuItem>)}
        </TextField>
        <Box sx={{ flex: 1 }} />
        {canRetry && <Button onClick={() => retry.mutate(0)} disabled={retry.isPending}>Retry all failed</Button>}
      </Stack>
      <DataTable dense pageSize={25} rows={log.data ?? []} empty="Nothing sent yet."
        columns={[
          { key: 'created_at', label: 'Queued', render: (r) => when(r.created_at) },
          { key: 'channel', label: 'Channel', render: (r) => (r.channel === 'EMAIL' ? 'E-mail' : 'SMS') },
          { key: 'category', label: 'Type', render: (r) => String(r.category).toLowerCase() },
          { key: 'recipient', label: 'To' },
          { key: 'subject', label: 'Subject', hide: 'md', render: (r) => r.subject ?? '—' },
          { key: 'status', label: 'Status', render: (r) => <Chip size="small" color={COLOR[r.status] ?? 'default'} label={String(r.status).replace('_', ' ').toLowerCase()} title={r.last_error ?? ''} /> },
          { key: 'sent_at', label: 'Delivered', hide: 'md', render: (r) => (r.sent_at ? when(r.sent_at) : r.last_error ? <Typography variant="caption" color="error">{r.last_error}</Typography> : '—') },
          { key: 'act', label: '', align: 'right', render: (r) => (canRetry && ['FAILED', 'NOT_CONFIGURED'].includes(r.status) ? <Button size="small" onClick={() => retry.mutate(r.id)}>Retry</Button> : null) },
        ]} />
    </Stack>
  );
}
