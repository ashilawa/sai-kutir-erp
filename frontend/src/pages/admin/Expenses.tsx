import { Button, Chip, MenuItem, Tab, Tabs, TextField } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { approvalMessage } from '../../components/approvalRules';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function Expenses() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const role = session?.role ?? '';
  const canWrite = WRITE_ROLES.includes(role);
  const canApprove = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'TREASURER'].includes(role);
  const canPay = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'TREASURER', 'ACCOUNTANT'].includes(role);
  const [tab, setTab] = useState(0);
  const [open, setOpen] = useState(false);
  const [vOpen, setVOpen] = useState(false);
  const [paying, setPaying] = useState<Row | null>(null);
  const [f, setF] = useState({ vendorId: '', expenseAccountId: '', expenseDate: today(), invoiceNo: '', description: '', amount: '', cgst: '', sgst: '' });
  const [v, setV] = useState({ name: '', category: '', phone: '', gstin: '' });
  const [p, setP] = useState({ paidOn: today(), mode: 'CASH', reference: '', bankAccountId: '' });

  const expenses = useQuery({ queryKey: ['expenses'], queryFn: () => api.get<Row[]>('/admin/expenses').then((r) => r.data) });
  const vendors = useQuery({ queryKey: ['vendors'], queryFn: () => api.get<Row[]>('/admin/vendors').then((r) => r.data) });
  const accounts = useQuery({ queryKey: ['accounts', 'EXPENSE'], queryFn: () => api.get<Row[]>('/admin/accounts', { params: { type: 'EXPENSE' } }).then((r) => r.data), enabled: open });
  const banks = useQuery({ queryKey: ['bank-accounts'], queryFn: () => api.get<Row[]>('/admin/bank-accounts').then((r) => r.data), enabled: !!paying });

  const refresh = () => ['expenses', 'dashboard', 'bank-accounts'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const create = useMutation({
    mutationFn: () => api.post('/admin/expenses', {
      vendorId: f.vendorId ? Number(f.vendorId) : null, expenseAccountId: Number(f.expenseAccountId), expenseDate: f.expenseDate,
      invoiceNo: f.invoiceNo || null, description: f.description, amount: Number(f.amount), cgst: Number(f.cgst || 0), sgst: Number(f.sgst || 0),
    }),
    onSuccess: () => { toast.ok('Expense saved as draft'); setOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const addVendor = useMutation({
    mutationFn: () => api.post('/admin/vendors', v),
    onSuccess: () => { toast.ok('Vendor added'); setVOpen(false); qc.invalidateQueries({ queryKey: ['vendors'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const approve = useMutation({
    mutationFn: (id: number) => api.post(`/admin/expenses/${id}/approve`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(approvalMessage(d, 'Approved and posted to the books')); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const pay = useMutation({
    mutationFn: () => api.post(`/admin/expenses/${paying!.id}/pay`, {
      paidOn: p.paidOn, mode: p.mode, reference: p.reference || null, bankAccountId: p.bankAccountId ? Number(p.bankAccountId) : null,
    }),
    onSuccess: () => { toast.ok('Payment recorded'); setPaying(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader title="Expenses" subtitle="Utility bills, vendor payments and cash expenses"
        actions={canWrite ? (<>
          <Button variant="outlined" onClick={() => setVOpen(true)}>Add vendor</Button>
          <Button variant="contained" onClick={() => setOpen(true)}>Add expense</Button>
        </>) : undefined} />
      <Tabs value={tab} onChange={(_, x) => setTab(x)} sx={{ mb: 2 }}><Tab label="Expenses" /><Tab label="Vendors" /></Tabs>
      {tab === 0 ? (
        <DataTable rows={expenses.data} dense empty="No expenses recorded."
          columns={[
            { key: 'expense_date', label: 'Date', render: (r) => dateStr(r.expense_date) },
            { key: 'category', label: 'Category' },
            { key: 'vendor', label: 'Vendor' },
            { key: 'description', label: 'Description' },
            { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) },
            { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'PAID' ? 'success' : r.status === 'APPROVED' ? 'info' : 'default'} /> },
            { key: 'act', label: '', render: (r) => (
              <>
                {r.status === 'DRAFT' && canApprove && <Button size="small" onClick={() => approve.mutate(r.id)}>Approve</Button>}
                {r.status === 'APPROVED' && canPay && <Button size="small" onClick={() => setPaying(r)}>Mark paid</Button>}
              </>) },
          ]} />
      ) : (
        <DataTable rows={vendors.data} dense empty="No vendors yet."
          columns={[{ key: 'name', label: 'Vendor' }, { key: 'category', label: 'Category' }, { key: 'phone', label: 'Phone' }, { key: 'gstin', label: 'GSTIN' }]} />
      )}

      <FormDialog open={open} title="Add expense" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField select label="Category" value={f.expenseAccountId} onChange={(e) => setF({ ...f, expenseAccountId: e.target.value })} required>
          {(accounts.data ?? []).map((a) => <MenuItem key={a.id} value={String(a.id)}>{a.name}</MenuItem>)}
        </TextField>
        <TextField select label="Vendor (optional)" value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })}>
          <MenuItem value="">None</MenuItem>
          {(vendors.data ?? []).map((x) => <MenuItem key={x.id} value={String(x.id)}>{x.name}</MenuItem>)}
        </TextField>
        <TextField label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required />
        <TextField label="Invoice / bill no" value={f.invoiceNo} onChange={(e) => setF({ ...f, invoiceNo: e.target.value })} />
        <TextField label="Date" type="date" value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Amount before GST (₹)" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
        <TextField label="CGST (₹)" type="number" value={f.cgst} onChange={(e) => setF({ ...f, cgst: e.target.value })} />
        <TextField label="SGST (₹)" type="number" value={f.sgst} onChange={(e) => setF({ ...f, sgst: e.target.value })} />
      </FormDialog>
      <FormDialog open={vOpen} title="Add vendor" onClose={() => setVOpen(false)} onSubmit={() => addVendor.mutate()} busy={addVendor.isPending}>
        <TextField label="Name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required />
        <TextField label="Category (e.g. Utility, Security)" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} />
        <TextField label="Phone" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />
        <TextField label="GSTIN" value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value })} />
      </FormDialog>
      <FormDialog open={!!paying} title={`Pay ${paying ? money(paying.total) : ''}`} onClose={() => setPaying(null)} onSubmit={() => pay.mutate()} busy={pay.isPending} submitLabel="Record payment">
        <TextField label="Paid on" type="date" value={p.paidOn} onChange={(e) => setP({ ...p, paidOn: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField select label="Mode" value={p.mode} onChange={(e) => setP({ ...p, mode: e.target.value })}>
          {['CASH', 'UPI', 'NEFT', 'CHEQUE', 'OTHER'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
        </TextField>
        {p.mode !== 'CASH' && (
          <>
            <TextField label="Reference / cheque no" value={p.reference} onChange={(e) => setP({ ...p, reference: e.target.value })} />
            <TextField select label="Bank account" value={p.bankAccountId} onChange={(e) => setP({ ...p, bankAccountId: e.target.value })}>
              <MenuItem value="">Default account</MenuItem>
              {(banks.data ?? []).map((b) => <MenuItem key={b.id} value={String(b.id)}>{b.display_name}</MenuItem>)}
            </TextField>
          </>
        )}
      </FormDialog>
    </>
  );
}
