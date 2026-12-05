import { Button, Chip, MenuItem, Stack, TextField, Tooltip } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function Members() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', phone: '', email: '', propertyId: '', relation: 'OWNER' });
  const [edit, setEdit] = useState<Row | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [creds, setCreds] = useState<{ email: string; password: string | null } | null>(null);

  const members = useQuery({ queryKey: ['members'], queryFn: () => api.get<Row[]>('/admin/members').then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: open });

  const create = useMutation({
    mutationFn: () => api.post('/admin/members', { ...f, propertyId: f.propertyId ? Number(f.propertyId) : null, primary: true }),
    onSuccess: () => { toast.ok('Member added'); setOpen(false); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: () => api.put(`/admin/members/${edit!.id}`, { fullName: edit!.full_name, phone: edit!.phone, email: edit!.email }),
    onSuccess: () => { toast.ok('Member updated'); setEdit(null); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const missing = (members.data ?? []).filter((m) => m.missing_contact).length;
  const login = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/members/${id}/login`).then((r) => r.data),
    onSuccess: (d) => { setCreds({ email: d.email, password: d.temporaryPassword }); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader title="Members" subtitle="Owners, co-owners and family members with access" actions={canWrite ? <Button variant="contained" onClick={() => setOpen(true)}>Add member</Button> : undefined} />
      {missing > 0 && (
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <Chip color="warning" variant={onlyMissing ? 'filled' : 'outlined'} onClick={() => setOnlyMissing(!onlyMissing)}
            label={`${missing} member(s) missing mobile or email — ${onlyMissing ? 'show all' : 'show only these'}`} />
        </Stack>
      )}
      <DataTable rows={members.data ? members.data.filter((m) => !onlyMissing || m.missing_contact) : undefined}
        columns={[
          { key: 'full_name', label: 'Name', render: (r) => <span>{r.full_name}{r.missing_contact ? <Tooltip title="Mobile and email are required for portal access"><Chip size="small" color="warning" label="Contact missing" sx={{ ml: 1 }} /></Tooltip> : null}</span> },
          { key: 'units', label: 'Units' },
          { key: 'phone', label: 'Phone' },
          { key: 'email', label: 'Email' },
          { key: 'has_login', label: 'Portal access', render: (r) => (r.has_login ? <Chip size="small" color="success" label="Active" />
            : canWrite && !r.missing_contact ? <Button size="small" onClick={() => login.mutate(r.id)}>Create login</Button> : '') },
          { key: 'act', label: '', align: 'right', render: (r) => (canWrite ? <Button size="small" onClick={() => setEdit({ ...r, phone: r.phone ?? '', email: r.email ?? '' })}>Edit</Button> : null) },
        ]} />
      <FormDialog open={open} title="Add member" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Mobile number" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
        <TextField label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <TextField select label="Unit (optional)" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
          <MenuItem value="">None</MenuItem>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
        </TextField>
        <TextField select label="Relation" value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })}>
          {[['OWNER', 'Owner'], ['CO_OWNER', 'Co-owner'], ['FAMILY', 'Family member']].map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </FormDialog>
      {edit && (
        <FormDialog open title="Edit member" onClose={() => setEdit(null)} onSubmit={() => update.mutate()} busy={update.isPending}>
          <TextField label="Full name" value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} required />
          <TextField label="Mobile number" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
          <TextField label="Email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
        </FormDialog>
      )}
      <FormDialog open={!!creds} title="Login created" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <div>Email: <b>{creds?.email}</b></div>
        {creds?.password
          ? <div>Temporary password (shown once — share it securely): <b>{creds.password}</b></div>
          : <div>This person already had an account; they can sign in with their existing password.</div>}
      </FormDialog>
    </>
  );
}
