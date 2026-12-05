import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, Divider, FormControlLabel, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { hasRole, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export const CALC_TYPES: { value: string; label: string; help: string }[] = [
  { value: 'FIXED', label: 'Fixed amount', help: 'Same amount for every unit (or per unit type / unit via rates).' },
  { value: 'PER_SQFT', label: 'Rate × area (sq ft)', help: 'Rate is multiplied by the unit\'s area.' },
  { value: 'PERCENT_OF_HEAD', label: '% of another charge', help: 'E.g. Non-occupancy = 10% of Maintenance. The rate is the percentage.' },
  { value: 'PARKING', label: 'Parking (per vehicle)', help: 'Billed from each unit\'s registered vehicles, with separate rates for the 1st, 2nd and 3rd vehicle.' },
  { value: 'INTEREST', label: 'Interest on arrears', help: 'Uses the society\'s interest rate on the unpaid previous balance.' },
  { value: 'MANUAL', label: 'Manual / one-off', help: 'Never auto-billed; used in ad-hoc bills only.' },
];
const calcLabel = (v: string) => CALC_TYPES.find((c) => c.value === v)?.label ?? v;
const VEHICLE_LABEL: Record<string, string> = { CAR: 'Car / 4-wheeler', TWO_WHEELER: 'Two-wheeler', OTHER: 'Other' };
const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

export default function Billing() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHeader title="Billing setup" subtitle="Charge heads, calculation rules, parking slabs and billing cycles" />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 3 }} variant="scrollable">
        <Tab label="Charge heads" /><Tab label="Preview a bill" /><Tab label="Billing cycles" />
      </Tabs>
      {tab === 0 && <Heads />}
      {tab === 1 && <Preview />}
      {tab === 2 && <Cycles />}
    </>
  );
}

const emptyHead = {
  id: 0, code: '', name: '', calcType: 'FIXED', incomeAccountId: '', gstApplicable: false, gstRate: '18', hsnSac: '999599',
  rateBasis: 'PER_MONTH', baseHeadId: '', occupancy: '', gstAlways: false, description: '', sortOrder: '100', active: true, initialRate: '',
};

const parseJson = (v: unknown): Row[] => { try { return v ? JSON.parse(String(v)) : []; } catch { return []; } };
const inr = (n: unknown) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const VEH_SHORT: Record<string, string> = { CAR: 'Car', TWO_WHEELER: '2-wheeler', OTHER: 'Other' };
/** Human summary of the rate in force today, e.g. "10% of Maintenance", "₹2.50/sq ft · Shop ₹3", "Car ₹200 / ₹400". */
export function currentRateText(x: Row): string {
  if (x.calc_type === 'INTEREST') return 'Society interest rate';
  if (x.calc_type === 'MANUAL') return 'Entered per bill';
  if (x.calc_type === 'PARKING') {
    const slabs = parseJson(x.current_slabs);
    if (!slabs.length) return 'Not set';
    const by: Record<string, string[]> = {};
    slabs.forEach((s) => { (by[s.type] ??= []).push(inr(s.rate)); });
    return Object.entries(by).map(([t, r]) => `${VEH_SHORT[t] ?? t} ${r.join(' / ')}`).join(' · ');
  }
  const rates = parseJson(x.current_rates);
  if (!rates.length) return 'Not set';
  const fmt = (r: Row) => (x.calc_type === 'PERCENT_OF_HEAD' ? `${Number(r.rate)}%` : x.calc_type === 'PER_SQFT' ? `${inr(r.rate)}/sq ft` : inr(r.rate));
  const def = rates.find((r) => r.scope === 0);
  const types = rates.filter((r) => r.scope === 1);
  const units = rates.filter((r) => r.scope === 2).length;
  const parts = [def ? fmt(def) + (x.calc_type === 'PERCENT_OF_HEAD' && x.base_head_name ? ` of ${x.base_head_name}` : '') : null,
    ...types.map((r) => `${r.label} ${fmt(r)}`), units ? `+${units} unit override${units > 1 ? 's' : ''}` : null];
  return parts.filter(Boolean).join(' · ');
}

