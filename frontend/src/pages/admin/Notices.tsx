import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api, dateStr, errMsg, Row } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, StatusChip, pretty, useToast } from '../../components/common';

export const CATEGORY_COLORS: Record<string, string> = {
  GENERAL: '#546e7a', MEETING: '#3949ab', MAINTENANCE: '#00897b', FINANCE: '#2e7d32', EVENT: '#8e24aa', EMERGENCY: '#e53935', RULES: '#f57c00',
};
export function CategoryChip({ c }: { c: string }) {
  return <Chip size="small" label={pretty(c)} sx={{ bgcolor: `${CATEGORY_COLORS[c] ?? '#546e7a'}1f`, color: CATEGORY_COLORS[c] ?? '#546e7a', fontWeight: 600 }} />;
}

const blank = { id: 0, title: '', body: '', category: 'GENERAL', audience: 'ALL', audienceValue: '', pinned: false, expiresOn: '', sendEmail: false };

export default function Notices() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [tab, setTab] = useState('PUBLISHED');
  const [f, setF] = useState<typeof blank | null>(null);
  const { data } = useQuery({ queryKey: ['notices'], queryFn: () => api.get<Row>('/admin/notices').then((r) => r.data) });
  const wings = useQuery({ queryKey: ['wings', '/admin'], queryFn: () => api.get<Row[]>('/admin/wings').then((r) => r.data) });
  const types = useQuery({ queryKey: ['unit-types', '/admin'], queryFn: () => api.get<Row[]>('/admin/unit-types').then((r) => r.data) });
  const notices = useMemo(() => ((data?.notices ?? []) as Row[]).filter((n) => n.status === tab), [data, tab]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['notices'] }); };
  const emailReady = !!data?.emailConfigured && !!data?.emailEnabled;

  const save = useMutation({
    mutationFn: (publish: boolean) => {
      const body = { ...f!, expiresOn: f!.expiresOn || null, audienceValue: f!.audience === 'ALL' ? null : f!.audienceValue, publish };
      return (f!.id ? api.put<Row>(`/admin/notices/${f!.id}`, body) : api.post<Row>('/admin/notices', body)).then((r) => r.data);
    },
    onSuccess: (d, publish) => {
      toast.ok(publish ? `Notice published${d?.email ? ` · ${d.email}` : ''}` : 'Draft saved');
      setF(null); refresh(); if (publish) setTab('PUBLISHED'); else setTab('DRAFT');
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'publish' | 'archive' | 'delete' }) =>
      (action === 'delete' ? api.delete(`/admin/notices/${id}`) : api.post<Row>(`/admin/notices/${id}/${action}`)).then((r) => r.data),
    onSuccess: (d, v) => { toast.ok(v.action === 'publish' ? `Published${d?.email ? ` · ${d.email}` : ''}` : v.action === 'archive' ? 'Archived' : 'Deleted'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const audienceText = (n: Row) => (n.audience === 'WING' ? `Wing ${n.audience_value}` : n.audience === 'UNIT_TYPE'
    ? (types.data?.find((t) => t.code === n.audience_value)?.name ?? n.audience_value) : 'Everyone');
  const edit = (n: Row) => setF({ id: n.id, title: n.title, body: n.body, category: n.category, audience: n.audience, audienceValue: n.audience_value ?? '',
    pinned: n.is_pinned, expiresOn: n.expires_on ?? '', sendEmail: n.send_email });

  return (
    <>
      <PageHeader title="Notice board" subtitle="Publish circulars, AGM notices, maintenance work and events for residents"
        actions={canWrite ? <Button variant="contained" onClick={() => setF({ ...blank })}>New notice</Button> : undefined} />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="PUBLISHED" label="Published" /><Tab value="DRAFT" label="Drafts" /><Tab value="ARCHIVED" label="Archived" />
      </Tabs>
      {notices.length === 0 && <Typography color="text.secondary">Nothing here.</Typography>}
      <Stack spacing={2}>
        {notices.map((n) => (
          <Card key={n.id} sx={{ borderLeft: `4px solid ${CATEGORY_COLORS[n.category] ?? '#546e7a'}` }}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                {n.is_pinned && <PushPinRoundedIcon fontSize="small" color="primary" />}
                <Typography variant="h6" sx={{ flex: 1, minWidth: 200 }}>{n.title}</Typography>
                <CategoryChip c={n.category} />
                <Chip size="small" variant="outlined" label={audienceText(n)} />
                {n.status !== 'PUBLISHED' && <StatusChip status={n.status} />}
              </Stack>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 1.5 }}>{n.body}</Typography>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                  {n.published_at ? `Published ${dateStr(n.published_at)}` : `Created ${dateStr(n.created_at)}`}{n.author ? ` by ${n.author}` : ''}
                  {n.expires_on ? ` · shown until ${dateStr(n.expires_on)}` : ''}
                </Typography>
                {n.send_email && (
                  <Chip size="small" icon={<MailOutlineRoundedIcon />} variant="outlined"
                    color={n.email_status === 'SENT' ? 'success' : n.email_status === 'FAILED' || n.email_status === 'NOT_CONFIGURED' ? 'warning' : 'default'}
                    label={n.email_summary ?? (n.status === 'DRAFT' ? 'Will email on publish' : pretty(n.email_status ?? 'Email'))} />
                )}
                {canWrite && n.status === 'DRAFT' && (
                  <>
                    <Button size="small" onClick={() => edit(n)}>Edit</Button>
                    <Button size="small" color="error" onClick={() => { if (window.confirm('Delete this draft?')) act.mutate({ id: n.id, action: 'delete' }); }}>Delete</Button>
                    <Button size="small" variant="contained" onClick={() => act.mutate({ id: n.id, action: 'publish' })}>Publish</Button>
                  </>
                )}
                {canWrite && n.status === 'PUBLISHED' && (
                  <>
                    <Button size="small" onClick={() => edit(n)}>Edit</Button>
                    <Button size="small" onClick={() => act.mutate({ id: n.id, action: 'archive' })}>Archive</Button>
                  </>
                )}
                {canWrite && n.status === 'ARCHIVED' && <Button size="small" onClick={() => act.mutate({ id: n.id, action: 'publish' })}>Re-publish</Button>}
              </Stack>
            </CardContent>
          </Card>
        ))}
      </Stack>

      {f && (
        <FormDialog open title={f.id ? 'Edit notice' : 'New notice'} onClose={() => setF(null)} onSubmit={() => save.mutate(true)} busy={save.isPending}
          submitLabel={f.id && tab === 'PUBLISHED' ? 'Save' : 'Publish now'} maxWidth="md">
          <TextField label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required autoFocus />
          <TextField label="Notice" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} multiline minRows={6} required />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
            <TextField select label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {((data?.categories ?? []) as string[]).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
            <TextField select label="Who should see it" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value, audienceValue: '' })}>
              <MenuItem value="ALL">Everyone</MenuItem>
              {(wings.data?.length ?? 0) > 0 && <MenuItem value="WING">One wing</MenuItem>}
              <MenuItem value="UNIT_TYPE">One unit type</MenuItem>
            </TextField>
            {f.audience === 'WING' && (
              <TextField select label="Wing" value={f.audienceValue} onChange={(e) => setF({ ...f, audienceValue: e.target.value })}>
                {(wings.data ?? []).map((w) => <MenuItem key={w.id} value={w.name}>{w.name}</MenuItem>)}
              </TextField>
            )}
            {f.audience === 'UNIT_TYPE' && (
              <TextField select label="Unit type" value={f.audienceValue} onChange={(e) => setF({ ...f, audienceValue: e.target.value })}>
                {(types.data ?? []).map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>)}
              </TextField>
            )}
            {f.audience === 'ALL' && <TextField label="Show until (optional)" type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} InputLabelProps={{ shrink: true }} />}
          </Box>
          {f.audience !== 'ALL' && <TextField label="Show until (optional)" type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} InputLabelProps={{ shrink: true }} />}
          <FormControlLabel control={<Checkbox checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />} label="Pin to the top" />
          <FormControlLabel control={<Checkbox checked={f.sendEmail} onChange={(e) => setF({ ...f, sendEmail: e.target.checked })} />}
            label="Also email it to residents (optional)" />
          {f.sendEmail && !emailReady && (
            <Alert severity="warning">
              {!data?.emailEnabled ? 'Email notices are switched off — turn them on in Settings → Notices & branding.' : 'No mail server is configured yet.'} The notice will still be published on the app.
            </Alert>
          )}
          {!f.id && <Button onClick={() => save.mutate(false)} disabled={save.isPending} sx={{ alignSelf: 'flex-start' }}>Save as draft instead</Button>}
        </FormDialog>
      )}
    </>
  );
}
