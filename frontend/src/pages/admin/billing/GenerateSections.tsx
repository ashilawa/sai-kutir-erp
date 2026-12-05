import { Alert, Autocomplete, Box, Button, Checkbox, Chip, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../../api';
import { FormDialog, useToast } from '../../../components/common';
import DataTable from '../../../components/DataTable';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, StatGrid, StatusPill, sum } from '../../../components/ui';
import { Hint, Panel, parseItems, unitLabel, useCycles, useHeads, useIncomeAccounts, usePerms, useRefresh, useSchemes, useUnits } from './shared';

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function cycleDefaults(freq: string, dueDays = 15) {
  const t = new Date();
  const startMonth = freq === 'QUARTERLY' ? t.getMonth() - ((((t.getMonth() - 3) % 3) + 3) % 3) : t.getMonth();
  const first = new Date(t.getFullYear(), startMonth, 1);
  const last = new Date(t.getFullYear(), startMonth + (freq === 'QUARTERLY' ? 3 : 1), 0);
  const due = new Date(first); due.setDate(due.getDate() + dueDays);
  const fyQ = Math.floor(((first.getMonth() + 9) % 12) / 3) + 1;
  const name = freq === 'QUARTERLY'
    ? `Q${fyQ} ${first.toLocaleString('en-IN', { month: 'short' })}–${last.toLocaleString('en-IN', { month: 'short', year: 'numeric' })}`
    : first.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
  return { name, frequency: freq, periodStart: iso(first), periodEnd: iso(last), billDate: iso(first), dueDate: iso(due), schemeId: '', autoGenerateOn: '', generateMode: 'FINAL' };
}

const cycleStatus = (c: Row) => (c.status === 'DRAFT' && c.auto_generate_on ? <StatusPill status="PENDING" label={`Scheduled ${dateStr(c.auto_generate_on)}`} /> : <StatusPill status={c.status} />);
const schemeChip = (c: Row) => (c.scheme_name ? <Chip size="small" variant="outlined" color="secondary" label={c.scheme_name} /> : <Typography variant="caption" color="text.secondary">All units</Typography>);