function Heads() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = hasRole(session, WRITE_ROLES);
  const [edit, setEdit] = useState<typeof emptyHead | null>(null);
  const [rateFor, setRateFor] = useState<Row | null>(null);
  const [slabFor, setSlabFor] = useState<Row | null>(null);
  const [tpl, setTpl] = useState('MH_CHS');

  const heads = useQuery({ queryKey: ['charge-heads'], queryFn: () => api.get<Row[]>('/admin/billing/charge-heads').then((x) => x.data) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Row[]>('/admin/accounts').then((x) => x.data), enabled: !!edit });
  const templates = useQuery({ queryKey: ['billing-templates'], queryFn: () => api.get<Row[]>('/admin/billing/templates').then((x) => x.data) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['charge-heads'] });

  const save = useMutation({
    mutationFn: () => {
      const f = edit!;
      const body = {
        code: f.code, name: f.name, calcType: f.calcType, incomeAccountId: Number(f.incomeAccountId),
        gstApplicable: f.gstApplicable, gstRate: f.gstApplicable ? Number(f.gstRate) : 0, hsnSac: f.gstApplicable ? f.hsnSac : null,
        rateBasis: f.rateBasis, baseHeadId: f.calcType === 'PERCENT_OF_HEAD' && f.baseHeadId ? Number(f.baseHeadId) : null,
        occupancy: f.occupancy || null, gstAlways: f.gstApplicable && f.gstAlways, description: f.description,
        sortOrder: Number(f.sortOrder || 100), active: f.active, recurring: f.calcType !== 'MANUAL',
      };
      if (f.id) return api.put(`/admin/billing/charge-heads/${f.id}`, body).then(() => null);
      return api.post<Row>('/admin/billing/charge-heads', body).then(async (res) => {
        const id = res.data.id;
        if (f.initialRate !== '' && !['PARKING', 'INTEREST', 'MANUAL'].includes(f.calcType)) {
          await api.post(`/admin/billing/charge-heads/${id}/rates`, { propertyType: null, propertyId: null, rate: Number(f.initialRate), effectiveFrom: today() });
        }
        return { id, name: f.name, code: f.code, calc_type: f.calcType, rate_basis: f.rateBasis };
      });
    },
    onSuccess: (created) => {
      toast.ok('Charge head saved'); setEdit(null); refresh();
      if (created?.calc_type === 'PARKING') setSlabFor(created);
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const apply = useMutation({
    mutationFn: () => api.post('/admin/billing/templates/apply', { template: tpl }),
    onSuccess: () => { toast.ok('Template applied'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const open = (x?: Row) => setEdit(x ? {
    id: x.id, code: x.code, name: x.name, calcType: x.calc_type, incomeAccountId: String(x.income_account_id), gstApplicable: x.gst_applicable,
    gstRate: String(Number(x.gst_rate ?? 18)), hsnSac: x.hsn_sac ?? '999599', rateBasis: x.rate_basis ?? 'PER_MONTH', baseHeadId: x.base_head_id ? String(x.base_head_id) : '',
    occupancy: x.occupancy ?? '', gstAlways: !!x.gst_always, description: x.description ?? '', sortOrder: String(x.sort_order ?? 100), active: x.is_active, initialRate: '',
  } : { ...emptyHead });

  const rateText = (x: Row) => (x.calc_type === 'PARKING'
    ? `${x.slab_count} slab${Number(x.slab_count) === 1 ? '' : 's'}`
    : `${x.rate_count} rate${Number(x.rate_count) === 1 ? '' : 's'}`);
  const f = edit;
  const set = (p: Partial<typeof emptyHead>) => setEdit((e) => (e ? { ...e, ...p } : e));

  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
        {canWrite && <Button variant="contained" onClick={() => open()}>Add charge head</Button>}
        <Box sx={{ flex: 1 }} />
        {canWrite && (
          <>
            <TextField select size="small" value={tpl} onChange={(e) => setTpl(e.target.value)} sx={{ minWidth: 280 }} label="Template">
              {(templates.data ?? []).map((t) => <MenuItem key={t.code} value={t.code}>{t.description}</MenuItem>)}
            </TextField>
            <Button variant="outlined" onClick={() => { if (window.confirm('Apply this template? Heads with the same code and their default rates are overwritten. Past bills are not changed.')) apply.mutate(); }}>Apply template</Button>
          </>
        )}
      </Stack>
      <Alert severity="info" sx={{ mb: 2 }}>
        “Per month” rates are multiplied by the months in the cycle (3 for quarterly). “Per bill” rates are charged once per bill.
        A unit's own rate wins over its unit type's rate, which wins over the default. <b>To change an amount or percentage (e.g. NOC 10% → 12%)</b> use
        “Change rate” — the new rate applies from the date you choose and earlier bills keep the old one. For parking use “Set vehicle rates”
        (1st car ₹200, 2nd car ₹400 …). Click a row to edit how the head is calculated.
      </Alert>
      <DataTable rows={heads.data}
        onRowClick={canWrite ? (x) => open(x) : undefined}
        columns={[
          { key: 'name', label: 'Charge', render: (x) => <Box><Typography fontWeight={600} variant="body2">{x.name}</Typography><Typography variant="caption" color="text.secondary">{x.code}</Typography></Box> },
          { key: 'calc_type', label: 'Calculated as', render: (x) => <>{calcLabel(x.calc_type)}{x.base_head_name ? <Typography variant="caption" color="text.secondary" display="block">of {x.base_head_name}</Typography> : null}</> },
          { key: 'current', label: 'Current rate', render: (x) => <Typography variant="body2" fontWeight={600} color={currentRateText(x) === 'Not set' ? 'warning.main' : 'text.primary'}>{currentRateText(x)}</Typography> },
          { key: 'rate_basis', label: 'Rate is', render: (x) => (['INTEREST', 'MANUAL', 'PERCENT_OF_HEAD'].includes(x.calc_type) ? '—' : x.rate_basis === 'PER_BILL' ? 'Per bill' : 'Per month') },
          { key: 'occupancy', label: 'Who pays', render: (x) => (x.occupancy ? `${x.occupancy === 'TENANTED' ? 'Tenanted' : x.occupancy === 'VACANT' ? 'Vacant' : 'Owner-occupied'} only` : 'All units') },
          { key: 'gst', label: 'GST', render: (x) => (x.gst_applicable ? `${Number(x.gst_rate)}%${x.gst_always ? ' always' : ''}` : '—') },
          { key: 'income_account_name', label: 'Posts to' },
          { key: 'is_active', label: '', render: (x) => <Chip size="small" label={x.is_active ? 'Active' : 'Inactive'} color={x.is_active ? 'success' : 'default'} variant="outlined" /> },
          { key: 'act', label: '', align: 'right', render: (x) => (
            x.calc_type === 'PARKING'
              ? <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); setSlabFor(x); }}>Set vehicle rates · {rateText(x)}</Button>
              : ['INTEREST', 'MANUAL'].includes(x.calc_type) ? null
                : <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); setRateFor(x); }}>{x.calc_type === 'PERCENT_OF_HEAD' ? 'Change %' : 'Change rate'} · {rateText(x)}</Button>) },
        ]} />

      {f && (
        <FormDialog open title={f.id ? `Edit — ${f.name}` : 'New charge head'} onClose={() => setEdit(null)} onSubmit={() => save.mutate()} busy={save.isPending} maxWidth="md">
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr' } }}>
            <TextField label="Name shown on the bill" value={f.name} onChange={(e) => set({ name: e.target.value })} required />
            <TextField label="Code" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s+/g, '_') })} required disabled={!!f.id} />
          </Box>
          <TextField select label="How is it calculated?" value={f.calcType} onChange={(e) => set({ calcType: e.target.value })} helperText={CALC_TYPES.find((c) => c.value === f.calcType)?.help}>
            {CALC_TYPES.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
          </TextField>
          {f.calcType === 'PERCENT_OF_HEAD' && (
            <TextField select label="Percentage of which charge?" value={f.baseHeadId} onChange={(e) => set({ baseHeadId: e.target.value })} required>
              {(heads.data ?? []).filter((h) => h.id !== f.id && !['PERCENT_OF_HEAD', 'INTEREST'].includes(h.calc_type)).map((h) => <MenuItem key={h.id} value={String(h.id)}>{h.name}</MenuItem>)}
            </TextField>
          )}
          {!f.id && !['PARKING', 'INTEREST', 'MANUAL'].includes(f.calcType) && (
            <TextField label={f.calcType === 'PERCENT_OF_HEAD' ? 'Percentage (%)' : f.calcType === 'PER_SQFT' ? 'Rate (₹ per sq ft)' : 'Amount (₹)'} type="number"
              value={f.initialRate} onChange={(e) => set({ initialRate: e.target.value })}
              helperText="Default rate for all units from today. Unit-type or unit-wise rates can be added later with “Change rate”." />
          )}
          {!f.id && f.calcType === 'PARKING' && <Alert severity="info">After saving, you will set the per-vehicle rates (1st, 2nd, 3rd car / two-wheeler).</Alert>}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {!['INTEREST', 'MANUAL', 'PERCENT_OF_HEAD'].includes(f.calcType) && (
              <TextField select label="Rate is" value={f.rateBasis} onChange={(e) => set({ rateBasis: e.target.value })}>
                <MenuItem value="PER_MONTH">Per month (× months in cycle)</MenuItem>
                <MenuItem value="PER_BILL">Per bill (fixed per quarter / month)</MenuItem>
              </TextField>
            )}
            <TextField select label="Who pays" value={f.occupancy} onChange={(e) => set({ occupancy: e.target.value })}>
              <MenuItem value="">All units</MenuItem>
              <MenuItem value="TENANTED">Only tenanted / let-out units</MenuItem>
              <MenuItem value="OWNER_OCCUPIED">Only owner-occupied units</MenuItem>
              <MenuItem value="VACANT">Only vacant units</MenuItem>
            </TextField>
          </Box>
          <TextField select label="Income / fund account" value={f.incomeAccountId} onChange={(e) => set({ incomeAccountId: e.target.value })} required>
            {(accounts.data ?? []).filter((a) => a.account_type === 'INCOME' || a.account_type === 'LIABILITY').map((a) => (
              <MenuItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</MenuItem>))}
          </TextField>
          <Divider />
          <FormControlLabel control={<Checkbox checked={f.gstApplicable} onChange={(e) => set({ gstApplicable: e.target.checked })} />} label="GST applicable" />
          {f.gstApplicable && (
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 2fr' }, alignItems: 'center' }}>
              <TextField label="GST rate %" type="number" value={f.gstRate} onChange={(e) => set({ gstRate: e.target.value })} />
              <TextField label="SAC" value={f.hsnSac} onChange={(e) => set({ hsnSac: e.target.value })} />
              <FormControlLabel control={<Checkbox checked={f.gstAlways} onChange={(e) => set({ gstAlways: e.target.checked })} />}
                label={<Typography variant="body2">Always charge GST, ignoring the ₹7,500/month exemption (e.g. parking, non-occupancy)</Typography>} />
            </Box>
          )}
          <Divider />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '3fr 1fr' } }}>
            <TextField label="Note (internal)" value={f.description} onChange={(e) => set({ description: e.target.value })} />
            <TextField label="Order on bill" type="number" value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          </Box>
          {!!f.id && <FormControlLabel control={<Checkbox checked={f.active} onChange={(e) => set({ active: e.target.checked })} />} label="Active (billed in new cycles)" />}
        </FormDialog>
      )}

      {rateFor && <RatesDialog head={rateFor} canWrite={canWrite} onClose={() => { setRateFor(null); refresh(); }} />}
      {slabFor && <SlabsDialog head={slabFor} canWrite={canWrite} onClose={() => { setSlabFor(null); refresh(); }} />}
    </>
  );
}

