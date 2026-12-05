import { Button, Chip, MenuItem, TextField } from '@mui/material';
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
  const [creds, setCreds] = useState<{ email: string; password: string | null } | null>(null);

  const members = useQuery({ queryKey: ['members'], queryFn: () => api.get<Row[]>('/admin/members').then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: open });

  const create = useMutation({
    mutationFn: () => api.post('/admin/members', { ...f, propertyId: f.propertyId ? Number(f.propertyId) : null, primary: true }),
    onSuccess: () => { toast.ok('Member added'); setOpen(false); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const login = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/members/${id}/login`).then((r) => r.data),
    onSuccess: (d) => { setCreds({ email: d.email, password: d.temporaryPassword }); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader title="Members" subtitle="Owners and tenants" actions={canWrite ? <Button variant="contained" onClick={() => setOpen(true)}>Add member</Button> : undefined} />
      <DataTable rows={members.data}
        columns={[
          { key: 'full_name', label: 'Name' },
          { key: 'units', label: 'Units' },
          { key: 'phone', label: 'Phone' },
          { key: 'email', label: 'Email' },
          { key: 'has_login', label: 'Portal access', render: (r) => (r.has_login ? <Chip size="small" color="success" label="Active" />
            : canWrite ? <Button size="small" onClick={() => login.mutate(r.id)}>Create login</Button> : '') },
        ]} />
      <FormDialog open={open} title="Add member" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <TextField label="Email (needed for portal login)" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <TextField select label="Unit (optional)" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
          <MenuItem value="">None</MenuItem>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
        </TextField>
        <TextField select label="Relation" value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })}>
          {['OWNER', 'CO_OWNER', 'TENANT', 'FAMILY'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
      </FormDialog>
      <FormDialog open={!!creds} title="Login created" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <div>Email: <b>{creds?.email}</b></div>
        {creds?.password
          ? <div>Temporary password (shown once — share it securely): <b>{creds.password}</b></div>
          : <div>This person already had an account; they can sign in with their existing password.</div>}
      </FormDialog>
    </>
  );
}
