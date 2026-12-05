import { Alert, Box, Button, Card, CardActionArea, CardContent, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../../api';
import { FormDialog, PageHeader, StatusChip, pretty, useToast } from '../../components/common';
import TicketThread, { when } from '../../components/TicketThread';

export default function MemberTickets() {
  const qc = useQueryClient();
  const toast = useToast();
  const [openId, setOpenId] = useState<number | null>(null);
  const [raise, setRaise] = useState(false);
  const [f, setF] = useState({ propertyId: '', category: '', subject: '', description: '', priority: 'MEDIUM', commonArea: false });
  const list = useQuery({ queryKey: ['tickets', 'mine'], queryFn: () => api.get<Row[]>('/member/tickets').then((r) => r.data) });
  const meta = useQuery({ queryKey: ['ticket-meta'], queryFn: () => api.get<Row>('/member/tickets/meta').then((r) => r.data) });
  const dash = useQuery({ queryKey: ['member-dashboard'], queryFn: () => api.get<Row>('/member/dashboard').then((r) => r.data) });
  const units = (dash.data?.properties ?? []) as Row[];

  const create = useMutation({
    mutationFn: () => api.post<Row>('/member/tickets', {
      ...f, propertyId: !f.commonArea ? Number(f.propertyId || units[0]?.id) || null : null,
    }).then((r) => r.data),
    onSuccess: (d) => {
      toast.ok(`Ticket ${d.ticketNo} raised — the committee has been notified`); setRaise(false);
      setF({ propertyId: '', category: '', subject: '', description: '', priority: 'MEDIUM', commonArea: false });
      qc.invalidateQueries({ queryKey: ['tickets'] });
    },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      <PageHeader title="My complaints" subtitle="Raise an issue with the society and follow its progress"
        actions={<Button variant="contained" onClick={() => setRaise(true)}>Raise a complaint</Button>} />
      {list.data?.length === 0 && <Alert severity="info">You haven't raised anything yet. Leaking pipe, lift not working, parking issue? Raise it here.</Alert>}
      <Stack spacing={1.5}>
        {(list.data ?? []).map((t) => (
          <Card key={t.id}>
            <CardActionArea onClick={() => setOpenId(t.id)}>
              <CardContent>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary">{t.ticket_no} · {t.category}{t.unit ? ` · ${t.unit}` : ''}</Typography>
                    <Typography fontWeight={650} noWrap>{t.subject}</Typography>
                    <Typography variant="caption" color="text.secondary">Raised {when(t.created_at)}{Number(t.comments) > 0 ? ` · ${t.comments} message${Number(t.comments) > 1 ? 's' : ''}` : ''}</Typography>
                  </Box>
                  <StatusChip status={t.status} />
                </Stack>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Stack>
      {openId && <TicketThread id={openId} mode="member" onClose={() => setOpenId(null)} />}
      <FormDialog open={raise} title="Raise a complaint" onClose={() => setRaise(false)} onSubmit={() => create.mutate()} busy={create.isPending} submitLabel="Submit">
        <TextField select label="What is it about?" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} required>
          {(meta.data?.categories ?? []).map((c: string) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
        <TextField label="Short title" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required placeholder="e.g. Water leaking from ceiling in bathroom" />
        <TextField label="Describe the issue" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} multiline minRows={4} required />
        <TextField select label="How urgent?" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
          {(meta.data?.priorities ?? []).map((c: string) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
        </TextField>
        <FormControlLabel control={<Checkbox checked={f.commonArea} onChange={(e) => setF({ ...f, commonArea: e.target.checked })} />} label="This is about a common area (lift, lobby, garden…)" />
        {!f.commonArea && units.length > 1 && (
          <TextField select label="Unit" value={f.propertyId || String(units[0]?.id ?? '')} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
            {units.map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.unit}</MenuItem>)}
          </TextField>
        )}
      </FormDialog>
    </Box>
  );
}