function RatesDialog({ head, canWrite, onClose }: { head: Row; canWrite: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [r, setR] = useState({ scope: 'ALL', propertyType: '', propertyId: '', rate: '', effectiveFrom: today() });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((x) => x.data) });
  const types = useQuery({ queryKey: ['unit-types', '/admin'], queryFn: () => api.get<Row[]>('/admin/unit-types').then((x) => x.data) });
  const rates = useQuery({ queryKey: ['rates', head.id], queryFn: () => api.get<Row[]>(`/admin/billing/charge-heads/${head.id}/rates`).then((x) => x.data) });
  const typeName = (code: string) => types.data?.find((t) => t.code === code)?.name ?? code;
  const pct = head.calc_type === 'PERCENT_OF_HEAD';
  const unitLabel = pct ? '%' : head.calc_type === 'PER_SQFT' ? '₹ per sq ft' : '₹';
  const per = pct ? '' : head.rate_basis === 'PER_BILL' ? ' per bill' : ' per month';

  const add = useMutation({
    mutationFn: () => api.post(`/admin/billing/charge-heads/${head.id}/rates`, {
      propertyType: r.scope === 'TYPE' ? r.propertyType : null,
      propertyId: r.scope === 'UNIT' && r.propertyId ? Number(r.propertyId) : null,
      rate: Number(r.rate), effectiveFrom: r.effectiveFrom,
    }),
    onSuccess: () => { toast.ok('Rate added'); setR({ ...r, rate: '' }); qc.invalidateQueries({ queryKey: ['rates', head.id] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/billing/charge-heads/${head.id}/rates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rates', head.id] }),
    onError: (e) => toast.fail(errMsg(e)),
  });
  const show = (v: unknown) => (pct ? `${Number(v)}%` : head.calc_type === 'PER_SQFT' ? `₹${Number(v)}/sq ft` : money(v));

  return (
    <FormDialog open title={`Rates — ${head.name}`} onClose={onClose} onSubmit={() => (canWrite ? add.mutate() : onClose())} busy={add.isPending} submitLabel={canWrite ? 'Add rate' : 'Close'} maxWidth="md">
      <DataTable dense rows={rates.data} empty="No rates yet — units pay nothing for this charge until a rate is added."
        columns={[
          { key: 'scope', label: 'Applies to', render: (x) => (x.unit_no ? `Unit ${x.wing ? `${x.wing}-` : ''}${x.unit_no}` : x.property_type ? typeName(x.property_type) : 'All units (default)') },
          { key: 'rate', label: `Rate${per}`, align: 'right', render: (x) => show(x.rate) },
          { key: 'effective_from', label: 'From', render: (x) => dateStr(x.effective_from) },
          { key: 'del', label: '', render: (x) => (canWrite ? <IconButton size="small" onClick={() => del.mutate(x.id)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton> : null) },
        ]} />
      {canWrite && (
        <>
          <Typography variant="subtitle2">Add a rate</Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField select label="Applies to" value={r.scope} onChange={(e) => setR({ ...r, scope: e.target.value })}>
              <MenuItem value="ALL">All units (default)</MenuItem>
              <MenuItem value="TYPE">One unit type</MenuItem>
              <MenuItem value="UNIT">One specific unit</MenuItem>
            </TextField>
            {r.scope === 'TYPE' && (
              <TextField select label="Unit type" value={r.propertyType} onChange={(e) => setR({ ...r, propertyType: e.target.value })}>
                {(types.data ?? []).map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>)}
              </TextField>
            )}
            {r.scope === 'UNIT' && (
              <TextField select label="Unit" value={r.propertyId} onChange={(e) => setR({ ...r, propertyId: e.target.value })}>
                {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
              </TextField>
            )}
            <TextField label={`Rate (${unitLabel}${per})`} type="number" value={r.rate} onChange={(e) => setR({ ...r, rate: e.target.value })} />
            <TextField label="Effective from" type="date" value={r.effectiveFrom} onChange={(e) => setR({ ...r, effectiveFrom: e.target.value })} InputLabelProps={{ shrink: true }} />
          </Box>
        </>
      )}
    </FormDialog>
  );
}

function SlabsDialog({ head, canWrite, onClose }: { head: Row; canWrite: boolean; onClose: () => void }) {
  const toast = useToast();
  const slabs = useQuery({ queryKey: ['slabs', head.id], queryFn: () => api.get<Row[]>(`/admin/billing/charge-heads/${head.id}/slabs`).then((x) => x.data) });
  const [rows, setRows] = useState<{ vehicleType: string; slotNo: number; rate: string }[]>([]);
  useEffect(() => {
    if (slabs.data) setRows(slabs.data.map((s) => ({ vehicleType: s.vehicle_type, slotNo: Number(s.slot_no), rate: String(Number(s.rate)) })));
  }, [slabs.data]);
  const save = useMutation({
    mutationFn: () => api.put(`/admin/billing/charge-heads/${head.id}/slabs`, rows.map((r) => ({ ...r, rate: Number(r.rate || 0) }))),
    onSuccess: () => { toast.ok('Parking rates saved'); onClose(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const addSlot = (vt: string) => {
    const n = Math.max(0, ...rows.filter((r) => r.vehicleType === vt).map((r) => r.slotNo)) + 1;
    setRows([...rows, { vehicleType: vt, slotNo: n, rate: '' }]);
  };
  const per = head.rate_basis === 'PER_BILL' ? 'per bill' : 'per month';

  return (
    <FormDialog open title={`Parking rates — ${head.name}`} onClose={onClose} onSubmit={() => (canWrite ? save.mutate() : onClose())} busy={save.isPending} submitLabel={canWrite ? 'Save rates' : 'Close'} maxWidth="md">
      <Alert severity="info">
        Each unit's vehicles (from the unit's Vehicles tab) are billed as separate lines. The 1st car pays the 1st rate, the 2nd car the 2nd rate, and so on;
        the last rate also applies to any further vehicles. Rates are {per}{head.gst_applicable ? `, plus ${Number(head.gst_rate)}% GST` : ''}.
      </Alert>
      {['CAR', 'TWO_WHEELER', 'OTHER'].map((vt) => {
        const list = rows.map((r, i) => ({ ...r, i })).filter((r) => r.vehicleType === vt).sort((a, b) => a.slotNo - b.slotNo);
        return (
          <Card key={vt} variant="outlined">
            <CardContent>
              <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
                <Typography fontWeight={650} sx={{ flex: 1 }}>{VEHICLE_LABEL[vt]}</Typography>
                {canWrite && <Button size="small" onClick={() => addSlot(vt)}>Add {ordinal(list.length + 1)} vehicle rate</Button>}
              </Stack>
              {list.length === 0 && <Typography variant="body2" color="text.secondary">Not billed.</Typography>}
              <Stack spacing={1}>
                {list.map((r, k) => (
                  <Stack key={r.i} direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ width: 170 }} variant="body2">{ordinal(r.slotNo)} vehicle{k === list.length - 1 ? ' onwards' : ''}</Typography>
                    <TextField size="small" type="number" label={`₹ ${per}`} value={r.rate} disabled={!canWrite}
                      onChange={(e) => setRows(rows.map((x, j) => (j === r.i ? { ...x, rate: e.target.value } : x)))} />
                    {canWrite && <IconButton size="small" onClick={() => setRows(rows.filter((_, j) => j !== r.i))}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>}
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>
        );
      })}
    </FormDialog>
  );
}

function Preview() {
  const toast = useToast();
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((x) => x.data) });
  const [pid, setPid] = useState('');
  const [freq, setFreq] = useState('');
  const [start, setStart] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1, 12).toISOString().slice(0, 10); });
  const run = useMutation({
    mutationFn: () => api.post<Row>('/admin/billing/preview', { propertyId: Number(pid), frequency: freq || null, periodStart: start }).then((r) => r.data),
    onError: (e) => toast.fail(errMsg(e)),
  });
  const d = run.data;
  const unit = props.data?.find((p) => String(p.id) === pid);

  return (
    <>
      <Typography color="text.secondary" sx={{ mb: 2 }}>See exactly what a unit's bill will contain with the current rules. Nothing is saved.</Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 3 }}>
        <TextField select label="Unit" value={pid} onChange={(e) => setPid(e.target.value)} sx={{ minWidth: 260 }}>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no} · {p.unit_type_name ?? p.property_type}</MenuItem>)}
        </TextField>
        <TextField select label="Frequency" value={freq} onChange={(e) => setFreq(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">Society default</MenuItem><MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
        </TextField>
        <TextField label="Period starts" type="date" value={start} onChange={(e) => setStart(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Button variant="contained" disabled={!pid || run.isPending} onClick={() => run.mutate()}>Preview</Button>
      </Stack>
      {d && (
        <Card>
          <CardContent>
            <Typography variant="h6">{unit ? `${unit.wing ? `${unit.wing}-` : ''}${unit.unit_no}` : ''} · {d.frequency === 'QUARTERLY' ? 'Quarterly' : 'Monthly'} bill</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {unit?.area_sqft ? `${Number(unit.area_sqft)} sq ft` : ''}{unit?.occupancy ? ` · ${String(unit.occupancy).replace('_', ' ').toLowerCase()}` : ''}
            </Typography>
            <DataTable dense rows={(d.items as Row[]).map((x, i) => ({ ...x, id: i }))} empty="No charges apply to this unit."
              columns={[
                { key: 'description', label: 'Particulars', render: (x) => <Box><Typography variant="body2" fontWeight={600}>{x.description}</Typography><Typography variant="caption" color="text.secondary">{x.basis}</Typography></Box> },
                { key: 'amount', label: 'Amount', align: 'right', render: (x) => money(x.amount) },
                { key: 'gst', label: 'GST', align: 'right', render: (x) => (Number(x.gst_rate) > 0 ? `${money(Number(x.cgst) + Number(x.sgst))} (${Number(x.gst_rate)}%)` : '—') },
              ]} />
            <Stack alignItems="flex-end" sx={{ mt: 2 }} spacing={0.5}>
              <Typography>Charges: <b>{money(d.subtotal)}</b></Typography>
              <Typography>GST: <b>{money(d.gst)}</b></Typography>
              <Typography variant="h6">Total: {money(d.total)}</Typography>
              <Typography variant="caption" color="text.secondary">Previous dues and interest on arrears are added when the real bill is generated.</Typography>
            </Stack>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function Cycles() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = hasRole(session, WRITE_ROLES);
  const [open, setOpen] = useState(false);
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Row>('/admin/settings').then((x) => x.data) });
  const defaults = (freq: string) => {
    const t = new Date();
    // Indian financial-year quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar
    const startMonth = freq === 'QUARTERLY' ? t.getMonth() - (((t.getMonth() - 3) % 3) + 3) % 3 : t.getMonth();
    const first = new Date(t.getFullYear(), startMonth, 1);
    const last = new Date(t.getFullYear(), startMonth + (freq === 'QUARTERLY' ? 3 : 1), 0);
    const due = new Date(first); due.setDate(due.getDate() + Number(settings.data?.settings?.due_days ?? 15));
    const fyQ = Math.floor(((first.getMonth() + 9) % 12) / 3) + 1;
    const name = freq === 'QUARTERLY'
      ? `Q${fyQ} ${first.toLocaleString('en-IN', { month: 'short' })}–${last.toLocaleString('en-IN', { month: 'short', year: 'numeric' })}`
      : first.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
    return { name, frequency: freq, periodStart: iso(first), periodEnd: iso(last), billDate: iso(first), dueDate: iso(due) };
  };
  const [f, setF] = useState(defaults('MONTHLY'));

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
      {canWrite && <Button variant="contained" sx={{ mb: 2 }} onClick={() => { setF(defaults(settings.data?.settings?.billing_frequency ?? 'MONTHLY')); setOpen(true); }}>New billing cycle</Button>}
      <DataTable rows={cycles.data} empty="No cycles yet. Create one, then generate bills for all units."
        columns={[
          { key: 'name', label: 'Cycle' },
          { key: 'frequency', label: 'Frequency', render: (x) => (x.frequency === 'QUARTERLY' ? 'Quarterly' : 'Monthly') },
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
        <TextField select label="Frequency" value={f.frequency} onChange={(e) => setF(defaults(e.target.value))}>
          <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
        </TextField>
        <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <TextField label="Period start" type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Period end" type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Bill date" type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField label="Due date" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
      </FormDialog>
    </>
  );
}
