import { Button, Chip, Tab, Tabs, TextField } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, money, Row } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import ReceiptDialog from './ReceiptDialog';

export default function Payments() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [tab, setTab] = useState(0);
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [note, setNote] = useState('');

  const payments = useQuery({ queryKey: ['payments'], queryFn: () => api.get<Row[]>('/admin/payments').then((r) => r.data) });
  const claims = useQuery({ queryKey: ['payment-claims'], queryFn: () => api.get<Row[]>('/admin/payment-claims').then((r) => r.data) });

  const refresh = () => ['payments', 'payment-claims', 'properties', 'bills', 'dashboard', 'ledger'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const confirm = useMutation({
    mutationFn: (id: number) => api.post(`/admin/payment-claims/${id}/confirm`, {}),
    onSuccess: () => { toast.ok('Payment confirmed and receipt recorded'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const reject = useMutation({
    mutationFn: () => api.post(`/admin/payment-claims/${rejecting!.id}/reject`, { note }),
    onSuccess: () => { toast.ok('Claim rejected'); setRejecting(null); setNote(''); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const pending = claims.data?.filter((c) => c.status === 'PENDING').length ?? 0;

  return (
    <>
      <PageHeader title="Receipts" subtitle="Maintenance payments received" actions={canWrite ? <Button variant="contained" onClick={() => setOpen(true)}>Record receipt</Button> : undefined} />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Receipts" /><Tab label={`UPI claims${pending ? ` (${pending})` : ''}`} />
      </Tabs>
      {tab === 0 ? (
        <DataTable rows={payments.data} dense empty="No receipts yet."
          columns={[
            { key: 'receipt_no', label: 'Receipt' },
            { key: 'payment_date', label: 'Date', render: (r) => dateStr(r.payment_date) },
            { key: 'unit', label: 'Unit' },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) },
            { key: 'mode', label: 'Mode' },
            { key: 'reference_no', label: 'Reference' },
            { key: 'advance', label: 'Advance', align: 'right', render: (r) => (Number(r.advance) > 0 ? money(r.advance) : '') },
          ]} />
      ) : (
        <>
          <DataTable rows={claims.data} dense empty="No UPI payment claims from members."
            columns={[
              { key: 'created_at', label: 'Submitted', render: (r) => dateStr(r.created_at) },
              { key: 'unit', label: 'Unit' },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) },
              { key: 'utr', label: 'UTR' },
              { key: 'paid_on', label: 'Paid on', render: (r) => dateStr(r.paid_on) },
              { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'CONFIRMED' ? 'success' : r.status === 'REJECTED' ? 'error' : 'warning'} /> },
              { key: 'act', label: '', render: (r) => (canWrite && r.status === 'PENDING' ? (
                <>
                  <Button size="small" onClick={() => { if (window.confirm(`Confirm ${money(r.amount)} (UTR ${r.utr}) is in the bank statement?`)) confirm.mutate(r.id); }}>Confirm</Button>
                  <Button size="small" color="error" onClick={() => setRejecting(r)}>Reject</Button>
                </>) : null) },
            ]} />
        </>
      )}
      <ReceiptDialog open={open} onClose={() => setOpen(false)} />
      <FormDialog open={!!rejecting} title="Reject claim" onClose={() => setRejecting(null)} onSubmit={() => reject.mutate()} busy={reject.isPending} submitLabel="Reject">
        <TextField label="Reason (shown to the member)" value={note} onChange={(e) => setNote(e.target.value)} />
      </FormDialog>
    </>
  );
}
