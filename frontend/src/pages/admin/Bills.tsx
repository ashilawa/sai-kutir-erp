import { Button, Chip, MenuItem, Stack, TextField } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function Bills() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [status, setStatus] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ propertyId: '', billDate: today(), dueDate: today(), chargeHeadId: '', description: '', amount: '', remarks: '' });

  const bills = useQuery({
    queryKey: ['bills', status, cycleId],
    queryFn: () => api.get<Row[]>('/admin/billing/bills', { params: { status: status || undefined, cycleId: cycleId || undefined } }).then((r) => r.data),
  });
  const cycles = useQuery({ queryKey: ['cycles'], queryFn: () => api.get<Row[]>('/admin/billing/cycles').then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: open });
  const heads = useQuery({ queryKey: ['charge-heads'], queryFn: () => api.get<Row[]>('/admin/billing/charge-heads').then((r) => r.data), enabled: open });
  const accounts = useQuery({ queryKey: ['accounts', 'INCOME'], queryFn: () => api.get<Row[]>('/admin/accounts', { params: { type: 'INCOME' } }).then((r) => r.data), enabled: open });

  const create = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/bills/adhoc', {
      propertyId: Number(f.propertyId), billDate: f.billDate, dueDate: f.dueDate, remarks: f.remarks || null,
      items: [{
        chargeHeadId: f.chargeHeadId.startsWith('h') ? Number(f.chargeHeadId.slice(1)) : null,
        incomeAccountId: f.chargeHeadId.startsWith('a') ? Number(f.chargeHeadId.slice(1)) : null,
        description: f.description || null, amount: Number(f.amount),
      }],
    }),
    onSuccess: (r) => {
      toast.ok('Bill created');
      setOpen(false);
      ['bills', 'properties', 'dashboard', 'ledger'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      nav(`/admin/bills/${r.data.id}`);
    },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader title="Bills" actions={canWrite ? <Button variant="contained" onClick={() => setOpen(true)}>Ad hoc bill</Button> : undefined} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">All</MenuItem>
          {['OPEN', 'PARTIAL', 'PAID', 'CANCELLED'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Cycle" value={cycleId} onChange={(e) => setCycleId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">All</MenuItem>
          {(cycles.data ?? []).map((c) => <MenuItem key={c.id} value={String(c.id)}>{c.name}</MenuItem>)}
        </TextField>
      </Stack>
      <DataTable rows={bills.data} onRowClick={(r) => nav(`/admin/bills/${r.id}`)} dense
        columns={[
          { key: 'bill_no', label: 'Bill no' },
          { key: 'unit', label: 'Unit' },
          { key: 'bill_type', label: 'Type' },
          { key: 'bill_date', label: 'Date', render: (r) => dateStr(r.bill_date) },
          { key: 'due_date', label: 'Due', render: (r) => dateStr(r.due_date) },
          { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) },
          { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
          { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'PAID' ? 'success' : r.status === 'PARTIAL' ? 'warning' : 'default'} /> },
        ]} />
      <FormDialog open={open} title="Ad hoc bill" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending} submitLabel="Create bill">
        <TextField select label="Unit" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })} required>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no} — {p.owners ?? ''}</MenuItem>)}
        </TextField>
        <TextField select label="Charge" value={f.chargeHeadId} onChange={(e) => setF({ ...f, chargeHeadId: e.target.value })} required
          helperText="A charge head applies its GST setting; an income account is billed without GST unless you set it up as a charge head.">
          {(heads.data ?? []).map((h) => <MenuItem key={`h${h.id}`} value={`h${h.id}`}>{h.name}</MenuItem>)}
          {(accounts.data ?? []).map((a) => <MenuItem key={`a${a.id}`} value={`a${a.id}`}>{a.name} (income account)</MenuItem>)}
        </TextField>
        <TextField label="Description (e.g. Plumbing repair)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <TextField label="Amount (₹, before GST)" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
        <TextField label="Bill date" type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Due date" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
      </FormDialog>
    </>
  );
}
