import { Alert, Autocomplete, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../../api';
import { approvalMessage } from '../../../components/approvalRules';
import { FormDialog, useToast } from '../../../components/common';
import DataTable from '../../../components/DataTable';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, SearchField, StatGrid, StatusPill, downloadCsv, sum } from '../../../components/ui';
import ReceiptDialog from '../ReceiptDialog';
import { Hint, Panel, unitLabel, useBanks, useCycles, usePerms, useRefresh, useUnits } from './shared';

const MODE_COLOR: Record<string, string> = { CASH: '#2e7d32', UPI: '#7b1fa2', NEFT: '#1565c0', CHEQUE: '#ef6c00', ADJUSTMENT: '#607d8b', OTHER: '#455a64' };

// ================================================================ receipts entry
export function ReceiptsEntry() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const [tab, setTab] = useState('RECEIPTS');
  const [mode, setMode] = useState('ALL');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Row | null>(null);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const payments = useQuery({ queryKey: ['payments'], queryFn: () => api.get<Row[]>('/admin/payments').then((r) => r.data) });
  const claims = useQuery({ queryKey: ['payment-claims'], queryFn: () => api.get<Row[]>('/admin/payment-claims').then((r) => r.data) });
  const confirm = useMutation({
    mutationFn: (id: number) => api.post(`/admin/payment-claims/${id}/confirm`, {}),
    onSuccess: () => { toast.ok('Payment confirmed and receipt recorded'); refresh(); claims.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const reject = useMutation({
    mutationFn: () => api.post(`/admin/payment-claims/${rejecting!.id}/reject`, { note }),
    onSuccess: () => { toast.ok('Claim rejected'); setRejecting(null); setNote(''); claims.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const all = payments.data ?? [];
  const month = today().slice(0, 7);
  const rows = all.filter((p) => (mode === 'ALL' || p.mode === mode) && (!search || `${p.unit} ${p.receipt_no} ${p.reference_no ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const pending = (claims.data ?? []).filter((c) => c.status === 'PENDING');
  const modes = [...new Set(all.map((p) => p.mode))] as string[];

  return (
    <>
      <StatGrid>
        <MiniStat label="This month" value={money(sum(all.filter((p) => String(p.payment_date).startsWith(month) && p.mode !== 'ADJUSTMENT'), 'amount'))} color="#00897b" />
        <MiniStat label="Receipts" value={all.length} color="#1565c0" />
        <MiniStat label="Advance held" value={money(sum(all, 'advance'))} color="#7b1fa2" />
        <MiniStat label="UPI claims to verify" value={pending.length} color="#ef6c00" onClick={() => setTab('CLAIMS')} active={tab === 'CLAIMS'} />
      </StatGrid>
      <Panel actions={canWrite && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setOpen(true)}>Record receipt</Button>}
        title={<FilterChips value={tab} onChange={setTab} options={[{ value: 'RECEIPTS', label: 'Receipts', count: all.length }, { value: 'CLAIMS', label: 'UPI claims', count: pending.length }]} />}>
        {tab === 'RECEIPTS' ? (
          <>
            <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5} sx={{ mb: 1.5 }}>
              <FilterChips value={mode} onChange={setMode} options={[{ value: 'ALL', label: 'All modes' }, ...modes.map((m) => ({ value: m, label: m.charAt(0) + m.slice(1).toLowerCase(), count: all.filter((p) => p.mode === m).length }))]} />
              <Stack direction="row" spacing={1}>
                <SearchField value={search} onChange={setSearch} placeholder="Unit, receipt or reference" />
                <Button startIcon={<DownloadRoundedIcon />} onClick={() => downloadCsv('receipts.csv', [
                  { key: 'receipt_no', label: 'Receipt' }, { key: 'payment_date', label: 'Date' }, { key: 'unit', label: 'Unit' }, { key: 'amount', label: 'Amount' },
                  { key: 'mode', label: 'Mode' }, { key: 'reference_no', label: 'Reference' }, { key: 'advance', label: 'Advance' }], rows)}>Export</Button>
              </Stack>
            </Stack>
            <DataTable rows={rows} onRowClick={setSel} pageSize={25} empty="No receipts." accent={(p) => MODE_COLOR[p.mode]}
              footer={{ unit: `${rows.length} receipts`, amount: money(sum(rows, 'amount')) }}
              columns={[
                { key: 'receipt_no', label: 'Receipt', render: (p) => <Box><Typography variant="body2" fontWeight={700}>{p.receipt_no}</Typography><Typography variant="caption" color="text.secondary">{dateStr(p.payment_date)}</Typography></Box> },
                { key: 'unit', label: 'Unit', render: (p) => <b>{p.unit}</b> },
                { key: 'mode', label: 'Mode', hide: 'sm', render: (p) => <StatusPill status={p.mode} label={p.mode === 'ADJUSTMENT' ? 'Credit note' : p.mode} /> },
                { key: 'reference_no', label: 'Reference', hide: 'md' },
                { key: 'amount', label: 'Amount', align: 'right', render: (p) => <b>{money(p.amount)}</b> },
              ]} />
          </>
        ) : (
          <DataTable rows={claims.data} dense empty="No UPI payment claims from members."
            accent={(c) => (c.status === 'PENDING' ? '#ef6c00' : c.status === 'CONFIRMED' ? '#2e7d32' : '#c62828')}
            columns={[
              { key: 'created_at', label: 'Submitted', render: (r) => dateStr(r.created_at) },
              { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) },
              { key: 'utr', label: 'UTR', hide: 'sm' },
              { key: 'paid_on', label: 'Paid on', hide: 'md', render: (r) => dateStr(r.paid_on) },
              { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status === 'CONFIRMED' ? 'APPROVED' : r.status} label={r.status.charAt(0) + r.status.slice(1).toLowerCase()} /> },
              { key: 'act', label: '', align: 'right', render: (r) => (canWrite && r.status === 'PENDING' ? (
                <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                  <Button size="small" variant="contained" disableElevation onClick={() => { if (window.confirm(`Confirm ${money(r.amount)} (UTR ${r.utr}) is in the bank statement?`)) confirm.mutate(r.id); }}>Confirm</Button>
                  <Button size="small" color="error" onClick={() => setRejecting(r)}>Reject</Button>
                </Stack>) : null) },
            ]} />
        )}
      </Panel>
      <DetailDrawer open={!!sel} onClose={() => setSel(null)} title={sel?.receipt_no} subtitle={sel ? `${sel.unit} · ${dateStr(sel.payment_date)}` : ''}
        chips={sel && <StatusPill status={sel.mode} label={sel.mode === 'ADJUSTMENT' ? 'Credit note' : sel.mode} />}>
        {sel && <DrawerSection title="Receipt">
          <KV label="Amount" value={money(sel.amount)} />
          <KV label="Adjusted to bills" value={money(sel.allocated_amount)} />
          <KV label="Advance" value={money(sel.advance)} />
          <KV label="Reference" value={sel.reference_no} />
          <KV label="Bank" value={sel.bank} />
          <KV label="Remarks" value={sel.remarks} />
          <KV label="Status" value={sel.status} />
        </DrawerSection>}
      </DetailDrawer>
      <ReceiptDialog open={open} onClose={() => { setOpen(false); refresh(); }} />
      <FormDialog open={!!rejecting} title="Reject claim" onClose={() => setRejecting(null)} onSubmit={() => reject.mutate()} busy={reject.isPending} submitLabel="Reject">
        <TextField label="Reason (shown to the member)" value={note} onChange={(e) => setNote(e.target.value)} />
      </FormDialog>
    </>
  );
}

// ================================================================ import receipts
export function ImportReceipts() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const banks = useBanks();
  const [csv, setCsv] = useState('');
  const [bank, setBank] = useState('');
  const [result, setResult] = useState<Row | null>(null);
  const run = useMutation({
    mutationFn: (commit: boolean) => api.post<Row>('/admin/billing/receipts/import', { csv, commit, bankAccountId: bank ? Number(bank) : null }).then((r) => r.data),
    onSuccess: (d) => { setResult(d); if (d.committed) { toast.ok(`${d.ok} receipts imported`); refresh(); } },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const file = (f?: File) => { if (f) f.text().then((t) => { setCsv(t); setResult(null); }); };
  const sample = 'unit,date,amount,mode,reference,remarks\nKrishna-1402,2026-10-05,4500,NEFT,UTR123456,Q3 maintenance\nRadhe-502,05/10/2026,4500,CHEQUE,004512,';
  if (!canWrite) return <Alert severity="info">Your role cannot import receipts.</Alert>;
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#00897b">
        Upload a CSV with columns <b>unit, date, amount, mode, reference, remarks</b>. Unit is “Wing-Flat” (e.g. Krishna-1402); dates as YYYY-MM-DD or DD/MM/YYYY; mode CASH / UPI / NEFT / CHEQUE.
        Preview first — nothing is saved until you import, and duplicate UPI/NEFT references are rejected.
      </Hint>
      <Panel title="Upload" actions={<Button startIcon={<DownloadRoundedIcon />} onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([sample], { type: 'text/csv' })); a.download = 'receipts-template.csv'; a.click(); }}>Template</Button>}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Button variant="outlined" component="label" startIcon={<UploadFileRoundedIcon />}>Choose CSV<input hidden type="file" accept=".csv,text/csv" onChange={(e) => file(e.target.files?.[0])} /></Button>
            <TextField select size="small" label="Bank account (non-cash)" value={bank} onChange={(e) => setBank(e.target.value)} sx={{ minWidth: 260 }}>
              <MenuItem value="">Default bank</MenuItem>
              {(banks.data ?? []).map((b) => <MenuItem key={b.id} value={String(b.id)}>{b.display_name}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField multiline minRows={5} maxRows={12} label="…or paste CSV here" value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 13 } }} />
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" disabled={!csv.trim() || run.isPending} onClick={() => run.mutate(false)}>Preview</Button>
            <Button variant="contained" disabled={!result || result.committed || result.errors > 0 || run.isPending} onClick={() => run.mutate(true)}>Import {result?.ok ?? ''} receipts</Button>
          </Stack>
        </Stack>
      </Panel>
      {result && (
        <Panel title={result.committed ? 'Imported' : 'Preview'} subtitle={`${result.ok} OK · ${result.errors} with errors · ${money(result.total)}`}>
          <DataTable rows={(result.rows as Row[]).map((r, i) => ({ ...r, id: i }))} dense accent={(r) => (r.status === 'OK' ? '#2e7d32' : '#c62828')}
            columns={[
              { key: 'line', label: 'Line' }, { key: 'unit', label: 'Unit' }, { key: 'date', label: 'Date', render: (r) => (r.date ? dateStr(r.date) : '') },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => (r.amount ? money(r.amount) : '') }, { key: 'mode', label: 'Mode' },
              { key: 'status', label: 'Result', render: (r) => (r.status === 'OK' ? <StatusPill status="PAID" label={r.receiptNo ?? 'OK'} /> : <Typography variant="body2" color="error">{r.error}</Typography>) },
            ]} />
        </Panel>
      )}
    </>
  );
}

// ================================================================ send bill emails
export function SendEmails() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const cycles = useCycles();
  const [cycleId, setCycleId] = useState('');
  const [onlyNew, setOnlyNew] = useState(true);
  const bills = useQuery({
    queryKey: ['bills', 'email', cycleId], enabled: !!cycleId,
    queryFn: () => api.get<Row[]>('/admin/billing/bills', { params: { cycleId } }).then((r) => r.data),
  });
  const [picked, setPicked] = useState<number[]>([]);
  const rows = (bills.data ?? []).filter((b) => b.status !== 'CANCELLED' && (!onlyNew || !b.emailed_at));
  const send = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/bills/email', { billIds: picked.length ? picked : rows.map((b) => b.id) }).then((r) => r.data),
    onSuccess: (d) => {
      if (d.notConfigured) toast.fail('E-mail is not set up on the server (SMTP). Ask the administrator to configure mail.');
      else { toast.ok(`Queued ${d.sent} bill(s)${d.sms ? ` · ${d.sms} SMS` : ''} · no contact on file ${d.noEmail}. Track delivery in Settings → Notifications.`); setPicked([]); refresh(); bills.refetch(); }
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#00897b">Bills are e-mailed to every current owner and co-owner with an e-mail on file, with the bill summary and a link to the member portal. Each sent bill is stamped so it isn't sent twice.</Hint>
      <Panel title="Bills to e-mail" actions={<>
        <TextField select size="small" label="Cycle" value={cycleId} onChange={(e) => { setCycleId(e.target.value); setPicked([]); }} sx={{ minWidth: 240 }}>
          {(cycles.data ?? []).filter((c) => Number(c.bill_count) > 0).map((c) => <MenuItem key={c.id} value={String(c.id)}>{c.name}</MenuItem>)}
        </TextField>
        {canWrite && cycleId && <Button variant="contained" disabled={!rows.length || send.isPending} onClick={() => send.mutate()}>Send {picked.length || rows.length} e-mail(s)</Button>}
      </>}>
        <FormControlLabel control={<Checkbox checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />} label="Only bills not e-mailed yet" sx={{ mb: 1 }} />
        {!cycleId ? <Alert severity="info">Choose a cycle.</Alert> : (
          <DataTable rows={rows} dense pageSize={25} empty="All bills in this cycle have been e-mailed."
            onRowClick={(b) => setPicked(picked.includes(b.id) ? picked.filter((x) => x !== b.id) : [...picked, b.id])} selectedId={undefined}
            columns={[
              { key: 'pick', label: '', width: 40, render: (b) => <Checkbox size="small" checked={picked.includes(b.id)} sx={{ p: 0 }} /> },
              { key: 'bill_no', label: 'Bill', render: (b) => <b>{b.bill_no}</b> },
              { key: 'unit', label: 'Unit' },
              { key: 'owner_names', label: 'Owner', hide: 'md' },
              { key: 'total', label: 'Amount', align: 'right', render: (b) => money(b.total) },
              { key: 'emailed_at', label: 'E-mailed', render: (b) => (b.emailed_at ? <StatusPill status="PAID" label={dateStr(b.emailed_at)} /> : <StatusPill status="DRAFT" label="Not sent" />) },
            ]} />
        )}
      </Panel>
    </>
  );
}

// ================================================================ payment reminders
export function Reminders() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const units = useUnits();
  const log = useQuery({ queryKey: ['billing-reminders'], queryFn: () => api.get<Row[]>('/admin/billing/reminders').then((r) => r.data) });
  const [f, setF] = useState({ minAmount: '500', overdueOnly: true, message: '', units: [] as Row[] });
  const [open, setOpen] = useState(false);
  const send = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/reminders', {
      minAmount: Number(f.minAmount || 1), overdueOnly: f.overdueOnly, message: f.message || null, propertyIds: f.units.length ? f.units.map((u) => u.id) : null,
    }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.reminded} unit(s) reminded${d.mailConfigured ? `, ${d.emailed} queued for e-mail` : ' (shown on member dashboard; e-mail not configured)'}`); setOpen(false); refresh(); log.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const rows = log.data ?? [];
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#00897b">
        Reminders appear on the member's dashboard and are e-mailed to owners when mail is configured. Units under an active deferment with “skip reminders” are left out automatically.
      </Hint>
      <StatGrid>
        <MiniStat label="Reminders sent" value={rows.length} color="#00897b" />
        <MiniStat label="Last 30 days" value={rows.filter((r) => Date.now() - new Date(r.sent_at).getTime() < 30 * 864e5).length} color="#1565c0" />
        <MiniStat label="Amount reminded" value={money(sum(rows, 'amount_due'))} color="#ef6c00" />
        <MiniStat label="E-mailed" value={rows.filter((r) => r.email_status === 'SENT').length} color="#7b1fa2" />
      </StatGrid>
      <Panel title="Reminder history" actions={canWrite && <Button variant="contained" onClick={() => setOpen(true)}>Send reminders</Button>}>
        <DataTable rows={rows} dense pageSize={25} empty="No reminders sent yet."
          columns={[
            { key: 'sent_at', label: 'Sent', render: (r) => dateStr(r.sent_at) },
            { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
            { key: 'owner_names', label: 'Owner', hide: 'md' },
            { key: 'amount_due', label: 'Due', align: 'right', render: (r) => money(r.amount_due) },
            { key: 'email_status', label: 'E-mail', hide: 'sm', render: (r) => <StatusPill status={r.email_status === 'SENT' ? 'PAID' : 'DRAFT'} label={({ SENT: 'Sent', FAILED: 'Failed', NOT_CONFIGURED: 'Portal only', NO_EMAIL: 'No e-mail' } as Record<string, string>)[r.email_status] ?? '—'} /> },
            { key: 'sent_by_name', label: 'By', hide: 'md' },
          ]} />
      </Panel>
      <FormDialog open={open} title="Send payment reminders" onClose={() => setOpen(false)} onSubmit={() => send.mutate()} busy={send.isPending} submitLabel="Send">
        <TextField label="Remind units owing at least (₹)" type="number" value={f.minAmount} onChange={(e) => setF({ ...f, minAmount: e.target.value })} />
        <FormControlLabel control={<Checkbox checked={f.overdueOnly} onChange={(e) => setF({ ...f, overdueOnly: e.target.checked })} />} label="Only bills past their due date" />
        <Autocomplete multiple options={units.data ?? []} value={f.units} onChange={(_, v) => setF({ ...f, units: v })} getOptionLabel={unitLabel} isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(p) => <TextField {...p} label="Only these units (optional)" placeholder="All units with dues" />} />
        <TextField label="Message (optional)" multiline minRows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })}
          placeholder="Dear member, your maintenance dues are outstanding. Please pay at the earliest to avoid interest." />
      </FormDialog>
    </>
  );
}

// ================================================================ bill adjustment (credit / debit notes)
export function Adjustments() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite, approver } = usePerms();
  const units = useUnits();
  const accounts = useQuery({ queryKey: ['accounts', 'INCOME'], queryFn: () => api.get<Row[]>('/admin/accounts', { params: { type: 'INCOME' } }).then((r) => r.data) });
  const q = useQuery({ queryKey: ['billing-adjustments'], queryFn: () => api.get<Row[]>('/admin/billing/adjustments').then((r) => r.data) });
  const [filter, setFilter] = useState('ALL');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Row | null>(null);
  const [f, setF] = useState({ unit: null as Row | null, kind: 'CREDIT', accountId: '', amount: '', date: today(), reason: '' });
  const add = useMutation({
    mutationFn: () => api.post('/admin/billing/adjustments', { propertyId: f.unit?.id, kind: f.kind, accountId: Number(f.accountId), amount: Number(f.amount), date: f.date, reason: f.reason }),
    onSuccess: () => { toast.ok('Adjustment sent for approval'); setOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const decide = useDecide();
  const all = q.data ?? [];
  const rows = all.filter((a) => filter === 'ALL' || a.status === filter);
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#00897b">
        A <b>credit</b> adjustment reduces a unit's dues (waiver, excess billed, rebate) and is issued as a credit note; a <b>debit</b> adjustment adds a charge as a bill.
        Every adjustment needs approval by the Chairman, Secretary or an admin before it touches the accounts.
      </Hint>
      <Panel title={<FilterChips value={filter} onChange={setFilter} options={['ALL', 'PENDING', 'APPROVED', 'REJECTED'].map((s) => ({ value: s, label: s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase(), count: s === 'ALL' ? all.length : all.filter((a) => a.status === s).length }))} />}
        actions={canWrite && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setOpen(true)}>New adjustment</Button>}>
        <DataTable rows={rows} onRowClick={setSel} pageSize={25} empty="No adjustments." accent={(a) => (a.kind === 'CREDIT' ? '#2e7d32' : '#c62828')}
          columns={[
            { key: 'adj_date', label: 'Date', render: (a) => dateStr(a.adj_date) },
            { key: 'unit', label: 'Unit', render: (a) => <b>{a.unit}</b> },
            { key: 'kind', label: 'Type', render: (a) => <Typography variant="body2" fontWeight={700} color={a.kind === 'CREDIT' ? 'success.main' : 'error.main'}>{a.kind === 'CREDIT' ? 'Credit' : 'Debit'}</Typography> },
            { key: 'reason', label: 'Reason', hide: 'md', render: (a) => <Typography variant="body2" noWrap sx={{ maxWidth: 240 }}>{a.reason}</Typography> },
            { key: 'amount', label: 'Amount', align: 'right', render: (a) => <b>{money(a.amount)}</b> },
            { key: 'status', label: 'Status', render: (a) => <StatusPill status={a.status} /> },
          ]} />
      </Panel>
      <AdjustmentDrawer a={sel} onClose={() => setSel(null)} approver={approver} decide={decide} />
      <FormDialog open={open} title="New bill adjustment" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending} submitLabel="Send for approval">
        <Autocomplete options={units.data ?? []} value={f.unit} onChange={(_, v) => setF({ ...f, unit: v })} getOptionLabel={(p) => `${unitLabel(p)}${p.owners ? ` — ${p.owners}` : ''}`}
          isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Unit" required />} />
        <TextField select label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <MenuItem value="CREDIT">Credit — reduce dues (credit note)</MenuItem>
          <MenuItem value="DEBIT">Debit — add a charge (bill)</MenuItem>
        </TextField>
        <TextField select label="Income account" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} required helperText="The income head the adjustment is booked against.">
          {(accounts.data ?? []).map((a) => <MenuItem key={a.id} value={String(a.id)}>{a.name}</MenuItem>)}
        </TextField>
        <Stack direction="row" spacing={2}>
          <TextField fullWidth label="Amount (₹)" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
          <TextField fullWidth label="Date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} InputLabelProps={{ shrink: true }} />
        </Stack>
        <TextField label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required multiline minRows={2} />
      </FormDialog>
    </>
  );
}

