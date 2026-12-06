import { Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import TwoWheelerRoundedIcon from '@mui/icons-material/TwoWheelerRounded';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../../api';
import { FormDialog, useToast } from '../../../components/common';
import DataTable from '../../../components/DataTable';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, NameAvatar, SearchField, StatGrid, StatusPill, downloadCsv, sum, STATUS_COLORS } from '../../../components/ui';
import ReceiptDialog from '../ReceiptDialog';
import { ItemsTable } from './GenerateSections';
import { Hint, Panel, unitLabel, useCycles, usePerms, useRefresh, useSchemes, useUnits } from './shared';

const matches = (r: Row, q: string) => !q || `${r.bill_no} ${r.unit} ${r.owner_names ?? ''}`.toLowerCase().includes(q.toLowerCase());

// ================================================================ bill register / paid / cancelled
export function BillRegister({ mode }: { mode: 'ALL' | 'PAID' | 'CANCELLED' }) {
  const [params, setParams] = useSearchParams();
  const { committee } = usePerms();
  const cycles = useCycles();
  const schemes = useSchemes();
  const [status, setStatus] = useState(mode === 'ALL' ? 'ACTIVE' : mode);
  const cycleId = params.get('cycle') ?? '';
  const [schemeId, setSchemeId] = useState('');
  const [wing, setWing] = useState('');
  const [search, setSearch] = useState('');
  const [selId, setSelId] = useState<number | null>(null);
  const bills = useQuery({
    queryKey: ['bills', 'register', mode, cycleId, schemeId],
    queryFn: () => api.get<Row[]>('/admin/billing/bills', { params: { status: mode === 'ALL' ? undefined : mode, cycleId: cycleId || undefined, schemeId: schemeId || undefined } }).then((r) => r.data),
  });
  const all = bills.data ?? [];
  const wings = useMemo(() => [...new Set(all.map((b) => b.wing).filter(Boolean))].sort() as string[], [all]);
  const byStatus = (s: string) => (s === 'ACTIVE' ? all.filter((b) => b.status !== 'CANCELLED') : s === 'UNPAID' ? all.filter((b) => ['OPEN', 'PARTIAL'].includes(b.status)) : all.filter((b) => b.status === s));
  const rows = (mode === 'ALL' ? byStatus(status) : all).filter((b) => (!wing || b.wing === wing) && matches(b, search));
  const exportCols = [
    { key: 'bill_no', label: 'Bill no' }, { key: 'bill_date', label: 'Date' }, { key: 'unit', label: 'Unit' }, { key: 'owner_names', label: 'Owner' },
    { key: 'cycle_name', label: 'Cycle' }, { key: 'bill_type', label: 'Type' }, { key: 'subtotal', label: 'Charges' }, { key: 'total', label: 'Total' },
    { key: 'paid_amount', label: 'Paid' }, { key: 'balance', label: 'Balance' }, { key: 'status', label: 'Status' }, { key: 'due_date', label: 'Due' },
    ...(mode === 'CANCELLED' ? [{ key: 'cancel_reason', label: 'Cancel reason' }] : []),
  ];

  return (
    <>
      {mode === 'ALL' && (
        <StatGrid>
          <MiniStat label="Billed" value={money(sum(byStatus('ACTIVE'), 'total'))} sub={`${byStatus('ACTIVE').length} bills`} color="#1565c0" onClick={() => setStatus('ACTIVE')} active={status === 'ACTIVE'} />
          <MiniStat label="Collected" value={money(sum(byStatus('ACTIVE'), 'paid_amount'))} color="#2e7d32" onClick={() => setStatus('PAID')} active={status === 'PAID'} />
          <MiniStat label="Outstanding" value={money(sum(byStatus('UNPAID'), 'balance'))} sub={`${byStatus('UNPAID').length} unpaid`} color="#ef6c00" onClick={() => setStatus('UNPAID')} active={status === 'UNPAID'} />
          <MiniStat label="Cancelled" value={byStatus('CANCELLED').length} color="#9e9e9e" onClick={() => setStatus('CANCELLED')} active={status === 'CANCELLED'} />
        </StatGrid>
      )}
      {mode === 'PAID' && <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#2e7d32">Bills fully settled by receipts, advances or credit notes. Click a bill to see which receipts paid it.</Hint>}
      {mode === 'CANCELLED' && <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#757575">Cancelled bills stay on record with their reason. Cancelling reverses the bill's journal and frees any receipts, which are re-applied to the unit's other dues.</Hint>}
      <Panel>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            {mode === 'ALL' && <FilterChips value={status} onChange={setStatus} options={[
              { value: 'ACTIVE', label: 'All', count: byStatus('ACTIVE').length }, { value: 'UNPAID', label: 'Unpaid', count: byStatus('UNPAID').length },
              { value: 'PARTIAL', label: 'Part paid', count: byStatus('PARTIAL').length }, { value: 'PAID', label: 'Paid', count: byStatus('PAID').length },
              { value: 'CANCELLED', label: 'Cancelled', count: byStatus('CANCELLED').length }]} />}
            <TextField select size="small" label="Cycle" value={cycleId} sx={{ minWidth: 180, bgcolor: '#fff' }}
              onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('cycle', e.target.value); else p.delete('cycle'); setParams(p); }}>
              <MenuItem value="">All cycles</MenuItem>
              {(cycles.data ?? []).map((c) => <MenuItem key={c.id} value={String(c.id)}>{c.name}</MenuItem>)}
            </TextField>
            {!!schemes.data?.length && (
              <TextField select size="small" label="Scheme" value={schemeId} onChange={(e) => setSchemeId(e.target.value)} sx={{ minWidth: 150, bgcolor: '#fff' }}>
                <MenuItem value="">All schemes</MenuItem>
                {schemes.data.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}</MenuItem>)}
              </TextField>
            )}
            {wings.length > 1 && (
              <TextField select size="small" label="Wing" value={wing} onChange={(e) => setWing(e.target.value)} sx={{ minWidth: 130, bgcolor: '#fff' }}>
                <MenuItem value="">All wings</MenuItem>
                {wings.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
              </TextField>
            )}
          </Stack>
          <Stack direction="row" spacing={1}>
            <SearchField value={search} onChange={setSearch} placeholder="Bill no, unit or owner" />
            <Button startIcon={<DownloadRoundedIcon />} onClick={() => downloadCsv(`bills-${mode.toLowerCase()}-${today()}.csv`, exportCols, rows)}>Export</Button>
          </Stack>
        </Stack>
        <DataTable rows={bills.isLoading ? undefined : rows} onRowClick={(b) => setSelId(b.id)} selectedId={selId ?? undefined} pageSize={25}
          empty={mode === 'CANCELLED' ? 'No cancelled bills.' : mode === 'PAID' ? 'No fully paid bills yet.' : 'No bills match.'}
          accent={(b) => STATUS_COLORS[b.status]}
          footer={{ bill_no: `${rows.length} bills`, total: money(sum(rows, 'total')), balance: money(sum(rows, 'balance')) }}
          columns={[
            { key: 'bill_no', label: 'Bill', render: (b) => <Box><Typography variant="body2" fontWeight={700}>{b.bill_no}</Typography><Typography variant="caption" color="text.secondary">{dateStr(b.bill_date)}{b.bill_type === 'ADHOC' ? ' · ad hoc' : ''}</Typography></Box> },
            { key: 'unit', label: 'Unit / owner', render: (b) => <Box sx={{ maxWidth: 260 }}><Typography variant="body2" fontWeight={700}>{b.unit}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{b.owner_names ?? ''}</Typography></Box> },
            { key: 'cycle_name', label: 'Cycle', hide: 'xl', render: (b) => b.cycle_name ?? <Typography variant="caption" color="text.secondary">Ad hoc</Typography> },
            { key: 'total', label: 'Amount', align: 'right', render: (b) => <b>{money(b.total)}</b> },
            ...(mode === 'CANCELLED'
              ? [{ key: 'cancel_reason', label: 'Reason', render: (b: Row) => <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>{b.cancel_reason}</Typography> }]
              : [{ key: 'balance', label: 'Balance', align: 'right' as const, render: (b: Row) => (Number(b.balance) > 0 ? <Typography variant="body2" color="warning.dark" fontWeight={700}>{money(b.balance)}</Typography> : <Typography variant="body2" color="text.secondary">—</Typography>) }]),
            { key: 'status', label: 'Status', render: (b) => <StatusPill status={b.status} /> },
          ]} />
      </Panel>
      <BillDrawer id={selId} onClose={() => setSelId(null)} canCancel={committee} />
    </>
  );
}

