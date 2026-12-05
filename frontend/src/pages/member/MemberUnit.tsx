import { Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { BillDocument } from '../admin/BillView';
import VehiclesPanel from '../../components/VehiclesPanel';

export default function MemberUnit() {
  const { id } = useParams();
  const [qs] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState(0);
  const [billId, setBillId] = useState<number | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [link, setLink] = useState<Row | null>(null);
  const [c, setC] = useState({ amount: '', utr: '', paidOn: today() });

  const dash = useQuery({ queryKey: ['member-dashboard'], queryFn: () => api.get<Row>('/member/dashboard').then((r) => r.data) });
  const unit = (dash.data?.properties as Row[] | undefined)?.find((p) => String(p.id) === id);
  const balance = Number(unit?.balance ?? 0);

  const bills = useQuery({ queryKey: ['m-bills', id], queryFn: () => api.get<Row[]>(`/member/properties/${id}/bills`).then((r) => r.data) });
  const ledger = useQuery({ queryKey: ['m-ledger', id], queryFn: () => api.get<Row[]>(`/member/properties/${id}/ledger`).then((r) => r.data), enabled: tab === 1 });
  const payments = useQuery({ queryKey: ['m-payments', id], queryFn: () => api.get<Row[]>(`/member/properties/${id}/payments`).then((r) => r.data), enabled: tab === 2 });
  const claims = useQuery({ queryKey: ['m-claims', id], queryFn: () => api.get<Row[]>(`/member/properties/${id}/payment-claims`).then((r) => r.data) });
  const bill = useQuery({ queryKey: ['m-bill', billId], queryFn: () => api.get<Row>(`/member/bills/${billId}`).then((r) => r.data), enabled: billId !== null });

  useEffect(() => {
    if (qs.get('pay') && balance > 0) { setAmount(String(balance)); setPayOpen(true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balance]);

  const getLink = useMutation({
    mutationFn: () => api.get<Row>(`/member/properties/${id}/pay-link`, { params: { amount: Number(amount) } }).then((r) => r.data),
    onSuccess: (d) => setLink(d),
    onError: (e) => toast.fail(errMsg(e)),
  });
  const submitClaim = useMutation({
    mutationFn: () => api.post(`/member/properties/${id}/payment-claims`, { amount: Number(c.amount), utr: c.utr, paidOn: c.paidOn }),
    onSuccess: () => { toast.ok('Thanks! The society office will verify and confirm your payment.'); setClaimOpen(false); qc.invalidateQueries({ queryKey: ['m-claims', id] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const pendingClaims = (claims.data ?? []).filter((x) => x.status === 'PENDING');

  return (
    <Box sx={{ maxWidth: 820, mx: 'auto' }}>
      <PageHeader title={unit ? `Unit ${unit.unit}` : 'Unit'} actions={<Button onClick={() => nav('/member')}>Back</Button>} />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Chip color={balance > 0 ? 'error' : 'success'} label={balance > 0 ? `Due ${money(balance)}` : balance < 0 ? `Advance ${money(-balance)}` : 'No dues'} />
        {balance > 0 && <Button variant="contained" onClick={() => { setAmount(String(balance)); setLink(null); setPayOpen(true); }}>Pay now</Button>}
        <Button variant="outlined" onClick={() => { setC({ amount: '', utr: '', paidOn: today() }); setClaimOpen(true); }}>I have paid</Button>
      </Stack>
      {pendingClaims.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>{pendingClaims.length} payment{pendingClaims.length > 1 ? 's' : ''} waiting for the society office to verify.</Alert>}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
        <Tab label="Bills" /><Tab label="Statement" /><Tab label="Payments" /><Tab label="Vehicles" />
      </Tabs>
      {tab === 3 && <VehiclesPanel propertyId={id!} canWrite={unit?.relation === 'OWNER' || unit?.relation === 'CO_OWNER'} source="member" />}
      {tab === 0 && (
        <DataTable rows={bills.data} dense empty="No bills yet." onRowClick={(r) => setBillId(r.id)}
          columns={[
            { key: 'bill_no', label: 'Bill' },
            { key: 'bill_date', label: 'Date', render: (r) => dateStr(r.bill_date) },
            { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) },
            { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
            { key: 'status', label: '', render: (r) => <Chip size="small" label={r.status} color={r.status === 'PAID' ? 'success' : r.status === 'PARTIAL' ? 'warning' : 'default'} /> },
          ]} />
      )}
      {tab === 1 && (
        <DataTable rows={ledger.data} dense empty="No transactions yet."
          columns={[
            { key: 'entry_date', label: 'Date', render: (r) => dateStr(r.entry_date) },
            { key: 'reference', label: 'Reference' },
            { key: 'debit', label: 'Billed', align: 'right', render: (r) => (Number(r.debit) ? money(r.debit) : '') },
            { key: 'credit', label: 'Paid', align: 'right', render: (r) => (Number(r.credit) ? money(r.credit) : '') },
            { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
          ]} />
      )}
      {tab === 2 && (
        <DataTable rows={payments.data} dense empty="No payments yet."
          columns={[
            { key: 'receipt_no', label: 'Receipt' },
            { key: 'payment_date', label: 'Date', render: (r) => dateStr(r.payment_date) },
            { key: 'mode', label: 'Mode' },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) },
          ]} />
      )}

      <Dialog open={payOpen} onClose={() => setPayOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Pay by UPI</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Amount (₹)" type="number" value={amount} onChange={(e) => { setAmount(e.target.value); setLink(null); }} />
            {!link && <Button variant="contained" onClick={() => getLink.mutate()} disabled={getLink.isPending || !Number(amount)}>Continue</Button>}
            {link && (
              <>
                <Button variant="contained" size="large" component="a" href={String(link.upiLink)}>Open UPI app</Button>
                <Typography variant="body2" color="text.secondary">
                  On a phone this opens GPay, PhonePe, Paytm or any UPI app. You can also pay manually to <b>{link.vpa}</b> ({link.payeeName}).
                </Typography>
                <Alert severity="info">After paying, tap “I have paid” and enter the UPI transaction ID (UTR) so the office can confirm it.</Alert>
                <Button onClick={() => { setPayOpen(false); setC({ amount, utr: '', paidOn: today() }); setClaimOpen(true); }}>I have paid</Button>
              </>
            )}
          </Stack>
        </DialogContent>
      </Dialog>

      <FormDialog open={claimOpen} title="Confirm your payment" onClose={() => setClaimOpen(false)} onSubmit={() => submitClaim.mutate()} busy={submitClaim.isPending} submitLabel="Submit">
        <TextField label="Amount paid (₹)" type="number" value={c.amount} onChange={(e) => setC({ ...c, amount: e.target.value })} required />
        <TextField label="UPI transaction ID (UTR)" value={c.utr} onChange={(e) => setC({ ...c, utr: e.target.value })} required />
        <TextField label="Paid on" type="date" value={c.paidOn} onChange={(e) => setC({ ...c, paidOn: e.target.value })} InputLabelProps={{ shrink: true }} />
      </FormDialog>

      <Dialog open={billId !== null} onClose={() => setBillId(null)} fullWidth maxWidth="md">
        <DialogContent>{bill.data ? <BillDocument bill={bill.data} /> : <Typography>Loading…</Typography>}</DialogContent>
        <Box sx={{ p: 2, textAlign: 'right' }}>
          <Button onClick={() => window.print()}>Print</Button><Button onClick={() => setBillId(null)}>Close</Button>
        </Box>
      </Dialog>
    </Box>
  );
}
