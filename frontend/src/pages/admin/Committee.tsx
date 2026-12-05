import { Alert, Box, Button, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import PersonRemoveRoundedIcon from '@mui/icons-material/PersonRemoveRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, Row } from '../../api';
import { MANAGER_ROLES, ROLE_HELP, ROLE_LABEL, hasRole, useAuth } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { MiniStat, NameAvatar, StatGrid, StatusPill } from '../../components/ui';

const TITLES = ['Chairman', 'Vice Chairman', 'Secretary', 'Joint Secretary', 'Treasurer', 'Joint Treasurer', 'Committee Member', 'Co-opted Member'];
const ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'COMMITTEE'];
const TITLE_COLOR: Record<string, string> = { Chairman: '#c2185b', 'Vice Chairman': '#ad1457', Secretary: '#1565c0', 'Joint Secretary': '#1976d2', Treasurer: '#00897b', 'Joint Treasurer': '#26a69a' };

export default function Committee() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canManage = hasRole(session, MANAGER_ROLES);
  const q = useQuery({ queryKey: ['committee'], queryFn: () => api.get<Row[]>('/admin/committee').then((r) => r.data) });
  const [editId, setEditId] = useState<number | null>(null);
  const [ed, setEd] = useState({ title: '', role: '' });
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', phone: '', title: 'Committee Member', role: 'COMMITTEE' });
  const [creds, setCreds] = useState<Row | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['committee'] }); qc.invalidateQueries({ queryKey: ['users'] }); };
  const save = useMutation({
    mutationFn: (id: number) => api.put(`/admin/committee/${id}`, ed),
    onSuccess: () => { toast.ok('Updated'); setEditId(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const create = useMutation({
    mutationFn: () => api.post<Row>('/admin/committee', f).then((r) => r.data),
    onSuccess: (d) => { setAdd(false); if (d.temporaryPassword) setCreds({ email: f.email, ...d }); else toast.ok('Added to the committee'); setF({ fullName: '', email: '', phone: '', title: 'Committee Member', role: 'COMMITTEE' }); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.delete<Row>(`/admin/committee/${id}`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(d.keptMemberAccess ? 'Removed from committee — keeps resident access to their own unit' : 'Removed from committee and login disabled'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const rows = q.data ?? [];
  const office = (t: string) => rows.find((r) => r.title === t)?.full_name ?? '—';

  return (
    <>
      <PageHeader title="Managing committee" subtitle="Office bearers and committee members, their positions and what they can do in the app"
        actions={canManage && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdd(true)}>Add committee member</Button>} />
      <StatGrid>
        <MiniStat label="Chairman" value={<Typography sx={{ fontWeight: 800, fontSize: 16 }} noWrap>{office('Chairman')}</Typography>} color="#c2185b" icon={<StarRoundedIcon />} />
        <MiniStat label="Secretary" value={<Typography sx={{ fontWeight: 800, fontSize: 16 }} noWrap>{office('Secretary')}</Typography>} color="#1565c0" icon={<StarRoundedIcon />} />
        <MiniStat label="Treasurer" value={<Typography sx={{ fontWeight: 800, fontSize: 16 }} noWrap>{office('Treasurer')}</Typography>} color="#00897b" icon={<StarRoundedIcon />} />
        <MiniStat label="Members" value={rows.length} color="#5e35b1" icon={<GroupsRoundedIcon />} sub="On the committee" />
      </StatGrid>
      {!canManage && <Alert severity="info" sx={{ mb: 2 }}>Only a Super admin or Admin can add, remove or change committee members.</Alert>}
      <DataTable rows={q.data} empty="No committee members yet." accent={(r) => TITLE_COLOR[r.title] ?? '#7e57c2'}
        columns={[
          { key: 'title', label: 'Title', width: 210, render: (r) => (editId === r.id
            ? <TextField select size="small" value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} sx={{ minWidth: 180 }}>
                {[...new Set([...TITLES, r.title].filter(Boolean))].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </TextField>
            : <Typography variant="body2" fontWeight={800} sx={{ color: TITLE_COLOR[r.title] ?? 'text.primary' }}>{r.title || '—'}</Typography>) },
          { key: 'full_name', label: 'Name', render: (r) => (
            <Stack direction="row" spacing={1.25} alignItems="center">
              <NameAvatar name={r.full_name} />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700}>{r.full_name}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: { md: 'none' } }}>{r.email}</Typography>
              </Box>
            </Stack>) },
          { key: 'role', label: 'Role position (app access)', render: (r) => (editId === r.id
            ? <TextField select size="small" value={ed.role} onChange={(e) => setEd({ ...ed, role: e.target.value })} sx={{ minWidth: 200 }} helperText={ROLE_HELP[ed.role]}>
                {ROLES.map((x) => <MenuItem key={x} value={x}>{ROLE_LABEL[x]}</MenuItem>)}
              </TextField>
            : <Tooltip title={ROLE_HELP[r.role] ?? ''}><span><StatusPill status={r.role === 'SUPER_ADMIN' ? 'PROFORMA' : r.role === 'COMMITTEE' ? 'CLOSED' : 'PARTIAL'} label={ROLE_LABEL[r.role] ?? r.role} /></span></Tooltip>) },
          { key: 'email', label: 'Email', hide: 'xl' },
          { key: 'units', label: 'Unit', hide: 'sm', render: (r) => r.units ?? <Typography variant="caption" color="text.secondary">—</Typography> },
          { key: 'last_login_at', label: 'Last login', hide: 'xl', render: (r) => (r.last_login_at ? dateStr(r.last_login_at) : <Typography variant="caption" color="text.secondary">Never</Typography>) },
          { key: 'act', label: 'Options', align: 'right', render: (r) => (!canManage ? null : editId === r.id ? (
            <Stack direction="row" spacing={0.5} justifyContent="flex-end">
              <Tooltip title="Save"><IconButton color="primary" onClick={() => save.mutate(r.id)} disabled={save.isPending}><CheckRoundedIcon /></IconButton></Tooltip>
              <Tooltip title="Cancel"><IconButton onClick={() => setEditId(null)}><CloseRoundedIcon /></IconButton></Tooltip>
            </Stack>
          ) : (
            <Stack direction="row" spacing={0.5} justifyContent="flex-end">
              <Tooltip title="Edit title / role"><IconButton onClick={() => { setEditId(r.id); setEd({ title: r.title ?? 'Committee Member', role: r.role }); }}><EditRoundedIcon fontSize="small" /></IconButton></Tooltip>
              <Tooltip title="Remove from committee"><IconButton color="error" onClick={() => { if (window.confirm(`Remove ${r.full_name} from the managing committee?`)) remove.mutate(r.id); }}><PersonRemoveRoundedIcon fontSize="small" /></IconButton></Tooltip>
            </Stack>)) },
        ]} />

      <FormDialog open={add} title="Add committee member" onClose={() => setAdd(false)} onSubmit={() => create.mutate()} busy={create.isPending} submitLabel="Add">
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="E-mail (login)" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required helperText="If they are a resident with this e-mail, their login is linked to their unit." />
        <TextField label="Mobile (optional)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <TextField select label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })}>
          {TITLES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
        </TextField>
        <TextField select label="Role position (app access)" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} helperText={ROLE_HELP[f.role]}>
          {ROLES.map((x) => <MenuItem key={x} value={x}>{ROLE_LABEL[x]}</MenuItem>)}
        </TextField>
      </FormDialog>
      <FormDialog open={!!creds} title="Login created" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <Alert severity="success">Share these sign-in details privately. They should change the password after first sign-in.</Alert>
        <Typography>E-mail: <b>{creds?.email}</b></Typography>
        <Typography>Temporary password: <b>{creds?.temporaryPassword}</b></Typography>
      </FormDialog>
    </>
  );
}