// ================================================================ scheduler
export function Scheduler() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const cycles = useCycles();
  const schemes = useSchemes();
  const [plan, setPlan] = useState({ schemeId: '', frequency: 'QUARTERLY', fromDate: today(), cycles: '4', billDay: '1', dueDays: '15', schedule: true, generateMode: 'FINAL' });
  const [planOpen, setPlanOpen] = useState(false);
  const [sched, setSched] = useState<Row | null>(null);
  const [sf, setSf] = useState({ autoGenerateOn: '', generateMode: 'FINAL' });
  const doPlan = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/cycles/plan', {
      ...plan, schemeId: plan.schemeId ? Number(plan.schemeId) : null, cycles: Number(plan.cycles), billDay: Number(plan.billDay), dueDays: Number(plan.dueDays),
    }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.created} cycle(s) created${d.skipped?.length ? `, ${d.skipped.length} skipped` : ''}`); setPlanOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const save = useMutation({
    mutationFn: () => api.put(`/admin/billing/cycles/${sched!.id}/schedule`, { autoGenerateOn: sf.autoGenerateOn || null, generateMode: sf.generateMode }),
    onSuccess: () => { toast.ok(sf.autoGenerateOn ? 'Scheduled' : 'Schedule removed'); setSched(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const run = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/scheduler/run').then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.cyclesProcessed} due cycle(s) processed`); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const rows = cycles.data ?? [];
  const upcoming = rows.filter((c) => c.auto_generate_on && ['DRAFT', 'PROFORMA'].includes(c.status));

  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />}>
        Plan the year's cycles in one go and let the system generate them on their bill date (checked daily at 6:15 am). Choose <b>Proforma</b> to have draft bills ready for review
        — you then post them from “Post bills”. Each scheme can follow its own schedule.
      </Hint>
      <StatGrid>
        <MiniStat label="Scheduled" value={upcoming.length} color="#1565c0" icon={<PlayArrowRoundedIcon />} sub={upcoming[0] ? `Next ${dateStr(upcoming[0].auto_generate_on)}` : 'Nothing scheduled'} />
        <MiniStat label="Draft cycles" value={rows.filter((c) => c.status === 'DRAFT').length} color="#78909c" />
        <MiniStat label="Proforma ready" value={rows.filter((c) => c.status === 'PROFORMA').length} color="#7b1fa2" />
        <MiniStat label="Posted" value={rows.filter((c) => c.status === 'GENERATED').length} color="#2e7d32" />
      </StatGrid>
      <Panel title="Cycles & schedule" actions={canWrite && <>
        <Button variant="outlined" startIcon={<PlayArrowRoundedIcon />} onClick={() => run.mutate()} disabled={run.isPending}>Run due now</Button>
        <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setPlanOpen(true)}>Plan cycles</Button>
      </>}>
        <DataTable rows={rows} pageSize={15} empty="No cycles. Use “Plan cycles” to create the next quarters or months."
          onRowClick={canWrite ? (c) => { if (['DRAFT', 'PROFORMA'].includes(c.status)) { setSched(c); setSf({ autoGenerateOn: c.auto_generate_on ?? '', generateMode: c.generate_mode ?? 'FINAL' }); } } : undefined}
          accent={(c) => (c.status === 'GENERATED' ? '#2e7d32' : c.status === 'PROFORMA' ? '#7b1fa2' : c.auto_generate_on ? '#1565c0' : '#b0bec5')}
          columns={[
            { key: 'name', label: 'Cycle', render: (c) => <Typography variant="body2" fontWeight={700}>{c.name}</Typography> },
            { key: 'scheme_name', label: 'Scheme', hide: 'sm', render: schemeChip },
            { key: 'period', label: 'Period', hide: 'md', render: (c) => `${dateStr(c.period_start)} – ${dateStr(c.period_end)}` },
            { key: 'auto_generate_on', label: 'Auto-generate', render: (c) => (c.auto_generate_on ? <span>{dateStr(c.auto_generate_on)} <Typography component="span" variant="caption" color="text.secondary">· {c.generate_mode === 'PROFORMA' ? 'proforma' : 'final'}</Typography></span> : '—') },
            { key: 'auto_run_result', label: 'Last run', hide: 'md', render: (c) => <Typography variant="caption" color="text.secondary">{c.auto_run_result ?? ''}</Typography> },
            { key: 'status', label: 'Status', render: cycleStatus },
          ]} />
      </Panel>
      <FormDialog open={planOpen} title="Plan billing cycles" onClose={() => setPlanOpen(false)} onSubmit={() => doPlan.mutate()} busy={doPlan.isPending} submitLabel="Create cycles">
        <TextField select label="Scheme" value={plan.schemeId} onChange={(e) => {
          const s = (schemes.data ?? []).find((x) => String(x.id) === e.target.value);
          setPlan({ ...plan, schemeId: e.target.value, frequency: s?.frequency ?? plan.frequency, dueDays: String(s?.due_days ?? plan.dueDays) });
        }}>
          <MenuItem value="">All units (no scheme)</MenuItem>
          {(schemes.data ?? []).filter((s) => s.is_active).map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}</MenuItem>)}
        </TextField>
        <Stack direction="row" spacing={2}>
          <TextField select fullWidth label="Frequency" value={plan.frequency} onChange={(e) => setPlan({ ...plan, frequency: e.target.value })}>
            <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
          </TextField>
          <TextField fullWidth label="How many cycles" type="number" value={plan.cycles} onChange={(e) => setPlan({ ...plan, cycles: e.target.value })} />
        </Stack>
        <TextField label="Starting from (month)" type="date" value={plan.fromDate} onChange={(e) => setPlan({ ...plan, fromDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <Stack direction="row" spacing={2}>
          <TextField fullWidth label="Bill day of month" type="number" value={plan.billDay} onChange={(e) => setPlan({ ...plan, billDay: e.target.value })} />
          <TextField fullWidth label="Due after (days)" type="number" value={plan.dueDays} onChange={(e) => setPlan({ ...plan, dueDays: e.target.value })} />
        </Stack>
        <FormControlLabel control={<Checkbox checked={plan.schedule} onChange={(e) => setPlan({ ...plan, schedule: e.target.checked })} />} label="Generate automatically on each bill date" />
        {plan.schedule && (
          <TextField select label="When it runs, create" value={plan.generateMode} onChange={(e) => setPlan({ ...plan, generateMode: e.target.value })}>
            <MenuItem value="FINAL">Final bills (posted to accounts)</MenuItem>
            <MenuItem value="PROFORMA">Proforma bills (review, then post)</MenuItem>
          </TextField>
        )}
      </FormDialog>
      <FormDialog open={!!sched} title={`Schedule — ${sched?.name ?? ''}`} onClose={() => setSched(null)} onSubmit={() => save.mutate()} busy={save.isPending}>
        <TextField label="Generate on" type="date" value={sf.autoGenerateOn} onChange={(e) => setSf({ ...sf, autoGenerateOn: e.target.value })} InputLabelProps={{ shrink: true }} helperText="Clear the date to stop auto-generation." />
        <TextField select label="Create" value={sf.generateMode} onChange={(e) => setSf({ ...sf, generateMode: e.target.value })}>
          <MenuItem value="FINAL">Final bills</MenuItem><MenuItem value="PROFORMA">Proforma bills</MenuItem>
        </TextField>
      </FormDialog>
    </>
  );
}

// ================================================================ generate bills (cycles)
export function GenerateBills() {
  const toast = useToast();
  const refresh = useRefresh();
  const nav = useNavigate();
  const { canWrite } = usePerms();
  const cycles = useCycles();
  const schemes = useSchemes();
  const [filter, setFilter] = useState('OPEN');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(cycleDefaults('QUARTERLY'));
  const [sel, setSel] = useState<Row | null>(null);
  const [pick, setPick] = useState<Row | null>(null);
  const [picked, setPicked] = useState<Row[]>([]);
  const units = useUnits(!!pick);
  const committee = useQuery({ queryKey: ['committee'], enabled: !!pick, queryFn: () => api.get<Row[]>('/admin/committee').then((r) => r.data) });
  const committeeUnits = () => {
    const names = new Set((committee.data ?? []).flatMap((c) => String(c.units ?? '').split(/,\s*/)).filter(Boolean));
    return (units.data ?? []).filter((u) => names.has(unitLabel(u)));
  };
  const genSome = useMutation({
    mutationFn: () => api.post<Row>(`/admin/billing/cycles/${pick!.id}/generate`, { propertyIds: picked.map((u) => u.id) }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.billsCreated} bills generated for the selected units`); setPick(null); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const create = useMutation({
    mutationFn: () => api.post('/admin/billing/cycles', { ...f, schemeId: f.schemeId ? Number(f.schemeId) : null, autoGenerateOn: f.autoGenerateOn || null }),
    onSuccess: () => { toast.ok('Cycle created'); setOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const gen = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/billing/cycles/${id}/generate`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.billsCreated} bills generated`); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const pro = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/billing/cycles/${id}/proforma`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.proformaBills} proforma bills ready for review`); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/billing/cycles/${id}`),
    onSuccess: () => { toast.ok('Cycle deleted'); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const all = cycles.data ?? [];
  const rows = all.filter((c) => filter === 'ALL' || (filter === 'OPEN' ? c.status !== 'CLOSED' && Number(c.bill_count) < Number(c.unit_count) : c.status === filter));

  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />}>
        Create a cycle (optionally for one scheme), then <b>Generate bills</b> to post them to every unit at once, or <b>Proforma</b> to review drafts first.
        Running “Bill missing units” again only bills units that were added later.
      </Hint>
      <Panel title="Billing cycles" actions={canWrite && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => { setF(cycleDefaults('QUARTERLY')); setOpen(true); }}>New cycle</Button>}>
        <Box sx={{ mb: 1.5 }}>
          <FilterChips value={filter} onChange={setFilter} options={[
            { value: 'OPEN', label: 'To bill', count: all.filter((c) => c.status !== 'CLOSED' && Number(c.bill_count) < Number(c.unit_count)).length },
            { value: 'PROFORMA', label: 'Proforma', count: all.filter((c) => c.status === 'PROFORMA').length },
            { value: 'GENERATED', label: 'Posted', count: all.filter((c) => c.status === 'GENERATED').length },
            { value: 'ALL', label: 'All', count: all.length },
          ]} />
        </Box>
        <DataTable rows={rows} onRowClick={setSel} pageSize={15} empty="Nothing here."
          accent={(c) => (c.status === 'GENERATED' ? '#2e7d32' : c.status === 'PROFORMA' ? '#7b1fa2' : '#1565c0')}
          columns={[
            { key: 'name', label: 'Cycle', render: (c) => <Box><Typography variant="body2" fontWeight={700}>{c.name}</Typography><Typography variant="caption" color="text.secondary">Due {dateStr(c.due_date)}</Typography></Box> },
            { key: 'scheme_name', label: 'Scheme', hide: 'sm', render: schemeChip },
            { key: 'bills', label: 'Billed', align: 'right', render: (c) => <span><b>{c.bill_count}</b> / {c.unit_count}</span> },
            { key: 'billed_total', label: 'Amount', align: 'right', render: (c) => (Number(c.billed_total) ? money(c.billed_total) : Number(c.proforma_total) ? <Typography variant="body2" color="secondary.main">{money(c.proforma_total)} draft</Typography> : '—') },
            { key: 'status', label: 'Status', render: cycleStatus },
            { key: 'act', label: '', align: 'right', render: (c) => (canWrite && c.status !== 'CLOSED' && Number(c.bill_count) < Number(c.unit_count) ? (
              <Button size="small" variant="contained" disableElevation disabled={gen.isPending}
                onClick={(e) => { e.stopPropagation(); if (window.confirm(`Generate final bills for “${c.name}”?`)) gen.mutate(c.id); }}>
                {Number(c.bill_count) ? 'Bill missing units' : 'Generate'}</Button>) : null) },
          ]} />
      </Panel>
      <DetailDrawer open={!!sel} onClose={() => setSel(null)} title={sel?.name} subtitle={sel ? `${dateStr(sel.period_start)} – ${dateStr(sel.period_end)}` : ''}
        chips={sel && <>{cycleStatus(sel)}{sel.scheme_name && <Chip size="small" label={sel.scheme_name} />}</>}
        actions={sel && canWrite && sel.status !== 'CLOSED' && <>
          {Number(sel.bill_count) < Number(sel.unit_count) && <Button variant="contained" onClick={() => { if (window.confirm('Generate final bills now?')) gen.mutate(sel.id); }}>Generate final bills</Button>}
          {Number(sel.bill_count) < Number(sel.unit_count) && <Button variant="outlined" onClick={() => { setPicked([]); setPick(sel); }}>Selected units only…</Button>}
          {Number(sel.bill_count) === 0 && <Button variant="outlined" onClick={() => pro.mutate(sel.id)}>{Number(sel.proforma_count) ? 'Refresh proforma' : 'Generate proforma'}</Button>}
          {Number(sel.bill_count) > 0 && <Button variant="outlined" onClick={() => nav(`/admin/billing/register?cycle=${sel.id}`)}>View bills</Button>}
          {Number(sel.bill_count) === 0 && <Button color="error" onClick={() => { if (window.confirm('Delete this cycle?')) del.mutate(sel.id); }}>Delete</Button>}
        </>}>
        {sel && <>
          <DrawerSection title="Cycle">
            <KV label="Frequency" value={sel.frequency === 'QUARTERLY' ? 'Quarterly' : 'Monthly'} />
            <KV label="Bill date" value={dateStr(sel.bill_date)} />
            <KV label="Due date" value={dateStr(sel.due_date)} />
            <KV label="Scheme" value={sel.scheme_name ?? 'All units'} />
            <KV label="Auto-generate" value={sel.auto_generate_on ? `${dateStr(sel.auto_generate_on)} (${sel.generate_mode === 'PROFORMA' ? 'proforma' : 'final'})` : 'Off'} />
          </DrawerSection>
          <DrawerSection title="Bills">
            <KV label="Units in cycle" value={sel.unit_count} />
            <KV label="Bills posted" value={sel.bill_count} />
            <KV label="Billed amount" value={money(sel.billed_total)} />
            <KV label="Proforma drafts" value={Number(sel.proforma_count) ? `${sel.proforma_count} · ${money(sel.proforma_total)}` : '—'} />
          </DrawerSection>
        </>}
      </DetailDrawer>
      <FormDialog open={!!pick} title={`Generate for selected units — ${pick?.name ?? ''}`} onClose={() => setPick(null)}
        onSubmit={() => genSome.mutate()} busy={genSome.isPending} submitLabel={`Generate ${picked.length} bill${picked.length === 1 ? '' : 's'}`}>
        <Alert severity="info">Final bills are posted only for the units you pick (e.g. a sample run for committee members). The rest of the cycle stays open — generate it later as usual. Sample bills can be cancelled from the Bill register.</Alert>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="outlined" onClick={() => setPicked(committeeUnits())} disabled={!committee.data || !units.data}>Committee members' units</Button>
          <Button size="small" onClick={() => setPicked([])}>Clear</Button>
        </Stack>
        <Autocomplete multiple options={units.data ?? []} value={picked} onChange={(_, v) => setPicked(v)} getOptionLabel={(u) => `${unitLabel(u)}${u.owners ? ` · ${u.owners}` : ''}`}
          isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Units" placeholder="Type a unit number" />} />
      </FormDialog>
      <FormDialog open={open} title="New billing cycle" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField select label="Scheme" value={f.schemeId} onChange={(e) => {
          const s = (schemes.data ?? []).find((x) => String(x.id) === e.target.value);
          const d = cycleDefaults(s?.frequency ?? f.frequency, Number(s?.due_days ?? 15));
          setF({ ...d, name: s ? `${d.name} · ${s.name}` : d.name, schemeId: e.target.value });
        }}>
          <MenuItem value="">All units (no scheme)</MenuItem>
          {(schemes.data ?? []).filter((s) => s.is_active).map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}</MenuItem>)}
        </TextField>
        <TextField select label="Frequency" value={f.frequency} onChange={(e) => setF({ ...cycleDefaults(e.target.value), schemeId: f.schemeId })}>
          <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
        </TextField>
        <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <Stack direction="row" spacing={2}>
          <TextField fullWidth label="Period start" type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField fullWidth label="Period end" type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} InputLabelProps={{ shrink: true }} />
        </Stack>
        <Stack direction="row" spacing={2}>
          <TextField fullWidth label="Bill date" type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField fullWidth label="Due date" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        </Stack>
      </FormDialog>
    </>
  );
}

