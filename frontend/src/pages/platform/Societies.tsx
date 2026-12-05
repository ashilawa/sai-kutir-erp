import { Alert, Button, Chip, MenuItem, TextField } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, Row } from '../../api';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

const blank = { name: '', city: '', state: '', registrationNo: '', planCode: 'TRIAL', adminName: '', adminEmail: '', adminPassword: '' };

export default function Societies() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [result, setResult] = useState<Row | null>(null);

  const list = useQuery({ queryKey: ['platform-societies'], queryFn: () => api.get<Row[]>('/platform/societies').then((r) => r.data) });
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get<Row[]>('/platform/plans').then((r) => r.data) });

  const create = useMutation({
    mutationFn: () => api.post<Row>('/platform/societies', { ...f, adminPassword: f.adminPassword || null }).then((r) => r.data),
    onSuccess: (d) => { setOpen(false); setResult(d); setF(blank); qc.invalidateQueries({ queryKey: ['platform-societies'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const setStatus = useMutation({
    mutationFn: (x: { id: number; status: string }) => api.put(`/platform/societies/${x.id}/status`, { status: x.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform-societies'] }),
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader title="Societies" subtitle="Customers on this platform" actions={<Button variant="contained" onClick={() => setOpen(true)}>Onboard society</Button>} />
      <DataTable rows={list.data}
        columns={[
          { key: 'name', label: 'Society' },
          { key: 'city', label: 'City' },
          { key: 'plan', label: 'Plan' },
          { key: 'users', label: 'Users', align: 'right' },
          { key: 'created_at', label: 'Since', render: (r) => dateStr(r.created_at) },
          { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'ACTIVE' ? 'success' : 'warning'} /> },
          { key: 'act', label: '', render: (r) => (
            r.status === 'ACTIVE'
              ? <Button size="small" color="warning" onClick={() => { if (window.confirm(`Suspend ${r.name}? Their users will be locked out immediately.`)) setStatus.mutate({ id: r.id, status: 'SUSPENDED' }); }}>Suspend</Button>
              : <Button size="small" onClick={() => setStatus.mutate({ id: r.id, status: 'ACTIVE' })}>Activate</Button>) },
        ]} />
      <FormDialog open={open} title="Onboard a society" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending} submitLabel="Create">
        <TextField label="Society name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <TextField label="Registration no" value={f.registrationNo} onChange={(e) => setF({ ...f, registrationNo: e.target.value })} />
        <TextField label="City" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        <TextField label="State" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} />
        <TextField select label="Plan" value={f.planCode} onChange={(e) => setF({ ...f, planCode: e.target.value })}>
          {plans.data?.map((p) => <MenuItem key={p.code} value={p.code}>{p.name}</MenuItem>)}
        </TextField>
        <TextField label="Chairman / admin name" value={f.adminName} onChange={(e) => setF({ ...f, adminName: e.target.value })} required />
        <TextField label="Admin email" type="email" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} required />
        <TextField label="Initial password (leave blank to generate)" value={f.adminPassword} onChange={(e) => setF({ ...f, adminPassword: e.target.value })} />
      </FormDialog>
      <FormDialog open={!!result} title="Society created" onClose={() => setResult(null)} onSubmit={() => setResult(null)} submitLabel="Done">
        <Alert severity="success">Default chart of accounts, charge heads and the financial year were set up.</Alert>
        <div>Admin login: <b>{result?.adminEmail}</b></div>
        {result?.temporaryPassword ? <div>Temporary password (shown once): <b>{result.temporaryPassword}</b></div> : <div>This person already had a login and keeps their password.</div>}
      </FormDialog>
    </>
  );
}