function useDecide() {
  const toast = useToast();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ok }: { id: number; ok: boolean }) => api.post(`/admin/billing/adjustments/${id}/${ok ? 'approve' : 'reject'}`).then((r) => r.data),
    onSuccess: (d, v) => { toast.ok(v.ok ? approvalMessage(d, 'Approved and posted') : 'Rejected'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
}

function AdjustmentDrawer({ a, onClose, approver, decide }: { a: Row | null; onClose: () => void; approver: boolean; decide: ReturnType<typeof useDecide> }) {
  return (
    <DetailDrawer open={!!a} onClose={onClose} title={a ? `${a.kind === 'CREDIT' ? 'Credit' : 'Debit'} ${money(a.amount)}` : ''} subtitle={a ? `${a.unit} · ${a.owner_names ?? ''}` : ''}
      chips={a && <StatusPill status={a.status} />}
      actions={a && approver && a.status === 'PENDING' && <>
        <Button variant="contained" color="success" onClick={() => { decide.mutate({ id: a.id, ok: true }); onClose(); }}>Approve</Button>
        <Button color="error" onClick={() => { decide.mutate({ id: a.id, ok: false }); onClose(); }}>Reject</Button>
      </>}>
      {a && <DrawerSection title="Details">
        <KV label="Date" value={dateStr(a.adj_date)} />
        <KV label="Account" value={a.account_name} />
        <KV label="Reason" value={a.reason} />
        <KV label="Against bill" value={a.bill_no} />
        <KV label="Raised by" value={a.created_by_name} />
        <KV label="Decided by" value={a.decided_by_name ? `${a.decided_by_name} · ${dateStr(a.decided_at)}` : '—'} />
        <KV label="Credit note / bill" value={a.credit_note_no ?? a.debit_bill_no} />
      </DrawerSection>}
    </DetailDrawer>
  );
}

// ================================================================ approve vouchers
export function Vouchers() {
  const toast = useToast();
  const refresh = useRefresh();
  const { approver, canExpense } = usePerms();
  const q = useQuery({ queryKey: ['billing-vouchers'], queryFn: () => api.get<Row>('/admin/billing/vouchers').then((r) => r.data) });
  const decide = useDecide();
  const [sel, setSel] = useState<Row | null>(null);
  const approveExp = useMutation({
    mutationFn: (id: number) => api.post(`/admin/expenses/${id}/approve`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(approvalMessage(d, 'Expense approved')); refresh(); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const adj: Row[] = q.data?.adjustments ?? [];
  const exp: Row[] = q.data?.expenses ?? [];
  const total = useMemo(() => sum(adj, 'amount') + sum(exp, 'total'), [adj, exp]);
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#00897b">Everything waiting for a committee decision in one place: bill adjustments (credit/debit notes) and draft expense vouchers.</Hint>
      <StatGrid>
        <MiniStat label="Adjustments" value={adj.length} color="#00897b" />
        <MiniStat label="Expense vouchers" value={exp.length} color="#ef6c00" />
        <MiniStat label="Value pending" value={money(total)} color="#1565c0" />
        <MiniStat label="Your role" value={approver ? 'Approver' : 'View only'} color="#7b1fa2" />
      </StatGrid>
      <Panel title="Bill adjustments awaiting approval">
        <DataTable rows={adj} onRowClick={setSel} empty="No pending adjustments." accent={(a) => (a.kind === 'CREDIT' ? '#2e7d32' : '#c62828')}
          columns={[
            { key: 'unit', label: 'Unit', render: (a) => <b>{a.unit}</b> },
            { key: 'kind', label: 'Type', render: (a) => (a.kind === 'CREDIT' ? 'Credit' : 'Debit') },
            { key: 'reason', label: 'Reason', hide: 'sm' },
            { key: 'amount', label: 'Amount', align: 'right', render: (a) => <b>{money(a.amount)}</b> },
            { key: 'act', label: '', align: 'right', render: (a) => (approver ? <Stack direction="row" spacing={0.5} justifyContent="flex-end">
              <Button size="small" variant="contained" color="success" disableElevation onClick={(e) => { e.stopPropagation(); decide.mutate({ id: a.id, ok: true }); }}>Approve</Button>
              <Button size="small" color="error" onClick={(e) => { e.stopPropagation(); decide.mutate({ id: a.id, ok: false }); }}>Reject</Button></Stack> : null) },
          ]} />
      </Panel>
      <Panel title="Draft expense vouchers">
        <DataTable rows={exp} empty="No draft expenses."
          columns={[
            { key: 'expense_date', label: 'Date', render: (e) => dateStr(e.expense_date) },
            { key: 'vendor_name', label: 'Vendor', render: (e) => <b>{e.vendor_name ?? '—'}</b> },
            { key: 'description', label: 'Description', hide: 'sm' },
            { key: 'account_name', label: 'Head', hide: 'md' },
            { key: 'total', label: 'Amount', align: 'right', render: (e) => <b>{money(e.total)}</b> },
            { key: 'act', label: '', align: 'right', render: (e) => (canExpense ? <Button size="small" variant="contained" disableElevation onClick={() => approveExp.mutate(e.id)}>Approve{Number(e.approvals) > 0 ? ` (${e.approvals} so far)` : ''}</Button> : null) },
          ]} />
      </Panel>
      <AdjustmentDrawer a={sel} onClose={() => setSel(null)} approver={approver} decide={decide} />
    </>
  );
}