// ================================================================ proforma
export function ProformaBills() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const cycles = useCycles();
  const candidates = (cycles.data ?? []).filter((c) => Number(c.bill_count) === 0 && c.status !== 'CLOSED');
  const [cycleId, setCycleId] = useState('');
  const cid = cycleId || String(candidates.find((c) => Number(c.proforma_count) > 0)?.id ?? candidates[0]?.id ?? '');
  const cycle = candidates.find((c) => String(c.id) === cid);
  const [sel, setSel] = useState<Row | null>(null);
  const list = useQuery({ queryKey: ['proforma', cid], enabled: !!cid, queryFn: () => api.get<Row[]>(`/admin/billing/cycles/${cid}/proforma`).then((r) => r.data) });
  const gen = useMutation({
    mutationFn: () => api.post<Row>(`/admin/billing/cycles/${cid}/proforma`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.proformaBills} proforma bills prepared`); refresh(); list.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const discard = useMutation({
    mutationFn: () => api.delete(`/admin/billing/cycles/${cid}/proforma`),
    onSuccess: () => { toast.ok('Proforma discarded'); refresh(); list.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const post = usePost(() => list.refetch());
  const rows = list.data ?? [];

  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />}>
        Proforma bills are drafts: they show exactly what each unit will be charged but are <b>not</b> in the accounts and members can't see them. Fix rates or readings,
        refresh the proforma, and post when it looks right. Previous dues and interest are added at posting.
      </Hint>
      <Panel title="Proforma bills" actions={<>
        <TextField select size="small" label="Cycle" value={cid} onChange={(e) => setCycleId(e.target.value)} sx={{ minWidth: 240 }}>
          {candidates.map((c) => <MenuItem key={c.id} value={String(c.id)}>{c.name}{Number(c.proforma_count) ? ` · ${c.proforma_count} drafts` : ''}</MenuItem>)}
        </TextField>
        {canWrite && cid && <Button variant="outlined" onClick={() => gen.mutate()} disabled={gen.isPending}>{rows.length ? 'Refresh' : 'Generate proforma'}</Button>}
        {canWrite && rows.length > 0 && <Button color="error" onClick={() => { if (window.confirm('Discard all proforma bills of this cycle?')) discard.mutate(); }}>Discard</Button>}
        {canWrite && rows.length > 0 && <Button variant="contained" onClick={() => { if (window.confirm(`Post ${rows.length} bills for ${cycle?.name}? They go to the accounts and members' ledgers.`)) post.mutate(Number(cid)); }} disabled={post.isPending}>Post {rows.length} bills</Button>}
      </>}>
        {!candidates.length ? <Alert severity="info">Every cycle is already posted. Create a new cycle under Generate bills or Bill scheduler.</Alert> : (
          <>
            {rows.length > 0 && (
              <StatGrid>
                <MiniStat label="Drafts" value={rows.length} color="#7b1fa2" />
                <MiniStat label="Charges" value={money(sum(rows, 'subtotal'))} color="#1565c0" />
                <MiniStat label="GST" value={money(sum(rows, 'gst'))} color="#ef6c00" />
                <MiniStat label="Total" value={money(sum(rows, 'total'))} color="#2e7d32" />
              </StatGrid>
            )}
            <DataTable rows={list.data} onRowClick={setSel} dense pageSize={25} empty="No proforma yet — click Generate proforma."
              footer={{ unit: 'Total', subtotal: money(sum(rows, 'subtotal')), gst: money(sum(rows, 'gst')), total: money(sum(rows, 'total')) }}
              columns={[
                { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
                { key: 'owner_names', label: 'Owner', render: (r) => <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>{r.owner_names}</Typography> },
                { key: 'unit_type_name', label: 'Type', hide: 'md' },
                { key: 'subtotal', label: 'Charges', align: 'right', hide: 'sm', render: (r) => money(r.subtotal) },
                { key: 'gst', label: 'GST', align: 'right', hide: 'md', render: (r) => money(r.gst) },
                { key: 'total', label: 'Total', align: 'right', render: (r) => <b>{money(r.total)}</b> },
              ]} />
          </>
        )}
      </Panel>
      <DetailDrawer open={!!sel} onClose={() => setSel(null)} title={sel?.unit} subtitle={sel?.owner_names} chips={<StatusPill status="PROFORMA" label="Proforma" />}>
        {sel && <ItemsTable items={parseItems(sel.items_json)} subtotal={sel.subtotal} gst={sel.gst} total={sel.total} />}
      </DetailDrawer>
    </>
  );
}

