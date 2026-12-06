import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, Divider, FormControlLabel, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddCircleRoundedIcon from '@mui/icons-material/AddCircleRounded';
import BookmarkAddRoundedIcon from '@mui/icons-material/BookmarkAddRounded';
import PlaylistAddCheckRoundedIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import { alpha, ListSubheader, Paper } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { hasRole, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

export const CALC_TYPES: { value: string; label: string; help: string }[] = [
  { value: 'FIXED', label: 'Fixed amount', help: 'Same amount for every unit (or per unit type / unit via rates).' },
  { value: 'PER_SQFT', label: 'Rate × area (sq ft)', help: 'Rate is multiplied by the unit\'s area.' },
  { value: 'PCT_OF_COST', label: '% p.a. of construction cost', help: 'Sinking fund (min 0.25% p.a.) and repair fund (min 0.75% p.a.) under the bye-laws. Cost = area × construction cost per sq ft (set below), or a unit\'s own cost. Billed pro-rata for the cycle.' },
  { value: 'METERED', label: 'Metered (reading × rate)', help: 'Units consumed in the cycle (from Meter reading) × rate, e.g. water per kL.' },
  { value: 'PERCENT_OF_HEAD', label: '% of another charge', help: 'E.g. Non-occupancy = 10% of Maintenance. The rate is the percentage.' },
  { value: 'PARKING', label: 'Parking (per vehicle)', help: 'Billed from each unit\'s registered vehicles, with separate rates for the 1st, 2nd and 3rd vehicle.' },
  { value: 'INTEREST', label: 'Interest on arrears', help: 'Uses the society\'s interest rate on the unpaid previous balance.' },
  { value: 'MANUAL', label: 'Manual / one-off', help: 'Never auto-billed; used in ad-hoc bills only.' },
];
export const GST_TREATMENTS = [
  { value: 'NONE', label: 'Non-taxable', color: '#607d8b', help: 'Never charged GST (e.g. electricity, water, property tax recovered at actuals).' },
  { value: 'THRESHOLD', label: 'Taxable above the monthly limit', color: '#ef6c00', help: 'Added up per month with the other heads in this group. If the total is more than the limit (₹7,500 / month), GST is charged on the whole amount of these heads; otherwise none.' },
  { value: 'ALWAYS', label: 'Always taxable', color: '#c62828', help: 'GST always charged, whatever the amount (e.g. non-occupancy, legal charges).' },
];
export const gstTreatment = (x: Row) => (!x.gst_applicable ? 'NONE' : x.gst_always ? 'ALWAYS' : 'THRESHOLD');
const calcLabel = (v: string) => CALC_TYPES.find((c) => c.value === v)?.label ?? v;
const VEHICLE_LABEL: Record<string, string> = { CAR: 'Car / 4-wheeler', TWO_WHEELER: 'Two-wheeler', OTHER: 'Other' };
const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

export default function BillingLegacy() {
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
  rateBasis: 'PER_MONTH', baseHeadId: '', occupancy: '', gstAlways: false, description: '', sortOrder: '100', active: true, initialRate: '', schemeId: '', minRate: '', meterUnit: '',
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
  if (!rates.length) return x.calc_type === 'PCT_OF_COST' && x.min_rate != null ? `${Number(x.min_rate)}% p.a. of cost (minimum)` : 'Not set';
  const fmt = (r: Row) => (x.calc_type === 'PERCENT_OF_HEAD' ? `${Number(r.rate)}%` : x.calc_type === 'PCT_OF_COST' ? `${Number(r.rate)}% p.a. of cost`
    : x.calc_type === 'METERED' ? `${inr(r.rate)}/${x.meter_unit ?? 'unit'}` : x.calc_type === 'PER_SQFT' ? `${inr(r.rate)}/sq ft` : inr(r.rate));
  const def = rates.find((r) => r.scope === 0);
  const types = rates.filter((r) => r.scope === 1);
  const units = rates.filter((r) => r.scope === 2).length;
  const parts = [def ? fmt(def) + (x.calc_type === 'PERCENT_OF_HEAD' && x.base_head_name ? ` of ${x.base_head_name}` : '') : null,
    ...types.map((r) => `${r.label} ${fmt(r)}`), units ? `+${units} unit override${units > 1 ? 's' : ''}` : null];
  return parts.filter(Boolean).join(' · ');
}

export function Heads() {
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
  const schemes = useQuery({ queryKey: ['billing-schemes'], queryFn: () => api.get<Row[]>('/admin/billing/schemes').then((x) => x.data) });
  const templates = useQuery({ queryKey: ['billing-templates'], queryFn: () => api.get<Row[]>('/admin/billing/templates').then((x) => x.data) });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Row>('/admin/settings').then((x) => x.data) });
  const limit = Number(settings.data?.settings?.gst_monthly_threshold ?? 7500);
  const gstOn = settings.data?.settings?.gst_registered !== false;
  const [saveTpl, setSaveTpl] = useState<{ name: string; description: string } | null>(null);
  // construction cost (₹/sq ft) used by "% p.a. of construction cost" heads — edited inside the head dialog
  const cost = useQuery({ queryKey: ['billing-cost'], queryFn: () => api.get<Row>('/admin/billing/cost-settings').then((x) => x.data) });
  const [costDraft, setCostDraft] = useState<{ society: string; types: Record<string, string> } | null>(null);
  const costFrom = (d?: Row) => ({
    society: d?.societyCostPerSqft == null ? '' : String(Number(d.societyCostPerSqft)),
    types: Object.fromEntries((d?.unitTypes ?? []).map((t: Row) => [t.code, t.construction_cost_per_sqft == null ? '' : String(Number(t.construction_cost_per_sqft))])),
  });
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
        schemeId: f.schemeId ? Number(f.schemeId) : null, minRate: f.calcType === 'PCT_OF_COST' && f.minRate !== '' ? Number(f.minRate) : null,
        meterUnit: f.calcType === 'METERED' ? f.meterUnit || null : null,
      };
      const saveCost = () => (f.calcType === 'PCT_OF_COST' && costDraft ? api.put('/admin/billing/cost-settings', {
        societyCostPerSqft: costDraft.society === '' ? null : Number(costDraft.society),
        unitTypes: Object.entries(costDraft.types).map(([code, v]) => ({ code, costPerSqft: v === '' ? null : Number(v) })),
      }).then(() => { qc.invalidateQueries({ queryKey: ['billing-cost'] }); }) : Promise.resolve());
      if (f.id) return api.put(`/admin/billing/charge-heads/${f.id}`, body).then(saveCost).then(() => null);
      return api.post<Row>('/admin/billing/charge-heads', body).then(async (res) => {
        const id = res.data.id;
        await saveCost();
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
  const storeTpl = useMutation({
    mutationFn: () => api.post('/admin/billing/templates/save', saveTpl),
    onSuccess: () => { toast.ok('Saved as a template — apply it any time from the template list'); setSaveTpl(null); qc.invalidateQueries({ queryKey: ['billing-templates'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const dropTpl = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/billing/templates/${id}`),
    onSuccess: () => { toast.ok('Template deleted'); setTpl('MH_CHS'); qc.invalidateQueries({ queryKey: ['billing-templates'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const builtIn = (templates.data ?? []).filter((t) => t.builtIn);
  const saved = (templates.data ?? []).filter((t) => !t.builtIn);
  const selected = (templates.data ?? []).find((t) => t.code === tpl);
  const counts = { NONE: 0, THRESHOLD: 0, ALWAYS: 0 } as Record<string, number>;
  (heads.data ?? []).filter((h) => h.is_active).forEach((h) => { counts[gstTreatment(h)] += 1; });

  const open = (x?: Row) => { setCostDraft(costFrom(cost.data)); openHead(x); };
  const openHead = (x?: Row) => setEdit(x ? {
    id: x.id, code: x.code, name: x.name, calcType: x.calc_type, incomeAccountId: String(x.income_account_id), gstApplicable: x.gst_applicable,
    gstRate: String(Number(x.gst_rate ?? 18)), hsnSac: x.hsn_sac ?? '999599', rateBasis: x.rate_basis ?? 'PER_MONTH', baseHeadId: x.base_head_id ? String(x.base_head_id) : '',
    occupancy: x.occupancy ?? '', gstAlways: !!x.gst_always, description: x.description ?? '', sortOrder: String(x.sort_order ?? 100), active: x.is_active, initialRate: '',
    schemeId: x.scheme_id ? String(x.scheme_id) : '', minRate: x.min_rate == null ? '' : String(Number(x.min_rate)), meterUnit: x.meter_unit ?? '',
  } : { ...emptyHead });

  const rateText = (x: Row) => (x.calc_type === 'PARKING'
    ? `${x.slab_count} slab${Number(x.slab_count) === 1 ? '' : 's'}`
    : `${x.rate_count} rate${Number(x.rate_count) === 1 ? '' : 's'}`);
  const f = edit;
  const set = (p: Partial<typeof emptyHead>) => setEdit((e) => (e ? { ...e, ...p } : e));

  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 3, display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
        {canWrite && (
          <Button variant="contained" size="large" startIcon={<AddCircleRoundedIcon />} onClick={() => open()}
            sx={{ borderRadius: 99, px: 2.5, fontWeight: 700, boxShadow: 'none', background: 'linear-gradient(135deg, #3949ab 0%, #00897b 100%)' }}>
            New charge head
          </Button>
        )}
        {canWrite && (
          <Button variant="outlined" startIcon={<BookmarkAddRoundedIcon />} sx={{ borderRadius: 99 }}
            onClick={() => setSaveTpl({ name: '', description: '' })} disabled={!(heads.data ?? []).length}>
            Save as template
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        {canWrite && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ width: { xs: '100%', md: 'auto' } }}>
            <TextField select size="small" value={tpl} onChange={(e) => setTpl(e.target.value)} sx={{ minWidth: 320, maxWidth: 440 }} label="Start from a template">
              <ListSubheader>Built-in</ListSubheader>
              {builtIn.map((t) => <MenuItem key={t.code} value={t.code}>{t.description}</MenuItem>)}
              {saved.length > 0 && <ListSubheader>Saved by your society</ListSubheader>}
              {saved.map((t) => <MenuItem key={t.code} value={t.code}>{t.name} · {t.head_count} heads</MenuItem>)}
            </TextField>
            <Button variant="outlined" startIcon={<PlaylistAddCheckRoundedIcon />} sx={{ borderRadius: 99 }}
              onClick={() => { if (window.confirm('Apply this template? Heads with the same code and their default rates are overwritten. Past bills are not changed.')) apply.mutate(); }}>Apply</Button>
            {selected && !selected.builtIn && (
              <IconButton color="error" title="Delete this saved template" onClick={() => { if (window.confirm(`Delete the saved template “${selected.name}”?`)) dropTpl.mutate(selected.id); }}>
                <DeleteOutlineRoundedIcon />
              </IconButton>
            )}
          </Stack>
        )}
      </Paper>
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' } }}>
        {GST_TREATMENTS.map((g) => (
          <Paper key={g.value} variant="outlined" sx={{ p: 1.75, borderRadius: 3, borderColor: alpha(g.color, 0.3), bgcolor: alpha(g.color, 0.04) }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography fontWeight={750} sx={{ color: g.color }}>{g.value === 'THRESHOLD' ? `Taxable above ₹${limit.toLocaleString('en-IN')}/month` : g.label}</Typography>
              <Chip size="small" label={`${counts[g.value]} head${counts[g.value] === 1 ? '' : 's'}`} sx={{ bgcolor: alpha(g.color, 0.12), color: g.color, fontWeight: 700 }} />
            </Stack>
            <Typography variant="caption" color="text.secondary">{g.value === 'THRESHOLD' ? g.help.replace('₹7,500', `₹${limit.toLocaleString('en-IN')}`) : g.help}</Typography>
          </Paper>
        ))}
      </Box>
      {!gstOn && <Alert severity="warning" sx={{ mb: 2 }}>GST is switched off for the society (Settings → Billing &amp; GST), so no GST is charged on any head.</Alert>}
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
          { key: 'scheme_name', label: 'Scheme', hide: 'md', render: (x) => (x.scheme_name ? <Chip size="small" color="secondary" variant="outlined" label={x.scheme_name} /> : <Typography variant="caption" color="text.secondary">All units</Typography>) },
          { key: 'calc_type', label: 'Calculated as', render: (x) => <>{calcLabel(x.calc_type)}{x.base_head_name ? <Typography variant="caption" color="text.secondary" display="block">of {x.base_head_name}</Typography> : null}</> },
          { key: 'current', label: 'Current rate', render: (x) => <Typography variant="body2" fontWeight={600} color={currentRateText(x) === 'Not set' ? 'warning.main' : 'text.primary'}>{currentRateText(x)}</Typography> },
          { key: 'rate_basis', label: 'Rate is', hide: 'md', render: (x) => (['INTEREST', 'MANUAL', 'PERCENT_OF_HEAD', 'METERED'].includes(x.calc_type) ? '—' : x.calc_type === 'PCT_OF_COST' ? 'Per year, pro-rata' : x.rate_basis === 'PER_BILL' ? 'Per bill' : 'Per month') },
          { key: 'occupancy', label: 'Who pays', hide: 'md', render: (x) => (x.occupancy ? `${x.occupancy === 'TENANTED' ? 'Tenanted' : x.occupancy === 'VACANT' ? 'Vacant' : 'Owner-occupied'} only` : 'All units') },
          { key: 'gst', label: 'GST', hide: 'md', render: (x) => { const g = GST_TREATMENTS.find((t) => t.value === gstTreatment(x))!; return (
            <Chip size="small" label={g.value === 'NONE' ? 'Non-taxable' : `${Number(x.gst_rate)}% ${g.value === 'ALWAYS' ? 'always' : `> ₹${limit.toLocaleString('en-IN')}/mo`}`}
              sx={{ bgcolor: alpha(g.color, 0.1), color: g.color, fontWeight: 700 }} />); } },
          { key: 'income_account_name', label: 'Posts to', hide: 'md' },
          { key: 'is_active', label: '', render: (x) => <Chip size="small" label={x.is_active ? 'Active' : 'Inactive'} color={x.is_active ? 'success' : 'default'} variant="outlined" /> },
          { key: 'act', label: '', align: 'right', render: (x) => (
            x.calc_type === 'PARKING'
              ? <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); setSlabFor(x); }}>Set vehicle rates · {rateText(x)}</Button>
              : ['INTEREST', 'MANUAL'].includes(x.calc_type) ? null
                : <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); setRateFor(x); }}>{['PERCENT_OF_HEAD', 'PCT_OF_COST'].includes(x.calc_type) ? 'Change %' : 'Change rate'} · {rateText(x)}</Button>) },
        ]} />

      {f && (
        <FormDialog open title={f.id ? `Edit — ${f.name}` : 'New charge head'} onClose={() => setEdit(null)} onSubmit={() => save.mutate()} busy={save.isPending} maxWidth="md">
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr' } }}>
            <TextField label="Name shown on the bill" value={f.name} onChange={(e) => set({ name: e.target.value })} required />
            <TextField label="Code" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s+/g, '_') })} required disabled={!!f.id} />
          </Box>
          <TextField select label="How is it calculated?" value={f.calcType} onChange={(e) => set({ calcType: e.target.value })} helperText={CALC_TYPES.find((c) => c.value === f.calcType)?.help}>
            {CALC_TYPES.filter((c) => c.value !== 'METERED' || f.calcType === 'METERED').map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
          </TextField>
          {f.calcType === 'PERCENT_OF_HEAD' && (
            <TextField select label="Percentage of which charge?" value={f.baseHeadId} onChange={(e) => set({ baseHeadId: e.target.value })} required>
              {(heads.data ?? []).filter((h) => h.id !== f.id && !['PERCENT_OF_HEAD', 'INTEREST'].includes(h.calc_type)).map((h) => <MenuItem key={h.id} value={String(h.id)}>{h.name}</MenuItem>)}
            </TextField>
          )}
          <TextField select label="Billing scheme" value={f.schemeId} onChange={(e) => set({ schemeId: e.target.value })} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}
            helperText="Pick a scheme to bill this charge only to its unit types (e.g. Commercial). Leave as “All units” for common charges.">
            <MenuItem value="">All units (every scheme)</MenuItem>
            {(schemes.data ?? []).map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}{s.unit_type_names ? ` — ${s.unit_type_names}` : ''}</MenuItem>)}
          </TextField>
          {f.calcType === 'PCT_OF_COST' && (
            <TextField label="Legal minimum (% p.a.)" type="number" value={f.minRate} onChange={(e) => set({ minRate: e.target.value })}
              helperText="Sinking fund 0.25 · Repair & maintenance fund 0.75 (model bye-laws). A lower rate is raised to this minimum; blank = no minimum." />
          )}
          {f.calcType === 'PCT_OF_COST' && costDraft && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5, bgcolor: alpha('#5e35b1', 0.03), borderColor: alpha('#5e35b1', 0.25) }}>
              <Typography fontWeight={700} sx={{ color: '#5e35b1' }}>Construction cost per sq ft</Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1.5 }}>
                Unit cost = area × rate (land excluded). Shared by all cost-based heads (sinking fund, repair fund). A unit-type rate overrides the society rate.
                E.g. 650 sq ft × ₹2,500 = ₹16,25,000 → 0.25% = ₹4,062.50 a year (₹1,015.63 a quarter).
              </Typography>
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <TextField label="Society rate (₹ per sq ft)" type="number" value={costDraft.society} onChange={(e) => setCostDraft({ ...costDraft, society: e.target.value })} />
                {(cost.data?.unitTypes ?? []).map((t: Row) => (
                  <TextField key={t.code} label={`${t.name} (${t.unit_count} units) ₹/sq ft`} type="number" value={costDraft.types[t.code] ?? ''} placeholder="Uses society rate"
                    InputLabelProps={{ shrink: true }} onChange={(e) => setCostDraft({ ...costDraft, types: { ...costDraft.types, [t.code]: e.target.value } })} />
                ))}
              </Box>
            </Paper>
          )}
          {f.calcType === 'METERED' && (
            <TextField label="Meter unit (kL, kWh, units …)" value={f.meterUnit} onChange={(e) => set({ meterUnit: e.target.value })} />
          )}
          {!f.id && !['PARKING', 'INTEREST', 'MANUAL'].includes(f.calcType) && (
            <TextField label={f.calcType === 'PCT_OF_COST' ? 'Rate (% p.a. of construction cost)' : f.calcType === 'METERED' ? 'Rate (₹ per meter unit)' : f.calcType === 'PERCENT_OF_HEAD' ? 'Percentage (%)' : f.calcType === 'PER_SQFT' ? 'Rate (₹ per sq ft)' : 'Amount (₹)'} type="number"
              value={f.initialRate} onChange={(e) => set({ initialRate: e.target.value })}
              helperText="Default rate for all units from today. Unit-type or unit-wise rates can be added later with “Change rate”." />
          )}
          {!f.id && f.calcType === 'PARKING' && <Alert severity="info">After saving, you will set the per-vehicle rates (1st, 2nd, 3rd car / two-wheeler).</Alert>}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {!['INTEREST', 'MANUAL', 'PERCENT_OF_HEAD', 'PCT_OF_COST', 'METERED'].includes(f.calcType) && (
              <TextField select label="Rate is" value={f.rateBasis} onChange={(e) => set({ rateBasis: e.target.value })}>
                <MenuItem value="PER_MONTH">Per month (× months in cycle)</MenuItem>
                <MenuItem value="PER_BILL">Per bill (fixed per quarter / month)</MenuItem>
              </TextField>
            )}
            <TextField select label="Who pays" value={f.occupancy} onChange={(e) => set({ occupancy: e.target.value })} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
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
          <TextField select label="GST treatment" value={!f.gstApplicable ? 'NONE' : f.gstAlways ? 'ALWAYS' : 'THRESHOLD'}
            onChange={(e) => set({ gstApplicable: e.target.value !== 'NONE', gstAlways: e.target.value === 'ALWAYS' })}
            helperText={GST_TREATMENTS.find((g) => g.value === (!f.gstApplicable ? 'NONE' : f.gstAlways ? 'ALWAYS' : 'THRESHOLD'))?.help.replace('₹7,500', `₹${limit.toLocaleString('en-IN')}`)}>
            {GST_TREATMENTS.map((g) => <MenuItem key={g.value} value={g.value}>{g.value === 'THRESHOLD' ? `Taxable when the monthly total of these heads is above ₹${limit.toLocaleString('en-IN')}` : g.label}</MenuItem>)}
          </TextField>
          {f.gstApplicable && (
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label="GST rate % (CGST + SGST)" type="number" value={f.gstRate} onChange={(e) => set({ gstRate: e.target.value })} />
              <TextField label="SAC" value={f.hsnSac} onChange={(e) => set({ hsnSac: e.target.value })} />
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

      {saveTpl && (
        <FormDialog open title="Save charge heads as a template" onClose={() => setSaveTpl(null)} onSubmit={() => storeTpl.mutate()} busy={storeTpl.isPending} submitLabel="Save template">
          <Alert severity="info">Saves all active heads — calculation, GST treatment, scheme, today's default and unit-type rates, and vehicle rates. Saving again with the same name replaces it.</Alert>
          <TextField label="Template name" value={saveTpl.name} onChange={(e) => setSaveTpl({ ...saveTpl, name: e.target.value })} required autoFocus placeholder="e.g. Sai Kutir 2026-27" />
          <TextField label="Description (optional)" value={saveTpl.description} onChange={(e) => setSaveTpl({ ...saveTpl, description: e.target.value })} />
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
  const pct = head.calc_type === 'PERCENT_OF_HEAD' || head.calc_type === 'PCT_OF_COST';
  const unitLabel = head.calc_type === 'PCT_OF_COST' ? '% p.a. of construction cost' : pct ? '%' : head.calc_type === 'PER_SQFT' ? '₹ per sq ft' : head.calc_type === 'METERED' ? `₹ per ${head.meter_unit ?? 'unit'}` : '₹';
  const per = pct || head.calc_type === 'METERED' ? '' : head.rate_basis === 'PER_BILL' ? ' per bill' : ' per month';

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

export function Preview() {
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

export function Cycles() {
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
