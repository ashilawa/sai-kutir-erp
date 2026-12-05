import { Button, Checkbox, Chip, FormControlLabel, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function Billing() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHeader title="Billing setup" subtitle="Charge heads, rates and billing cycles" />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Charge heads & rates" /><Tab label="Billing cycles" />
      </Tabs>
      {tab === 0 ? <Heads /> : <Cycles />}
    </>
  );
}

function Heads() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: '', name: '', calcType: 'FIXED', incomeAccountId: '', gstApplicable: false, gstRate: '18', hsnSac: '9995' });
  const [rateFor, setRateFor] = useState<Row | null>(null);
  const [r, setR] = useState({ scope: 'ALL', propertyType: 'FLAT', propertyId: '', rate: '', effectiveFrom: today() });

  const heads = useQuery({ queryKey: ['charge-heads'], queryFn: () => api.get<Row[]>('/admin/billing/charge-heads').then((x) => x.data) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Row[]>('/admin/accounts').then((x) => x.data), enabled: open });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((x) => x.data), enabled: !!rateFor });
  const rates = useQuery({
    queryKey: ['rates', rateFor?.id],
    queryFn: () => api.get<Row[]>(`/admin/billing/charge-heads/${rateFor!.id}/rates`).then((x) => x.data),
    enabled: !!rateFor,
  });

  const createHead = useMutation({
    mutationFn: () => api.post('/admin/billing/charge-heads', {
      code: f.code, name: f.name, calcType: f.calcType, incomeAccountId: Number(f.incomeAccountId),
      gstApplicable: f.gstApplicable, gstRate: f.gstApplicable ? Number(f.gstRate) : 0, hsnSac: f.gstApplicable ? f.hsnSac : null,
    }),
    onSuccess: () => { toast.ok('Charge head added'); setOpen(false); qc.invalidateQueries({ queryKey: ['charge-heads'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const addRate = useMutation({
    mutationFn: () => api.post(`/admin/billing/charge-heads/${rateFor!.id}/rates`, {
      propertyType: r.scope === 'TYPE' ? r.propertyType : null,
      propertyId: r.scope === 'UNIT' && r.propertyId ? Number(r.propertyId) : null,
      rate: Number(r.rate), effectiveFrom: r.effectiveFrom,
    }),
    onSuccess: () => { toast.ok('Rate added'); setR({ ...r, rate: '' }); qc.invalidateQueries({ queryKey: ['rates'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const delRate = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/billing/charge-heads/${rateFor!.id}/rates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rates'] }),
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      {canWrite && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>Add charge head</Button>}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Rates are per month. A quarterly cycle bills three months. “Per sq ft” heads multiply the rate by the unit's area.
      </Typography>
      <DataTable rows={heads.data}
        columns={[
          { key: 'name', label: 'Charge' },
          { key: 'calc_type', label: 'Basis', render: (x) => (x.calc_type === 'PER_SQFT' ? 'Per sq ft' : 'Fixed') },
          { key: 'income_account_name', label: 'Posts to' },
          { key: 'gst', label: 'GST', render: (x) => (x.gst_applicable ? `${x.gst_rate}%` : '—') },
          { key: 'is_active', label: 'Status', render: (x) => <Chip size="small" label={x.is_active ? 'Active' : 'Inactive'} /> },
          { key: 'act', label: '', render: (x) => <Button size="small" onClick={() => setRateFor(x)}>Rates</Button> },
        ]} />

      <FormDialog open={open} title="Add charge head" onClose={() => setOpen(false)} onSubmit={() => createHead.mutate()} busy={createHead.isPending}>
        <TextField label="Code (e.g. WATER)" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required />
        <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <TextField select label="Calculated" value={f.calcType} onChange={(e) => setF({ ...f, calcType: e.target.value })}>
          <MenuItem value="FIXED">Fixed amount per unit</MenuItem>
          <MenuItem value="PER_SQFT">Rate × area (sq ft)</MenuItem>
        </TextField>
        <TextField select label="Income / fund account" value={f.incomeAccountId} onChange={(e) => setF({ ...f, incomeAccountId: e.target.value })} required>
          {accounts.data?.filter((a) => a.account_type === 'INCOME' || a.account_type === 'LIABILITY').map((a) => (
            <MenuItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</MenuItem>))}
        </TextField>
        <FormControlLabel control={<Checkbox checked={f.gstApplicable} onChange={(e) => setF({ ...f, gstApplicable: e.target.checked })} />} label="GST applicable" />
        {f.gstApplicable && (
          <>
            <TextField label="GST rate %" type="number" value={f.gstRate} onChange={(e) => setF({ ...f, gstRate: e.target.value })} />
            <TextField label="SAC code" value={f.hsnSac} onChange={(e) => setF({ ...f, hsnSac: e.target.value })} />
          </>
        )}
      </FormDialog>

      <FormDialog open={!!rateFor} title={`Rates — ${rateFor?.name ?? ''}`} onClose={() => setRateFor(null)} onSubmit={() => addRate.mutate()} busy={addRate.isPending} submitLabel="Add rate" maxWidth="md">
        <DataTable dense rows={rates.data} empty="No rates yet — units pay nothing for this charge until a rate is added."
          columns={[
            { key: 'scope', label: 'Applies to', render: (x) => (x.unit_no ? `Unit ${x.unit_no}` : x.property_type ?? 'All units') },
            { key: 'rate', label: 'Rate', align: 'right', render: (x) => money(x.rate) },
            { key: 'effective_from', label: 'From', render: (x) => dateStr(x.effective_from) },
            { key: 'del', label: '', render: (x) => (canWrite ? <Button size="small" color="error" onClick={() => delRate.mutate(x.id)}>Remove</Button> : null) },
          ]} />
        <Typography variant="subtitle2">New rate (most specific wins: single unit → unit type → all units)</Typography>
        <TextField select label="Applies to" value={r.scope} onChange={(e) => setR({ ...r, scope: e.target.value })}>
          <MenuItem value="ALL">All units (default)</MenuItem>
          <MenuItem value="TYPE">A unit type</MenuItem>
          <MenuItem value="UNIT">One unit</MenuItem>
        </TextField>
        {r.scope === 'TYPE' && (
          <TextField select label="Type" value={r.propertyType} onChange={(e) => setR({ ...r, propertyType: e.target.value })}>
            {['FLAT', 'SHOP', 'OFFICE', 'HALL'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
          </TextField>
        )}
        {r.scope === 'UNIT' && (
          <TextField select label="Unit" value={r.propertyId} onChange={(e) => setR({ ...r, propertyId: e.target.value })}>
            {props.data?.map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
          </TextField>
        )}
        <TextField label="Rate per month (₹)" type="number" value={r.rate} onChange={(e) => setR({ ...r, rate: e.target.value })} />
        <TextField label="Effective from" type="date" value={r.effectiveFrom} onChange={(e) => setR({ ...r, effectiveFrom: e.target.value })} InputLabelProps={{ shrink: true }} />
      </FormDialog>
    </>
  );
}

function Cycles() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const t = new Date();
  const first = new Date(t.getFullYear(), t.getMonth(), 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0);
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [f, setF] = useState({
    name: first.toLocaleString('en-IN', { month: 'short', year: 'numeric' }), frequency: 'MONTHLY',
    periodStart: iso(first), periodEnd: iso(last), billDate: iso(first), dueDate: iso(new Date(t.getFullYear(), t.getMonth(), 15)),
  });

  const cycles = useQuery({ queryKey: ['cycles'], queryFn: () => api.get<Row[]>('/admin/billing/cycles').then((x) => x.data) });
  const create = useMutation({
    mutationFn: () => api.post('/admin/billing/cycles', f),
    onSuccess: () => { toast.ok('Cycle created'); setOpen(false); qc.invalidateQueries({ queryKey: ['cycles'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const gen = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/billing/cycles/${id}/generate`).then((x) => x.data),
    onSuccess: (d) => {
      toast.ok(`${d.billsCreated} bills generated`);
      ['cycles', 'bills', 'properties', 'dashboard'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      {canWrite && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>New billing cycle</Button>}
      <DataTable rows={cycles.data} empty="No cycles yet. Create one, then generate bills for all units."
        columns={[
          { key: 'name', label: 'Cycle' },
          { key: 'frequency', label: 'Frequency' },
          { key: 'period', label: 'Period', render: (x) => `${dateStr(x.period_start)} – ${dateStr(x.period_end)}` },
          { key: 'due_date', label: 'Due', render: (x) => dateStr(x.due_date) },
          { key: 'bill_count', label: 'Bills', align: 'right' },
          { key: 'billed_total', label: 'Billed', align: 'right', render: (x) => money(x.billed_total) },
          { key: 'status', label: 'Status', render: (x) => <Chip size="small" label={x.status} color={x.status === 'GENERATED' ? 'success' : 'default'} /> },
          { key: 'act', label: '', render: (x) => (canWrite && x.status !== 'CLOSED'
            ? <Button size="small" variant="outlined" disabled={gen.isPending}
                onClick={() => { if (window.confirm(`Generate bills for "${x.name}" for every active unit?`)) gen.mutate(x.id); }}>
                {x.status === 'DRAFT' ? 'Generate bills' : 'Bill missing units'}</Button> : null) },
        ]} />
      <FormDialog open={open} title="New billing cycle" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <TextField select label="Frequency" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>
          <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
        </TextField>
        <TextField label="Period start" type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Period end" type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Bill date" type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Due date" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
      </FormDialog>
    </>
  );
}