export function ItemsTable({ items, subtotal, gst, total }: { items: Row[]; subtotal?: unknown; gst?: unknown; total?: unknown }) {
  return (
    <DrawerSection title="Charges">
      {items.map((x, i) => (
        <Stack key={i} direction="row" justifyContent="space-between" sx={{ py: 1, borderBottom: '1px dashed', borderColor: 'divider' }}>
          <Box sx={{ pr: 2 }}>
            <Typography variant="body2" fontWeight={600}>{x.description}</Typography>
            {x.basis && <Typography variant="caption" color="text.secondary">{x.basis}</Typography>}
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="body2" fontWeight={700}>{money(x.amount)}</Typography>
            {Number(x.gst_rate) > 0 && <Typography variant="caption" color="text.secondary">+ GST {money(Number(x.cgst ?? 0) + Number(x.sgst ?? 0))}</Typography>}
          </Box>
        </Stack>
      ))}
      <Stack alignItems="flex-end" sx={{ mt: 1.5 }} spacing={0.25}>
        {subtotal !== undefined && <Typography variant="body2">Charges <b>{money(subtotal)}</b></Typography>}
        {gst !== undefined && <Typography variant="body2">GST <b>{money(gst)}</b></Typography>}
        {total !== undefined && <Typography variant="h6">{money(total)}</Typography>}
      </Stack>
    </DrawerSection>
  );
}

