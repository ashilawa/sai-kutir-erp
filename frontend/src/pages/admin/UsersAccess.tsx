import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../../api';
import { MANAGER_ROLES, ROLE_HELP, ROLE_LABEL, hasRole, useAuth } from '../../auth';
import { FormDialog, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import RolesMatrix from '../../components/RolesMatrix';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';

const COMMITTEE = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'COMMITTEE', 'ACCOUNTANT', 'AUDITOR'];
const DESIGNATIONS = ['Chairman', 'Vice Chairman', 'Secretary', 'Joint Secretary', 'Treasurer', 'Committee Member', 'Manager', 'Accountant', 'Auditor'];

/** Committee logins and access roles. Only Super admin / Admin can change roles; only Super admin can touch Super admin. */
export default function UsersAccess() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canManage = hasRole(session, MANAGER_ROLES);
  const isSuper = session?.role === 'SUPER_ADMIN';
  const [show, setShow] = useState<'COMMITTEE' | 'MEMBER'>('COMMITTEE');
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', phone: '', role: 'ACCOUNTANT', designation: '', password: '' });
  const [edit, setEdit] = useState<Row | null>(null);
  const [creds, setCreds] = useState<Row | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<Row[]>('/admin/users').then((r) => r.data) });
  const rows = (users.data ?? []).filter((u) => (show === 'MEMBER' ? u.role === 'MEMBER' : u.role !== 'MEMBER'));
  const assignable = COMMITTEE.filter((r) => isSuper || r !== 'SUPER_ADMIN');

  const create = useMutation({
    mutationFn: () => api.post<Row>('/admin/users', { ...f, designation: f.designation || null }).then((r) => r.data),
    onSuccess: (d) => { setAdd(false); setCreds({ email: f.email, ...d }); qc.invalidateQueries({ queryKey: ['users'] }); setF({ fullName: '', email: '', phone: '', role: 'ACCOUNTANT', designation: '', password: '' }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: (p: Row) => api.put(`/admin/users/${p.id}`, p.body),
    onSuccess: () => { toast.ok('Access updated'); setEdit(null); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const locked = (u: Row) => !canManage || (u.role === 'SUPER_ADMIN' && !isSuper);

  return (
    <>
      <Accordion disableGutters variant="outlined" sx={{ mb: 2, borderRadius: 2, '&:before': { display: 'none' } }}>
        <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
          <Box><Typography fontWeight={700}>Roles &amp; responsibilities — who can do what</Typography>
            <Typography variant="caption" color="text.secondary">Super admin · Admin · Chairman · Secretary · Treasurer · Accountant · Auditor · Committee member · Member</Typography></Box>
        </AccordionSummary>
        <AccordionDetails><RolesMatrix /></AccordionDetails>
      </Accordion>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }} alignItems="center">
        <Chip label="Committee & staff" color={show === 'COMMITTEE' ? 'primary' : 'default'} onClick={() => setShow('COMMITTEE')} />
        <Chip label="Resident logins" color={show === 'MEMBER' ? 'primary' : 'default'} onClick={() => setShow('MEMBER')} />
        <Box sx={{ flex: 1 }} />
        {canManage && <Button variant="contained" onClick={() => setAdd(true)}>Add committee / staff login</Button>}
      </Stack>
      <DataTable rows={users.data ? rows : undefined} dense
        columns={[
          { key: 'full_name', label: 'Name', render: (u) => <Box><Typography variant="body2" fontWeight={600}>{u.full_name}</Typography><Typography variant="caption" color="text.secondary">{u.email}{u.phone ? ` · ${u.phone}` : ''}</Typography></Box> },
          { key: 'role', label: 'Access', render: (u) => <Chip size="small" color={u.role === 'SUPER_ADMIN' ? 'secondary' : u.role === 'MEMBER' ? 'default' : 'primary'} variant={u.role === 'SUPER_ADMIN' ? 'filled' : 'outlined'} label={ROLE_LABEL[u.role] ?? u.role} /> },
          { key: 'designation', label: 'Designation' },
          { key: 'units', label: 'Units' },
          { key: 'is_active', label: 'Status', render: (u) => <Chip size="small" label={u.is_active ? 'Active' : 'Disabled'} color={u.is_active ? 'success' : 'default'} /> },
          { key: 'act', label: '', align: 'right', render: (u) => (locked(u) ? null : <Button size="small" onClick={() => setEdit({ ...u, newRole: u.role, newDesignation: u.designation ?? '' })}>Change</Button>) },
        ]} />

      <FormDialog open={add} title="Add committee / staff login" onClose={() => setAdd(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Mobile number" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
        <TextField label="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <TextField select label="Access role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} helperText={ROLE_HELP[f.role]}>
          {assignable.map((r) => <MenuItem key={r} value={r}>{ROLE_LABEL[r]}</MenuItem>)}
        </TextField>
        <TextField select label="Designation (shown on screens)" value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })}>
          <MenuItem value="">—</MenuItem>
          {DESIGNATIONS.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
        </TextField>
        <TextField label="Initial password (blank = generate)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </FormDialog>

      {edit && (
        <FormDialog open title={`Access — ${edit.full_name}`} onClose={() => setEdit(null)} busy={update.isPending}
          onSubmit={() => update.mutate({ id: edit.id, body: { role: edit.newRole, designation: edit.newDesignation } })}>
          <TextField select label="Access role" value={edit.newRole} onChange={(e) => setEdit({ ...edit, newRole: e.target.value })} helperText={ROLE_HELP[edit.newRole]}>
            {[...assignable, 'MEMBER'].map((r) => <MenuItem key={r} value={r}>{ROLE_LABEL[r]}</MenuItem>)}
          </TextField>
          <TextField select label="Designation" value={edit.newDesignation} onChange={(e) => setEdit({ ...edit, newDesignation: e.target.value })}>
            <MenuItem value="">—</MenuItem>
            {DESIGNATIONS.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
          </TextField>
          {edit.id !== session?.user.id && (
            <Button color={edit.is_active ? 'error' : 'success'} variant="outlined" sx={{ alignSelf: 'flex-start' }}
              onClick={() => update.mutate({ id: edit.id, body: { active: !edit.is_active } })}>
              {edit.is_active ? 'Disable this login' : 'Enable this login'}
            </Button>
          )}
        </FormDialog>
      )}
      <FormDialog open={!!creds} title="Login added" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <Typography>Email: <b>{creds?.email}</b> (they can also sign in with their mobile)</Typography>
        {creds?.temporaryPassword
          ? <Typography>Temporary password (shown once): <b>{creds.temporaryPassword}</b></Typography>
          : <Typography>This person already had a login and keeps their password.</Typography>}
      </FormDialog>
    </>
  );
}