function BillDrawer({ id, onClose, canCancel }: { id: number | null; onClose: () => void; canCancel: boolean }) {
  const nav = useNavigate();
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const q = useQuery({ queryKey: ['bill', id], enabled: !!id, queryFn: () => api.get<Row>(`/admin/billing/bills/${id}`).then((r) => r.data) });
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [receipt, setReceipt] = useState(false);
  const b = q.data;
  const cancel = useMutation({
    mutationFn: () => api.post(`/admin/billing/bills/${id}/cancel`, { reason }),
    onSuccess: () => { toast.ok('Bill cancelled and journal reversed'); setCancelling(false); setReason(''); refresh(); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const email = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/bills/email', { billIds: [id] }).then((r) => r.data),
    onSuccess: (d) => (d.notConfigured ? toast.fail('E-mail is not configured on the server') : d.sent ? toast.ok('Bill queued for e-mail — see Settings → Notifications') : toast.fail(d.noEmail ? 'No owner e-mail on file' : 'Sending failed')),
    onError: (e) => toast.fail(errMsg(e)),
  });
  const paidPct = b ? Math.min(100, (Number(b.paid_amount) / Math.max(1, Number(b.total))) * 100) : 0;
  return (
    <>
      <DetailDrawer open={!!id} onClose={onClose} width={500} title={b ? b.bill_no : 'Loading…'} subtitle={b ? `${b.unit} · ${b.owner_names ?? ''}` : ''}
        avatar={b && <NameAvatar name={b.owner_names} size={44} />}
        chips={b && <><StatusPill status={b.status} />{b.cycle_name && <StatusPill status="CLOSED" label={b.cycle_name} />}{b.emailed_at && <StatusPill status="GENERATED" label="E-mailed" />}</>}
        actions={b && <>
          <Button variant="contained" startIcon={<PrintRoundedIcon />} onClick={() => nav(`/admin/bills/${b.id}`)}>Open / print</Button>
          {canWrite && b.status !== 'CANCELLED' && Number(b.balance) > 0 && <Button variant="outlined" onClick={() => setReceipt(true)}>Record receipt</Button>}
          {b.status !== 'CANCELLED' && canWrite && <Button variant="outlined" onClick={() => email.mutate()} disabled={email.isPending}>E-mail</Button>}
          {b.status !== 'CANCELLED' && canCancel && <Button color="error" onClick={() => setCancelling(true)}>Cancel bill</Button>}
        </>}>
        {b && <>
          {b.status === 'CANCELLED' && <Alert severity="warning" sx={{ mb: 2 }}>Cancelled on {dateStr(b.cancelled_at)} — {b.cancel_reason}</Alert>}
          <DrawerSection title="Payment">
            <Stack direction="row" justifyContent="space-between"><Typography variant="body2">Paid {money(b.paid_amount)} of {money(b.total)}</Typography><Typography variant="body2" fontWeight={700}>Balance {money(b.balance)}</Typography></Stack>
            <LinearProgress variant="determinate" value={paidPct} color={paidPct >= 100 ? 'success' : 'warning'} sx={{ height: 8, borderRadius: 4, mt: 1 }} />
          </DrawerSection>
          <ItemsTable items={b.items ?? []} subtotal={b.subtotal} gst={Number(b.cgst ?? 0) + Number(b.sgst ?? 0)} total={b.total} />
          <DrawerSection title="Bill">
            <KV label="Bill date" value={dateStr(b.bill_date)} />
            <KV label="Due date" value={dateStr(b.due_date)} />
            <KV label="Period" value={b.period_start ? `${dateStr(b.period_start)} – ${dateStr(b.period_end)}` : 'Ad hoc'} />
            <KV label="Unit type" value={b.unit_type_name} />
            <KV label="Previous balance" value={money(b.previous_balance)} />
            <KV label="Total payable" value={money(b.total_payable)} />
            <KV label="Remarks" value={b.remarks} />
          </DrawerSection>
        </>}
      </DetailDrawer>
      <FormDialog open={cancelling} title={`Cancel ${b?.bill_no ?? ''}`} onClose={() => setCancelling(false)} onSubmit={() => cancel.mutate()} busy={cancel.isPending} submitLabel="Cancel bill">
        <Alert severity="warning">The bill's journal entry is reversed and any receipts adjusted to it are re-applied to the unit's other dues (or kept as advance). This cannot be undone.</Alert>
        <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required multiline minRows={2} />
      </FormDialog>
      {b && <ReceiptDialog open={receipt} onClose={() => { setReceipt(false); refresh(); q.refetch(); }} fixedPropertyId={b.property_id} />}
    </>
  );
}

// ================================================================ current outstanding (ageing)
export function Outstanding() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['billing-outstanding'], queryFn: () => api.get<Row[]>('/admin/billing/outstanding').then((r) => r.data) });
  const [bucket, setBucket] = useState('DUE');
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Row | null>(null);
  const all = q.data ?? [];
  const buckets: Record<string, (r: Row) => boolean> = {
    DUE: (r) => Number(r.due) > 0, D30: (r) => Number(r.d30) > 0, D90: (r) => Number(r.d90) > 0, D180: (r) => Number(r.d180) + Number(r.d180p) > 0,
    ADV: (r) => Number(r.ledger_balance) < 0, ALL: () => true,
  };
  const rows = all.filter(buckets[bucket]).filter((r) => !search || `${r.unit} ${r.owner_names ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const bar = (r: Row) => {
    const t = Math.max(1, Number(r.due));
    const seg = [['not_due', '#90caf9'], ['d30', '#ffb74d'], ['d90', '#ff8a65'], ['d180', '#e57373'], ['d180p', '#b71c1c']] as const;
    return <Stack direction="row" sx={{ width: 120, height: 8, borderRadius: 4, overflow: 'hidden', bgcolor: '#eceff1' }}>{seg.map(([k, c]) => <Box key={k} sx={{ width: `${(Number(r[k]) / t) * 100}%`, bgcolor: c }} />)}</Stack>;
  };
  return (
    <>
      <StatGrid>
        <MiniStat label="Total outstanding" value={money(sum(all, 'due'))} sub={`${all.filter(buckets.DUE).length} units`} color="#ef6c00" onClick={() => setBucket('DUE')} active={bucket === 'DUE'} />
        <MiniStat label="Overdue 1–30 days" value={money(sum(all, 'd30'))} color="#f9a825" onClick={() => setBucket('D30')} active={bucket === 'D30'} />
        <MiniStat label="31–90 days" value={money(sum(all, 'd90'))} color="#e64a19" onClick={() => setBucket('D90')} active={bucket === 'D90'} />
        <MiniStat label="Over 90 days" value={money(sum(all, 'd180') + sum(all, 'd180p'))} color="#b71c1c" onClick={() => setBucket('D180')} active={bucket === 'D180'} />
      </StatGrid>
      <Panel>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5} sx={{ mb: 1.5 }}>
          <FilterChips value={bucket} onChange={setBucket} options={[
            { value: 'DUE', label: 'With dues', count: all.filter(buckets.DUE).length }, { value: 'ADV', label: 'In advance', count: all.filter(buckets.ADV).length },
            { value: 'ALL', label: 'All units', count: all.length }]} />
          <Stack direction="row" spacing={1}>
            <SearchField value={search} onChange={setSearch} placeholder="Unit or owner" />
            <Button startIcon={<DownloadRoundedIcon />} onClick={() => downloadCsv(`outstanding-${today()}.csv`, [
              { key: 'unit', label: 'Unit' }, { key: 'owner_names', label: 'Owner' }, { key: 'due', label: 'Due' }, { key: 'not_due', label: 'Not yet due' }, { key: 'd30', label: '1-30' },
              { key: 'd90', label: '31-90' }, { key: 'd180', label: '91-180' }, { key: 'd180p', label: '180+' }, { key: 'ledger_balance', label: 'Ledger balance' }, { key: 'last_payment', label: 'Last payment' }], rows)}>Export</Button>
          </Stack>
        </Stack>
        <DataTable rows={q.isLoading ? undefined : rows} onRowClick={setSel} pageSize={25} empty="No units here."
          accent={(r) => (Number(r.d180) + Number(r.d180p) > 0 ? '#b71c1c' : Number(r.d90) > 0 ? '#e64a19' : Number(r.d30) > 0 ? '#f9a825' : Number(r.due) > 0 ? '#90caf9' : '#2e7d32')}
          footer={{ unit: `${rows.length} units`, due: money(sum(rows, 'due')) }}
          columns={[
            { key: 'unit', label: 'Unit / owner', render: (r) => <Box sx={{ maxWidth: 260 }}><Typography variant="body2" fontWeight={700}>{r.unit} {r.deferred && <StatusPill status="ACTIVE" label="Deferred" />}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{r.owner_names ?? ''}</Typography></Box> },
            { key: 'ageing', label: 'Ageing', hide: 'sm', render: bar },
            { key: 'open_bills', label: 'Bills', align: 'right', hide: 'md' },
            { key: 'last_payment', label: 'Last paid', hide: 'md', render: (r) => (r.last_payment ? dateStr(r.last_payment) : '—') },
            { key: 'due', label: 'Due', align: 'right', render: (r) => (Number(r.due) > 0 ? <Typography variant="body2" fontWeight={800} color="warning.dark">{money(r.due)}</Typography> : Number(r.ledger_balance) < 0 ? <Typography variant="body2" color="success.main">Adv {money(-Number(r.ledger_balance))}</Typography> : '—') },
          ]} />
      </Panel>
      <DetailDrawer open={!!sel} onClose={() => setSel(null)} title={sel?.unit} subtitle={sel?.owner_names} avatar={sel && <NameAvatar name={sel.owner_names} size={44} />}
        chips={sel && <>{sel.unit_type_name && <StatusPill status="CLOSED" label={sel.unit_type_name} />}{sel.deferred && <StatusPill status="ACTIVE" label="Deferred" />}</>}
        actions={sel && <><Button variant="contained" onClick={() => nav(`/admin/properties/${sel.property_id}`)}>Open unit ledger</Button>
          <Button variant="outlined" onClick={() => nav(`/admin/billing/register`)}>Bill register</Button></>}>
        {sel && <>
          <DrawerSection title="Ageing">
            <KV label="Total due" value={money(sel.due)} />
            <KV label="Not yet due" value={money(sel.not_due)} />
            <KV label="1–30 days" value={money(sel.d30)} />
            <KV label="31–90 days" value={money(sel.d90)} />
            <KV label="91–180 days" value={money(sel.d180)} />
            <KV label="Over 180 days" value={money(sel.d180p)} />
          </DrawerSection>
          <DrawerSection title="Activity">
            <KV label="Open bills" value={sel.open_bills} />
            <KV label="Oldest due date" value={sel.oldest_due ? dateStr(sel.oldest_due) : '—'} />
            <KV label="Ledger balance" value={money(sel.ledger_balance)} />
            <KV label="Last payment" value={sel.last_payment ? dateStr(sel.last_payment) : '—'} />
            <KV label="Last reminder" value={sel.last_reminder ? dateStr(sel.last_reminder) : '—'} />
          </DrawerSection>
        </>}
      </DetailDrawer>
    </>
  );
}

// ================================================================ deferment list
export function Deferments() {
  const toast = useToast();
  const refresh = useRefresh();
  const { committee } = usePerms();
  const units = useUnits();
  const q = useQuery({ queryKey: ['billing-deferments'], queryFn: () => api.get<Row[]>('/admin/billing/deferments').then((r) => r.data) });
  const [filter, setFilter] = useState('ACTIVE');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ unit: null as Row | null, fromDate: today(), untilDate: '', amount: '', waiveInterest: true, skipReminders: true, reason: '' });
  const add = useMutation({
    mutationFn: () => api.post('/admin/billing/deferments', { propertyId: f.unit?.id, fromDate: f.fromDate, untilDate: f.untilDate, amount: f.amount ? Number(f.amount) : null, waiveInterest: f.waiveInterest, skipReminders: f.skipReminders, reason: f.reason }),
    onSuccess: () => { toast.ok('Deferment granted'); setOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const end = useMutation({
    mutationFn: (id: number) => api.post(`/admin/billing/deferments/${id}/end`),
    onSuccess: () => { toast.ok('Deferment ended'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const all = q.data ?? [];
  const rows = all.filter((d) => filter === 'ALL' || d.status === filter);
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#ef6c00">
        A deferment gives a member extra time to pay (hardship, dispute, insurance claim). While active, the unit can be excused from <b>interest on arrears</b> and from <b>payment reminders</b>.
      </Hint>
      <Panel title={<FilterChips value={filter} onChange={setFilter} options={[{ value: 'ACTIVE', label: 'Active', count: all.filter((d) => d.status === 'ACTIVE').length }, { value: 'ENDED', label: 'Ended', count: all.filter((d) => d.status === 'ENDED').length }, { value: 'ALL', label: 'All', count: all.length }]} />}
        actions={committee && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setOpen(true)}>Grant deferment</Button>}>
        <DataTable rows={rows} empty="No deferments." accent={(d) => (d.status !== 'ACTIVE' ? '#9e9e9e' : d.expired ? '#c62828' : '#7b1fa2')}
          columns={[
            { key: 'unit', label: 'Unit / owner', render: (d) => <Box><Typography variant="body2" fontWeight={700}>{d.unit}</Typography><Typography variant="caption" color="text.secondary">{d.owner_names}</Typography></Box> },
            { key: 'until_date', label: 'Until', render: (d) => <span>{dateStr(d.until_date)}{d.expired && <Typography variant="caption" color="error" display="block">Expired</Typography>}</span> },
            { key: 'current_due', label: 'Current due', align: 'right', render: (d) => money(d.current_due) },
            { key: 'flags', label: 'Relief', hide: 'sm', render: (d) => [d.waive_interest && 'No interest', d.skip_reminders && 'No reminders'].filter(Boolean).join(' · ') || '—' },
            { key: 'reason', label: 'Reason', hide: 'md', render: (d) => <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>{d.reason}</Typography> },
            { key: 'status', label: '', render: (d) => (committee && d.status === 'ACTIVE' ? <Button size="small" onClick={() => { if (window.confirm('End this deferment now?')) end.mutate(d.id); }}>End</Button> : <StatusPill status={d.status} />) },
          ]} />
      </Panel>
      <FormDialog open={open} title="Grant deferment" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending} submitLabel="Grant">
        <Autocomplete options={units.data ?? []} value={f.unit} onChange={(_, v) => setF({ ...f, unit: v })} getOptionLabel={(p) => `${unitLabel(p)}${p.owners ? ` — ${p.owners}` : ''}`}
          isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Unit" required />} />
        <Stack direction="row" spacing={2}>
          <TextField fullWidth label="From" type="date" value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField fullWidth label="Until" type="date" value={f.untilDate} onChange={(e) => setF({ ...f, untilDate: e.target.value })} InputLabelProps={{ shrink: true }} required />
        </Stack>
        <TextField label="Amount deferred (optional, ₹)" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <FormControlLabel control={<Checkbox checked={f.waiveInterest} onChange={(e) => setF({ ...f, waiveInterest: e.target.checked })} />} label="Waive interest on arrears during the deferment" />
        <FormControlLabel control={<Checkbox checked={f.skipReminders} onChange={(e) => setF({ ...f, skipReminders: e.target.checked })} />} label="Don't send payment reminders" />
        <TextField label="Reason / committee resolution" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required multiline minRows={2} />
      </FormDialog>
    </>
  );
}

// ================================================================ parking data
export function ParkingData() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['parking-data'], queryFn: () => api.get<Row[]>('/admin/billing/parking-data').then((r) => r.data) });
  const [type, setType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const { canWrite } = usePerms();
  const all = q.data ?? [];
  const rows = all.filter((v) => (type === 'ALL' || v.vehicle_type === type) && (!search || `${v.unit} ${v.reg_no ?? ''} ${v.owner_names ?? ''} ${v.parking_slot ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const monthly = all.reduce((a, v) => a + (v.is_billable ? Number(v.slab_rate ?? 0) : 0), 0);
  return (
    <>
      <StatGrid>
        <MiniStat label="Cars" value={all.filter((v) => v.vehicle_type === 'CAR').length} color="#1565c0" icon={<DirectionsCarRoundedIcon />} onClick={() => setType('CAR')} active={type === 'CAR'} />
        <MiniStat label="Two-wheelers" value={all.filter((v) => v.vehicle_type === 'TWO_WHEELER').length} color="#00897b" icon={<TwoWheelerRoundedIcon />} onClick={() => setType('TWO_WHEELER')} active={type === 'TWO_WHEELER'} />
        <MiniStat label="Billable" value={all.filter((v) => v.is_billable).length} color="#7b1fa2" onClick={() => setType('ALL')} active={type === 'ALL'} />
        <MiniStat label="Parking per month" value={money(monthly)} color="#ef6c00" sub="At current slab rates" />
      </StatGrid>
      {importing && <ParkingImport onClose={() => { setImporting(false); q.refetch(); }} />}
      <Panel actions={<><SearchField value={search} onChange={setSearch} placeholder="Unit, number or slot" />
        {canWrite && <Button variant="contained" startIcon={<UploadFileRoundedIcon />} onClick={() => setImporting(true)}>Import parking</Button>}
        <Button startIcon={<DownloadRoundedIcon />} onClick={() => downloadCsv('parking.csv', [{ key: 'unit', label: 'Unit' }, { key: 'owner_names', label: 'Owner' }, { key: 'vehicle_type', label: 'Type' }, { key: 'reg_no', label: 'Reg no' }, { key: 'parking_slot', label: 'Slot' }, { key: 'billing_seq', label: 'Vehicle #' }, { key: 'slab_rate', label: 'Rate' }], rows)}>Export</Button></>}
        title="Vehicles & parking charges" subtitle="The 1st, 2nd, 3rd vehicle of each type per unit is charged at its slab rate (set under Charge heads → Parking)">
        <DataTable rows={q.isLoading ? undefined : rows} pageSize={25} onRowClick={(v) => nav(`/admin/properties/${v.property_id}`)} empty="No vehicles registered."
          accent={(v) => (v.vehicle_type === 'CAR' ? '#1565c0' : '#00897b')}
          columns={[
            { key: 'unit', label: 'Unit', render: (v) => <b>{v.unit}</b> },
            { key: 'reg_no', label: 'Vehicle', render: (v) => <Box><Typography variant="body2" fontWeight={600}>{v.reg_no || '—'}</Typography><Typography variant="caption" color="text.secondary">{v.vehicle_type === 'CAR' ? 'Car' : v.vehicle_type === 'TWO_WHEELER' ? 'Two-wheeler' : 'Other'}{v.make_model ? ` · ${v.make_model}` : ''}</Typography></Box> },
            { key: 'owner_names', label: 'Owner', hide: 'md' },
            { key: 'parking_slot', label: 'Slot', hide: 'sm' },
            { key: 'billing_seq', label: 'Charged as', render: (v) => (v.is_billable ? `Vehicle ${v.billing_seq}` : <Typography variant="caption" color="text.secondary">Not billed</Typography>) },
            { key: 'slab_rate', label: 'Rate', align: 'right', render: (v) => (v.is_billable && v.slab_rate != null ? money(v.slab_rate) : '—') },
          ]} />
      </Panel>
    </>
  );
}

// ================================================================ parking import (CSV)
function ParkingImport({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [csv, setCsv] = useState('');
  const [replace, setReplace] = useState(false);
  const [result, setResult] = useState<Row | null>(null);
  const run = useMutation({
    mutationFn: (commit: boolean) => api.post<Row>('/admin/billing/parking-data/import', { csv, commit, replace }).then((r) => r.data),
    onSuccess: (d) => {
      setResult(d);
      if (d.committed) { toast.ok(`Parking updated: ${d.added} added, ${d.updated} updated, ${d.removed} removed`); refresh(); onClose(); }
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const file = (f?: File) => { if (f) f.text().then((t) => { setCsv(t); setResult(null); }); };
  const sample = 'unit,type,reg_no,make_model,slot,billable\nA-101,Car,MH 01 AB 1234,Swift,P-12,yes\nA-101,Two-wheeler,MH 01 CD 5678,Activa,,yes\nB-202,Car,MH 02 EF 9012,,P-30,no';
  const ACTION: Record<string, string> = { ADD: '#2e7d32', UPDATE: '#1565c0', MOVE: '#6a1b9a', REMOVE: '#ef6c00', ERROR: '#c62828' };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Import parking data</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            CSV with a header row: <b>unit</b> (e.g. Krishna-501, or separate <b>wing</b> + <b>flat</b> columns), <b>type</b> (car / two-wheeler / other),
            <b> reg_no</b>, and optionally <b>make_model</b>, <b>slot</b>, <b>billable</b> (yes / no). Tip: <i>Export</i> on this page gives a file in this format —
            edit it and import it back. A vehicle number already on record is updated (or moved to the unit in the file).
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <Button variant="outlined" component="label" startIcon={<UploadFileRoundedIcon />}>Choose CSV<input hidden type="file" accept=".csv,text/csv" onChange={(e) => file(e.target.files?.[0])} /></Button>
            <Button startIcon={<DownloadRoundedIcon />} onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([sample], { type: 'text/csv' })); a.download = 'parking-template.csv'; a.click(); }}>Template</Button>
            <FormControlLabel control={<Checkbox checked={replace} onChange={(e) => { setReplace(e.target.checked); setResult(null); }} />}
              label="Remove vehicles of these units that are not in the file" />
          </Stack>
          <TextField multiline minRows={4} maxRows={10} label="…or paste CSV here" value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 13 } }} />
          {result && (
            <>
              <Alert severity={result.errors ? 'error' : 'success'}>
                {result.added} to add · {result.updated} to update · {result.removed} to remove{result.errors ? ` · ${result.errors} row(s) with errors — fix them and preview again` : ''}
              </Alert>
              <DataTable rows={(result.rows as Row[]).map((r, i) => ({ ...r, id: i }))} dense pageSize={10} accent={(r) => ACTION[r.action] ?? '#90a4ae'}
                columns={[
                  { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
                  { key: 'reg_no', label: 'Vehicle', render: (r) => <Box><Typography variant="body2" fontWeight={600}>{r.reg_no || '—'}</Typography><Typography variant="caption" color="text.secondary">{r.vehicle_type === 'TWO_WHEELER' ? 'Two-wheeler' : r.vehicle_type === 'CAR' ? 'Car' : r.vehicle_type ? 'Other' : ''}{r.make_model ? ` · ${r.make_model}` : ''}</Typography></Box> },
                  { key: 'parking_slot', label: 'Slot', hide: 'sm' },
                  { key: 'action', label: 'Result', render: (r) => <Typography variant="body2" fontWeight={700} sx={{ color: ACTION[r.action] }}>{r.action === 'ERROR' ? r.error : `${r.action.charAt(0)}${r.action.slice(1).toLowerCase()}${r.note ? ` · ${r.note}` : ''}`}</Typography> },
                ]} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="outlined" disabled={!csv.trim() || run.isPending} onClick={() => run.mutate(false)}>Preview</Button>
        <Button variant="contained" disabled={!result || result.errors > 0 || run.isPending} onClick={() => run.mutate(true)}>Import</Button>
      </DialogActions>
    </Dialog>
  );
}