function usePost(after?: () => void) {
  const toast = useToast();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/billing/cycles/${id}/post`).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`${d.billsPosted} bills posted`); refresh(); after?.(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
}

// ================================================================ post bills
export function PostBills() {
  const { canWrite } = usePerms();
  const nav = useNavigate();
  const cycles = useCycles();
  const post = usePost();
  const ready = (cycles.data ?? []).filter((c) => Number(c.proforma_count) > 0 && Number(c.bill_count) === 0);
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />}>Posting turns reviewed proforma bills into real bills: bill numbers are assigned, the journal is posted, advances are adjusted and members see the bill.</Hint>
      <Panel title="Ready to post">
        <DataTable rows={ready} empty="No proforma bills waiting. Prepare them under Proforma bills (or schedule proforma generation)."
          onRowClick={() => nav('/admin/billing/proforma')} accent={() => '#7b1fa2'}
          columns={[
            { key: 'name', label: 'Cycle', render: (c) => <Typography variant="body2" fontWeight={700}>{c.name}</Typography> },
            { key: 'scheme_name', label: 'Scheme', hide: 'sm', render: schemeChip },
            { key: 'proforma_count', label: 'Drafts', align: 'right' },
            { key: 'proforma_total', label: 'Amount', align: 'right', render: (c) => <b>{money(c.proforma_total)}</b> },
            { key: 'bill_date', label: 'Bill date', hide: 'md', render: (c) => dateStr(c.bill_date) },
            { key: 'act', label: '', align: 'right', render: (c) => (canWrite ? <Button size="small" variant="contained" disableElevation disabled={post.isPending}
              onClick={(e) => { e.stopPropagation(); if (window.confirm(`Post ${c.proforma_count} bills (${money(c.proforma_total)}) for ${c.name}?`)) post.mutate(c.id); }}>Post</Button> : null) },
          ]} />
      </Panel>
    </>
  );
}

// ================================================================ ad hoc bills (one or many units)
export function AdhocBills() {
  const toast = useToast();
  const refresh = useRefresh();
  const nav = useNavigate();
  const { canWrite } = usePerms();
  const units = useUnits();
  const heads = useHeads();
  const accounts = useIncomeAccounts();
  const [picked, setPicked] = useState<Row[]>([]);
  const [lines, setLines] = useState([{ charge: '', description: '', amount: '' }]);
  const [f, setF] = useState({ billDate: today(), dueDate: today(), remarks: '' });
  const wings = useMemo(() => [...new Set((units.data ?? []).map((u) => u.wing).filter(Boolean))] as string[], [units.data]);
  const create = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/bills/adhoc-bulk', {
      propertyIds: picked.map((p) => p.id), billDate: f.billDate, dueDate: f.dueDate, remarks: f.remarks || null,
      items: lines.filter((l) => l.charge && l.amount).map((l) => ({
        chargeHeadId: l.charge.startsWith('h') ? Number(l.charge.slice(1)) : null, incomeAccountId: l.charge.startsWith('a') ? Number(l.charge.slice(1)) : null,
        description: l.description || null, amount: Number(l.amount),
      })),
    }).then((r) => r.data),
    onSuccess: (d) => {
      toast.ok(`${d.billsCreated} ad hoc bill(s) created`);
      refresh(); setPicked([]); setLines([{ charge: '', description: '', amount: '' }]);
      nav('/admin/billing/register');
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const per = lines.reduce((a, l) => a + Number(l.amount || 0), 0);
  if (!canWrite) return <Alert severity="info">Your role can view bills but not create them.</Alert>;
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />}>
        Raise one-off charges — repairs, penalties, shifting charges, a special contribution — to a single unit or many units at once. Pick a charge head to apply its GST rule,
        or an income account for a plain charge.
      </Hint>
      <Panel title="1. Units">
        <Autocomplete multiple options={units.data ?? []} value={picked} onChange={(_, v) => setPicked(v)} disableCloseOnSelect limitTags={8}
          getOptionLabel={(p) => `${unitLabel(p)}${p.owners ? ` — ${p.owners}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(p) => <TextField {...p} label="Units to bill" placeholder="Type a unit number" />} />
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
          <Chip label="All units" onClick={() => setPicked(units.data ?? [])} variant="outlined" />
          {wings.map((w) => <Chip key={w} label={`All of ${w}`} variant="outlined" onClick={() => setPicked([...picked, ...(units.data ?? []).filter((u) => u.wing === w && !picked.some((p) => p.id === u.id))])} />)}
          {picked.length > 0 && <Chip label="Clear" color="error" variant="outlined" onClick={() => setPicked([])} />}
        </Stack>
      </Panel>
      <Panel title="2. Charges (per unit)" actions={<Button startIcon={<AddRoundedIcon />} onClick={() => setLines([...lines, { charge: '', description: '', amount: '' }])}>Add line</Button>}>
        <Stack spacing={1.5}>
          {lines.map((l, i) => (
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <TextField select size="small" label="Charge" value={l.charge} sx={{ minWidth: 240 }} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, charge: e.target.value } : x)))}>
                {(heads.data ?? []).filter((h) => h.is_active).map((h) => <MenuItem key={`h${h.id}`} value={`h${h.id}`}>{h.name}</MenuItem>)}
                {(accounts.data ?? []).map((a) => <MenuItem key={`a${a.id}`} value={`a${a.id}`}>{a.name} (income account)</MenuItem>)}
              </TextField>
              <TextField size="small" label="Description" value={l.description} fullWidth onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <TextField size="small" label="Amount ₹ (before GST)" type="number" value={l.amount} sx={{ minWidth: 170 }} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              <IconButton disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><DeleteOutlineRoundedIcon /></IconButton>
            </Stack>
          ))}
        </Stack>
      </Panel>
      <Panel title="3. Dates">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField label="Bill date" type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField label="Due date" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField label="Remarks" value={f.remarks} fullWidth onChange={(e) => setF({ ...f, remarks: e.target.value })} />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mt: 2.5 }} spacing={1}>
          <Typography color="text.secondary">{picked.length} unit(s) × {money(per)} = <b>{money(per * picked.length)}</b> before GST</Typography>
          <Button variant="contained" size="large" disabled={!picked.length || !per || create.isPending}
            onClick={() => { if (window.confirm(`Create ${picked.length} ad hoc bill(s)?`)) create.mutate(); }}>Create {picked.length || ''} bill{picked.length === 1 ? '' : 's'}</Button>
        </Stack>
      </Panel>
    </>
  );
}
