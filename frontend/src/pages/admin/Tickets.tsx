import { Box, Button, Checkbox, Chip, FormControlLabel, InputAdornment, MenuItem, Stack, Tab, Tabs, TextField, Typography, alpha } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, errMsg, Row } from '../../api';
import { FormDialog, PageHeader, StatCard, StatusChip, pretty, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import TicketThread, { PRIORITY_COLOR, when } from '../../components/TicketThread';

const FILTERS = [{ v: 'ACTIVE', l: 'Open' }, { v: 'RESOLVED', l: 'Resolved' }, { v: 'CLOSED', l: 'Closed' }, { v: '', l: 'All' }];

export default function Tickets() {
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const [filter, setFilter] = useState('ACTIVE');
  const [q, setQ] = useState('');
  const [raise, setRaise] = useState(false);
  const [f, setF] = useState({ propertyId: '', category: '', subject: '', description: '', priority: 'MEDIUM', commonArea: true });

  const list = useQuery({ queryKey: ['tickets', filter], queryFn: () => api.get<Row[]>('/admin/tickets', { params: { status: filter || undefined } }).then((r) => r.data) });
  const sum = useQuery({ queryKey: ['tickets-summary'], queryFn: () => api.get<Row>('/admin/tickets/summary').then((r) => r.data) });
  const meta = useQuery({ queryKey: ['ticket-meta'], queryFn: () => api.get<Row>('/admin/tickets/meta').then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: raise });
  const rows = useMemo(() => list.data?.filter((t) => `${t.ticket_no} ${t.subject} ${t.unit ?? ''} ${t.category} ${t.raised_by_name}`.toLowerCase().includes(q.toLowerCase())), [list.data, q]);

  const create = useMutation({
    mutationFn: () => api.post<Row>('/admin/tickets', {
      ...f, propertyId: !f.commonArea && f.propertyId ? Number(f.propertyId) : null,
    }).then((r) => r.data),
    onSuccess: (d) => {
      toast.ok(`Ticket ${d.ticketNo} created`); setRaise(false);
      setF({ propertyId: '', category: '', subject: '', description: '', priority: 'MEDIUM', commonArea: true });
      qc.invalidateQueries({ queryKey: ['tickets'] }); qc.invalidateQueries({ queryKey: ['tickets-summary'] });
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const s = sum.data ?? {};

  return (
    <>
      <PageHeader title="Help desk" subtitle="Complaints and requests raised by residents and the committee"
        actions={<Button variant="contained" onClick={() => setRaise(true)}>Raise a ticket</Button>} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 3 }}>
        <StatCard label="Open" value={String(s.open ?? 0)} sub={Number(s.urgent ?? 0) > 0 ? `${s.urgent} urgent` : undefined} icon={<ErrorOutlineRoundedIcon />} color={Number(s.urgent ?? 0) > 0 ? '#e53935' : undefined} />
        <StatCard label="In progress" value={String(s.in_progress ?? 0)} icon={<AutorenewRoundedIcon />} color="#1e88e5" />
        <StatCard label="On hold" value={String(s.on_hold ?? 0)} icon={<PauseCircleOutlineRoundedIcon />} color="#fb8c00" />
        <StatCard label="Resolved (30 days)" value={String(s.resolved_30d ?? 0)} icon={<TaskAltRoundedIcon />} color="#2e7d32" />
      </Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={filter} onChange={(_, v) => setFilter(v)}>{FILTERS.map((x) => <Tab key={x.v} value={x.v} label={x.l} />)}</Tabs>
        <Box sx={{ flex: 1 }} />
        <TextField size="small" placeholder="Search tickets" value={q} onChange={(e) => setQ(e.target.value)} sx={{ width: { xs: '100%', md: 300 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
      </Stack>
      <DataTable rows={rows} onRowClick={(t) => setParams({ open: String(t.id) })} empty="No tickets here."
        columns={[
          { key: 'ticket_no', label: '#', render: (t) => <Typography variant="body2" fontWeight={600}>{t.ticket_no}</Typography> },
          { key: 'subject', label: 'Subject', render: (t) => <Box sx={{ maxWidth: 360 }}><Typography variant="body2" fontWeight={600} noWrap>{t.subject}</Typography><Typography variant="caption" color="text.secondary">{t.category}{Number(t.comments) > 0 ? ` · ${t.comments} message${Number(t.comments) > 1 ? 's' : ''}` : ''}</Typography></Box> },
          { key: 'unit', label: 'Unit', render: (t) => t.unit ?? (t.is_common_area ? 'Common area' : '—') },
          { key: 'raised_by_name', label: 'Raised by' },
          { key: 'priority', label: 'Priority', render: (t) => <Chip size="small" label={pretty(t.priority)} sx={{ bgcolor: alpha(PRIORITY_COLOR[t.priority] ?? '#999', 0.12), color: PRIORITY_COLOR[t.priority], fontWeight: 600 }} /> },
          { key: 'status', label: 'Status', render: (t) => <StatusChip status={t.status} /> },
          { key: 'assigned_to', label: 'Assigned' },
          { key: 'updated_at', label: 'Updated', render: (t) => when(t.updated_at) },
        ]} />

      {openId && <TicketThread id={Number(openId)} mode="admin" onClose={() => setParams({})} />}

      <FormDialog open={raise} title="Raise a ticket" onClose={() => setRaise(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField select label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} required>
          {(meta.data?.categories ?? []).map((c: string) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
        <TextField label="Subject" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required />
        <TextField label="Details" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} multiline minRows={3} required />
        <TextField select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
          {(meta.data?.priorities ?? []).map((c: string) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
        </TextField>
        <FormControlLabel control={<Checkbox checked={f.commonArea} onChange={(e) => setF({ ...f, commonArea: e.target.checked })} />} label="Common area (not a specific unit)" />
        {!f.commonArea && (
          <TextField select label="Unit" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
            {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
          </TextField>
        )}
      </FormDialog>
    </>
  );
}
