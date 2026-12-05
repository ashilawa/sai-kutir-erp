import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errMsg, money, Row } from '../../api';
import { useAuth } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function Settings() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
        <Tab label="Society & GST" /><Tab label="Bank accounts" /><Tab label="Users" />
      </Tabs>
      {tab === 0 && <SocietySettings />}
      {tab === 1 && <Banks />}
      {tab === 2 && <Users />}
    </>
  );
}

function SocietySettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canEdit = ['CHAIRMAN', 'SECRETARY', 'TREASURER'].includes(session?.role ?? '');
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Row>('/admin/settings').then((r) => r.data) });
  const [f, setF] = useState<Row>({});
  useEffect(() => {
    const s = data?.settings;
    if (s) setF({
      gstRegistered: s.gst_registered, gstin: s.gstin ?? '', stateCode: s.state_code ?? '', gstMonthlyThreshold: s.gst_monthly_threshold,
      billPrefix: s.bill_prefix, receiptPrefix: s.receipt_prefix, dueDays: s.due_days, upiVpa: s.upi_vpa ?? '',
    });
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/settings', { ...f, gstMonthlyThreshold: Number(f.gstMonthlyThreshold), dueDays: Number(f.dueDays) }),
    onSuccess: () => { toast.ok('Settings saved'); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  if (!data) return <Typography>Loading…</Typography>;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Stack spacing={2} sx={{ maxWidth: 560 }}>
      <Card><CardContent>
        <Typography variant="subtitle1" fontWeight={600}>{data.society.name}</Typography>
        <Typography variant="body2" color="text.secondary">{[data.society.address, data.society.city, data.society.state].filter(Boolean).join(', ')}</Typography>
        <Typography variant="body2" sx={{ mt: 1 }}>Financial years: {(data.financialYears as Row[]).map((y) => y.label).join(', ')}</Typography>
      </CardContent></Card>
      <Card><CardContent>
        <Stack spacing={2}>
          <Alert severity="info">
            GST on society maintenance depends on turnover and the per-member monthly limit (commonly ₹7,500). Confirm the treatment with your CA before enabling.
          </Alert>
          <FormControlLabel control={<Checkbox checked={!!f.gstRegistered} disabled={!canEdit} onChange={(e) => setF({ ...f, gstRegistered: e.target.checked })} />} label="Society is GST registered" />
          <TextField label="GSTIN" value={f.gstin ?? ''} onChange={set('gstin')} disabled={!canEdit} />
          <TextField label="State code (e.g. 27)" value={f.stateCode ?? ''} onChange={set('stateCode')} disabled={!canEdit} />
          <TextField label="GST applies when a member's monthly charge exceeds (₹)" type="number" value={f.gstMonthlyThreshold ?? ''} onChange={set('gstMonthlyThreshold')} disabled={!canEdit} />
          <TextField label="Bill number prefix" value={f.billPrefix ?? ''} onChange={set('billPrefix')} disabled={!canEdit} />
          <TextField label="Receipt number prefix" value={f.receiptPrefix ?? ''} onChange={set('receiptPrefix')} disabled={!canEdit} />
          <TextField label="Days until due" type="number" value={f.dueDays ?? ''} onChange={set('dueDays')} disabled={!canEdit} />
          <TextField label="Society UPI ID (used if no bank account has one)" value={f.upiVpa ?? ''} onChange={set('upiVpa')} disabled={!canEdit} />
          {canEdit && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save settings</Button>}
        </Stack>
      </CardContent></Card>
    </Stack>
  );
}

function Banks() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canEdit = ['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT'].includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ displayName: '', bankName: '', accountNumber: '', ifsc: '', upiVpa: '' });
  const banks = useQuery({ queryKey: ['bank-accounts'], queryFn: () => api.get<Row[]>('/admin/bank-accounts').then((r) => r.data) });
  const add = useMutation({
    mutationFn: () => api.post('/admin/bank-accounts', f),
    onSuccess: () => { toast.ok('Bank account added'); setOpen(false); qc.invalidateQueries({ queryKey: ['bank-accounts'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      {canEdit && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>Add bank account</Button>}
      <DataTable rows={banks.data} empty="Add the society's bank account so receipts and payments can be booked."
        columns={[
          { key: 'display_name', label: 'Account' },
          { key: 'bank_name', label: 'Bank' },
          { key: 'upi_vpa', label: 'UPI ID' },
          { key: 'is_default', label: '', render: (r) => (r.is_default ? <Chip size="small" label="Default" /> : '') },
          { key: 'balance', label: 'Book balance', align: 'right', render: (r) => money(r.balance) },
        ]} />
      <FormDialog open={open} title="Add bank account" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending}>
        <TextField label="Display name (e.g. SBI Current A/c)" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required />
        <TextField label="Bank" value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />
        <TextField label="Account number" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value })} />
        <TextField label="IFSC" value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value })} />
        <TextField label="UPI ID (VPA) members pay to" value={f.upiVpa} onChange={(e) => setF({ ...f, upiVpa: e.target.value })} />
      </FormDialog>
    </>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canEdit = ['CHAIRMAN', 'SECRETARY'].includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', role: 'ACCOUNTANT', password: '' });
  const [creds, setCreds] = useState<Row | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<Row[]>('/admin/users').then((r) => r.data) });
  const add = useMutation({
    mutationFn: () => api.post<Row>('/admin/users', f).then((r) => r.data),
    onSuccess: (d) => { setOpen(false); setCreds({ email: f.email, ...d }); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const toggle = useMutation({
    mutationFn: (u: Row) => api.put(`/admin/users/${u.id}/active`, null, { params: { value: !u.is_active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      {canEdit && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>Add user</Button>}
      <DataTable rows={users.data} dense
        columns={[
          { key: 'full_name', label: 'Name' },
          { key: 'email', label: 'Email' },
          { key: 'role', label: 'Role' },
          { key: 'is_active', label: 'Status', render: (r) => <Chip size="small" label={r.is_active ? 'Active' : 'Disabled'} color={r.is_active ? 'success' : 'default'} /> },
          { key: 'act', label: '', render: (r) => (canEdit ? <Button size="small" onClick={() => toggle.mutate(r)}>{r.is_active ? 'Disable' : 'Enable'}</Button> : null) },
        ]} />
      <FormDialog open={open} title="Add user" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <TextField select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          {['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT', 'AUDITOR'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
        <TextField label="Initial password (optional, 8+ chars)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </FormDialog>
      <FormDialog open={!!creds} title="User added" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <Box>Email: <b>{creds?.email}</b></Box>
        {creds?.temporaryPassword
          ? <Box>Temporary password (shown once): <b>{creds.temporaryPassword}</b></Box>
          : <Box>This person already had an account and can use their existing password.</Box>}
      </FormDialog>
    </>
  );
}
