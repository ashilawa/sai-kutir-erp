import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, errMsg, money, Row } from '../../../api';
import { FormDialog, useToast } from '../../../components/common';
import DataTable from '../../../components/DataTable';
import { SearchField, StatusPill } from '../../../components/ui';
import { Hint, Panel, useBanks, useCycles, useHeads, usePerms, useRefresh, useSchemes, useUnitTypes } from './shared';
import { useQueryClient } from '@tanstack/react-query';
import { SocietyLogo, readImage } from '../../../components/Brand';
import { useAuth } from '../../../auth';

// ================================================================ schemes
export function Schemes() {
  const toast = useToast();
  const refresh = useRefresh();
  const { committee } = usePerms();
  const schemes = useSchemes();
  const types = useUnitTypes();
  const empty = { id: 0, name: '', unitTypes: [] as string[], frequency: 'QUARTERLY', dueDays: '15', notes: '', active: true };
  const [f, setF] = useState<typeof empty | null>(null);
  const taken = useMemo(() => {
    const m: Record<string, string> = {};
    (schemes.data ?? []).filter((s) => s.is_active && s.id !== f?.id).forEach((s) => String(s.unit_types_csv ?? '').split(',').filter(Boolean).forEach((c) => { m[c] = s.name; }));
    return m;
  }, [schemes.data, f?.id]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f!.name, unitTypes: f!.unitTypes, frequency: f!.frequency, dueDays: Number(f!.dueDays || 15), notes: f!.notes, active: f!.active };
      return f!.id ? api.put(`/admin/billing/schemes/${f!.id}`, body) : api.post('/admin/billing/schemes', body);
    },
    onSuccess: () => { toast.ok('Scheme saved'); setF(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/billing/schemes/${id}`),
    onSuccess: () => { toast.ok('Scheme removed'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const open = (s?: Row) => setF(s ? {
    id: s.id, name: s.name, unitTypes: String(s.unit_types_csv ?? '').split(',').filter(Boolean), frequency: s.frequency ?? 'QUARTERLY',
    dueDays: String(s.due_days ?? 15), notes: s.notes ?? '', active: s.is_active,
  } : { ...empty });

  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#5e35b1">
        A <b>billing scheme</b> is a separate billing setup for a group of unit types — e.g. <b>Residential</b> (flats) billed quarterly and <b>Commercial</b> (shops, offices) billed monthly with its own charges.
        Charge heads tied to a scheme bill only those units; heads with no scheme bill every unit. Each scheme can have its own cycles and bill notes.
      </Hint>
      <Panel title="Billing schemes" subtitle="Each unit type belongs to at most one active scheme"
        actions={committee && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => open()}>New scheme</Button>}>
        <DataTable rows={schemes.data} empty="No schemes yet — every unit uses the common setup. Add Residential and Commercial to bill them differently."
          onRowClick={committee ? open : undefined} accent={(s) => (s.is_active ? '#5e35b1' : '#bdbdbd')}
          columns={[
            { key: 'name', label: 'Scheme', render: (s) => <Typography fontWeight={700} variant="body2">{s.name}</Typography> },
            { key: 'unit_type_names', label: 'Unit types', render: (s) => <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>{String(s.unit_type_names ?? '—').split(', ').map((t) => <Chip key={t} size="small" label={t} variant="outlined" />)}</Stack> },
            { key: 'unit_count', label: 'Units', align: 'right' },
            { key: 'frequency', label: 'Billed', hide: 'sm', render: (s) => (s.frequency === 'MONTHLY' ? 'Monthly' : 'Quarterly') },
            { key: 'head_count', label: 'Own charges', align: 'right', hide: 'md' },
            { key: 'cycle_count', label: 'Cycles', align: 'right', hide: 'md' },
            { key: 'is_active', label: '', render: (s) => <StatusPill status={s.is_active ? 'APPROVED' : 'ENDED'} label={s.is_active ? 'Active' : 'Inactive'} /> },
          ]} />
      </Panel>
      {f && (
        <FormDialog open title={f.id ? `Edit scheme — ${f.name}` : 'New billing scheme'} onClose={() => setF(null)} onSubmit={() => save.mutate()} busy={save.isPending}>
          <TextField label="Name (e.g. Residential, Commercial)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          <Box>
            <Typography variant="body2" fontWeight={600} sx={{ mb: 0.5 }}>Unit types in this scheme</Typography>
            <Stack direction="row" flexWrap="wrap" useFlexGap>
              {(types.data ?? []).map((t) => (
                <FormControlLabel key={t.code} disabled={!!taken[t.code]}
                  control={<Checkbox checked={f.unitTypes.includes(t.code)} onChange={(e) => setF({ ...f, unitTypes: e.target.checked ? [...f.unitTypes, t.code] : f.unitTypes.filter((c) => c !== t.code) })} />}
                  label={<span>{t.name}{taken[t.code] && <Typography component="span" variant="caption" color="text.secondary"> (in {taken[t.code]})</Typography>}</span>} />
              ))}
            </Stack>
          </Box>
          <Stack direction="row" spacing={2}>
            <TextField select fullWidth label="Billing frequency" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>
              <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
            </TextField>
            <TextField fullWidth label="Due in (days)" type="number" value={f.dueDays} onChange={(e) => setF({ ...f, dueDays: e.target.value })} />
          </Stack>
          <TextField label="Notes printed on this scheme's bills" multiline minRows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })}
            helperText="Leave blank to use the society's general bill notes." />
          <FormControlLabel control={<Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label="Active" />
          {!!f.id && <Button color="error" onClick={() => { if (window.confirm('Remove this scheme? Its charge heads go back to “all units”.')) { del.mutate(f.id); setF(null); } }}>Remove scheme</Button>}
        </FormDialog>
      )}
    </>
  );
}

// ================================================================ sinking / repair fund (construction cost)
export function FundRules() {
  const toast = useToast();
  const refresh = useRefresh();
  const { committee } = usePerms();
  const q = useQuery({ queryKey: ['billing-cost'], queryFn: () => api.get<Row>('/admin/billing/cost-settings').then((r) => r.data) });
  const heads = useHeads();
  const [society, setSociety] = useState('');
  const [types, setTypes] = useState<Record<string, string>>({});
  const [unitEdit, setUnitEdit] = useState<Row | null>(null);
  const [unitCost, setUnitCost] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (!q.data) return;
    setSociety(q.data.societyCostPerSqft == null ? '' : String(Number(q.data.societyCostPerSqft)));
    setTypes(Object.fromEntries((q.data.unitTypes ?? []).map((t: Row) => [t.code, t.construction_cost_per_sqft == null ? '' : String(Number(t.construction_cost_per_sqft))])));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/billing/cost-settings', {
      societyCostPerSqft: society === '' ? null : Number(society),
      unitTypes: Object.entries(types).map(([code, v]) => ({ code, costPerSqft: v === '' ? null : Number(v) })),
    }),
    onSuccess: () => { toast.ok('Construction cost saved'); q.refetch(); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const saveUnit = useMutation({
    mutationFn: () => api.put(`/admin/billing/units/${unitEdit!.id}/construction-cost`, { cost: unitCost === '' ? null : Number(unitCost) }),
    onSuccess: () => { toast.ok('Unit cost saved'); setUnitEdit(null); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const fundHeads = (heads.data ?? []).filter((h) => h.calc_type === 'PCT_OF_COST');
  const units = (q.data?.units ?? []).filter((u: Row) => !search || String(u.unit).toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#5e35b1">
        Under the model bye-laws the <b>sinking fund</b> is at least <b>0.25% p.a.</b> and the <b>repairs & maintenance fund</b> at least <b>0.75% p.a.</b> of each flat's
        construction cost (land excluded). Set the cost here, then set those charge heads to <b>“% p.a. of construction cost”</b> with the rate you want (e.g. 0.30%) and the
        legal minimum (0.25 / 0.75). A cycle bills the yearly amount pro-rata (¼ for a quarter, 1/12 for a month).
      </Hint>
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        <Panel title="Construction cost per sq ft" subtitle="Unit cost = carpet/built-up area × rate. A unit's own cost overrides this."
          actions={committee && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>}>
          <Stack spacing={2}>
            <TextField label="Society default (₹ per sq ft)" type="number" value={society} onChange={(e) => setSociety(e.target.value)} disabled={!committee} />
            {(q.data?.unitTypes ?? []).map((t: Row) => (
              <TextField key={t.code} size="small" label={`${t.name} (${t.unit_count} units) — ₹ per sq ft`} type="number" value={types[t.code] ?? ''} placeholder="Uses society default"
                onChange={(e) => setTypes({ ...types, [t.code]: e.target.value })} disabled={!committee} InputLabelProps={{ shrink: true }} />
            ))}
          </Stack>
        </Panel>
        <Panel title="Fund charge heads" subtitle="Heads calculated as % p.a. of construction cost">
          {fundHeads.length === 0 ? (
            <Alert severity="warning">No charge head uses “% p.a. of construction cost” yet. Open <b>Charge heads & rates</b>, edit Sinking Fund and Repair Fund and
              change “How is it calculated?” — then set the rate with “Change %”.</Alert>
          ) : fundHeads.map((h) => (
            <Box key={h.id} sx={{ p: 1.5, mb: 1, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Stack direction="row" justifyContent="space-between"><Typography fontWeight={700}>{h.name}</Typography>
                {h.min_rate != null && <Chip size="small" color="secondary" label={`min ${Number(h.min_rate)}% p.a.`} />}</Stack>
              <Typography variant="body2" color="text.secondary">{h.scheme_name ? `${h.scheme_name} only` : 'All units'}</Typography>
            </Box>
          ))}
          <Typography variant="caption" color="text.secondary">Example: flat of 650 sq ft × ₹2,500 = ₹16,25,000 cost → sinking fund 0.25% = ₹4,062.50 a year (₹1,015.63 a quarter).</Typography>
        </Panel>
      </Box>
      <Panel title="Construction cost by unit" subtitle="Click a unit to enter its actual cost (e.g. from the agreement); blank uses area × rate"
        actions={<SearchField value={search} onChange={setSearch} placeholder="Find unit" />}>
        <DataTable rows={units} dense pageSize={15} onRowClick={committee ? (u) => { setUnitEdit(u); setUnitCost(u.construction_cost == null ? '' : String(Number(u.construction_cost))); } : undefined}
          columns={[
            { key: 'unit', label: 'Unit', render: (u) => <b>{u.unit}</b> },
            { key: 'area_sqft', label: 'Area (sq ft)', align: 'right', render: (u) => (u.area_sqft ? Number(u.area_sqft) : '—') },
            { key: 'construction_cost', label: 'Own cost', align: 'right', hide: 'sm', render: (u) => (u.construction_cost ? money(u.construction_cost) : '—') },
            { key: 'effective_cost', label: 'Cost used', align: 'right', render: (u) => (u.effective_cost ? <b>{money(u.effective_cost)}</b> : <Typography variant="caption" color="warning.main">Not set</Typography>) },
            { key: 'sf', label: '0.25% p.a.', align: 'right', hide: 'md', render: (u) => (u.effective_cost ? money(Number(u.effective_cost) * 0.0025) : '—') },
            { key: 'rf', label: '0.75% p.a.', align: 'right', hide: 'md', render: (u) => (u.effective_cost ? money(Number(u.effective_cost) * 0.0075) : '—') },
          ]} />
      </Panel>
      <FormDialog open={!!unitEdit} title={`Construction cost — ${unitEdit?.unit ?? ''}`} onClose={() => setUnitEdit(null)} onSubmit={() => saveUnit.mutate()} busy={saveUnit.isPending}>
        <TextField label="Construction cost of this unit (₹, excluding land)" type="number" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} helperText="Leave blank to use area × rate per sq ft." />
      </FormDialog>
    </>
  );
}

// ================================================================ notes
export function Notes() {
  const toast = useToast();
  const { committee } = usePerms();
  const q = useQuery({ queryKey: ['billing-notes'], queryFn: () => api.get<Row>('/admin/billing/notes').then((r) => r.data) });
  const [society, setSociety] = useState('');
  const [schemes, setSchemes] = useState<Row[]>([]);
  useEffect(() => { if (q.data) { setSociety(q.data.societyNotes ?? ''); setSchemes(q.data.schemes ?? []); } }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/billing/notes', { societyNotes: society, schemes: schemes.map((s) => ({ id: s.id, notes: s.notes })) }),
    onSuccess: () => { toast.ok('Billing notes saved'); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#5e35b1">Notes are printed at the foot of each bill — payment instructions, interest policy, cheque details. A scheme's own notes replace the general notes on its bills.</Hint>
      <Panel title="General bill notes" actions={committee && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save notes</Button>}>
        <TextField fullWidth multiline minRows={5} value={society} onChange={(e) => setSociety(e.target.value)} disabled={!committee}
          placeholder={'1. Please pay by the due date to avoid interest @ 21% p.a.\n2. Cheques in favour of the society.\n3. Quote your flat number in UPI / NEFT remarks.'} />
      </Panel>
      {schemes.map((s, i) => (
        <Panel key={s.id} title={`${s.name} scheme notes`} subtitle="Blank = use the general notes">
          <TextField fullWidth multiline minRows={3} value={s.notes ?? ''} disabled={!committee}
            onChange={(e) => setSchemes(schemes.map((x, j) => (j === i ? { ...x, notes: e.target.value } : x)))} />
        </Panel>
      ))}
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
        <InvoiceLogo />
        <InvoiceBank />
      </Box>
    </>
  );
}

/** Logo printed on invoices (same as the society logo in the header). */
function InvoiceLogo() {
  const toast = useToast();
  const qc = useQueryClient();
  const { session, patchSociety } = useAuth();
  const { committee } = usePerms();
  const logo = useMutation({
    mutationFn: (dataUrl: string | null) => api.put<Row>('/admin/settings/logo', { dataUrl }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(d.logoVersion ? 'Invoice logo updated' : 'Logo removed'); patchSociety({ logoVersion: d.logoVersion ?? null }); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const pick = async (file?: File) => { if (!file) return; try { logo.mutate(await readImage(file, 500)); } catch (e) { toast.fail((e as Error).message); } };
  return (
    <Panel title="Invoice logo" subtitle="Printed at the top of every bill and shown in the header. PNG / JPG, up to 500 KB.">
      <Stack direction="row" spacing={2.5} alignItems="center">
        <Box sx={{ p: 1, border: '1px dashed', borderColor: 'divider', borderRadius: 3 }}>
          <SocietyLogo societyId={session?.societyId} version={session?.logoVersion} size={96} name={session?.societyName} />
        </Box>
        {committee && (
          <Stack spacing={1}>
            <Button variant="contained" component="label" disabled={logo.isPending}>
              {session?.logoVersion ? 'Change logo' : 'Upload logo'}
              <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => pick(e.target.files?.[0])} />
            </Button>
            {!!session?.logoVersion && <Button color="error" onClick={() => logo.mutate(null)}>Remove</Button>}
          </Stack>
        )}
      </Stack>
    </Panel>
  );
}

/** Bank details printed on bills ("For online payment"), taken from the default bank account. */
function InvoiceBank() {
  const toast = useToast();
  const qc = useQueryClient();
  const { committee } = usePerms();
  const banks = useBanks();
  const def = (banks.data ?? [])[0];
  const empty = { displayName: '', bankName: '', accountNumber: '', ifsc: '', branch: '', upiVpa: '' };
  const [f, setF] = useState(empty);
  useEffect(() => { if (def) setF({ displayName: def.display_name ?? '', bankName: def.bank_name ?? '', accountNumber: def.account_number ?? '', ifsc: def.ifsc ?? '', branch: def.branch ?? '', upiVpa: def.upi_vpa ?? '' }); }, [def?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, displayName: f.displayName || f.bankName || 'Bank account', isDefault: true };
      return def ? api.put(`/admin/bank-accounts/${def.id}`, body) : api.post('/admin/bank-accounts', body);
    },
    onSuccess: () => { toast.ok('Bank details saved'); qc.invalidateQueries({ queryKey: ['bank-accounts'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === 'ifsc' ? e.target.value.toUpperCase() : e.target.value });
  return (
    <Panel title="Bank details on the bill" subtitle="Printed under “For online payment”, from the default bank account."
      actions={committee && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending || !f.bankName}>Save bank details</Button>}>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <TextField size="small" label="Bank name" value={f.bankName} onChange={set('bankName')} disabled={!committee} />
        <TextField size="small" label="Branch" value={f.branch} onChange={set('branch')} disabled={!committee} />
        <TextField size="small" label="Account number" value={f.accountNumber} onChange={set('accountNumber')} disabled={!committee}
          error={!!def && !f.accountNumber} helperText={!!def && !f.accountNumber ? 'Not entered yet — bills show the bank without an account number' : ' '} />
        <TextField size="small" label="IFSC" value={f.ifsc} onChange={set('ifsc')} disabled={!committee} helperText=" " />
        <TextField size="small" label="UPI ID (optional)" value={f.upiVpa} onChange={set('upiVpa')} disabled={!committee} />
        <TextField size="small" label="Ledger name" value={f.displayName} onChange={set('displayName')} disabled={!committee} placeholder="e.g. Bank of Maharashtra – Current A/c" />
      </Box>
    </Panel>
  );
}

// ================================================================ invoice numbering
export function Numbering() {
  const toast = useToast();
  const { committee } = usePerms();
  const q = useQuery({ queryKey: ['numbering'], queryFn: () => api.get<Row>('/admin/accounting/numbering').then((r) => r.data) });
  const [f, setF] = useState({ billPrefix: '', billNext: '', receiptPrefix: '', receiptNext: '' });
  useEffect(() => { if (q.data) setF({ billPrefix: q.data.billPrefix, billNext: String(q.data.billNext), receiptPrefix: q.data.receiptPrefix, receiptNext: String(q.data.receiptNext) }); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/accounting/numbering', { billPrefix: f.billPrefix, billNext: Number(f.billNext), receiptPrefix: f.receiptPrefix, receiptNext: Number(f.receiptNext) }),
    onSuccess: () => { toast.ok('Numbering saved — the next bill and receipt will use it'); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const fy = q.data?.financialYear ?? '';
  const sample = (p: string, n: string) => `${(p || '?').toUpperCase()}/${fy}/${String(Number(n) || 1).padStart(4, '0')}`;
  const card = (title: string, prefixKey: 'billPrefix' | 'receiptPrefix', nextKey: 'billNext' | 'receiptNext', used: number) => (
    <Panel title={title} subtitle={used ? `Highest number used this year: ${used}` : 'None issued yet this year'}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1.5}>
          <TextField size="small" label="Prefix" value={f[prefixKey]} onChange={(e) => setF({ ...f, [prefixKey]: e.target.value.toUpperCase() })} disabled={!committee} sx={{ width: 120 }} />
          <TextField size="small" label="Next number" type="number" value={f[nextKey]} onChange={(e) => setF({ ...f, [nextKey]: e.target.value })} disabled={!committee}
            inputProps={{ min: used + 1 }} error={Number(f[nextKey]) <= used} helperText={Number(f[nextKey]) <= used ? `Must be ${used + 1} or more` : ' '} />
        </Stack>
        <Box sx={{ px: 2, py: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
          <Typography variant="caption" color="text.secondary">Next one will be</Typography>
          <Typography sx={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 20 }}>{sample(f[prefixKey], f[nextKey])}</Typography>
        </Box>
      </Stack>
    </Panel>
  );
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#5e35b1">
        Set where numbering starts when the society begins using the app — e.g. continue from your last manual invoice. Numbers run per financial year
        ({fy}) as <b>PREFIX/YEAR/NNNN</b>. You can only move the number forward past numbers already used.
      </Hint>
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        {card('Bills / invoices', 'billPrefix', 'billNext', Number(q.data?.billUsed ?? 0))}
        {card('Receipts', 'receiptPrefix', 'receiptNext', Number(q.data?.receiptUsed ?? 0))}
      </Box>
      {committee && <Button variant="contained" size="large" onClick={() => save.mutate()} disabled={save.isPending || !q.data}>Save numbering</Button>}
    </>
  );
}

// ================================================================ meter reading
export function MeterReading() {
  const toast = useToast();
  const { canWrite } = usePerms();
  const cycles = useCycles();
  const heads = useHeads();
  const metered = (heads.data ?? []).filter((h) => h.calc_type === 'METERED');
  const [cycleId, setCycleId] = useState('');
  const [headId, setHeadId] = useState('');
  const [vals, setVals] = useState<Record<number, { previous: string; current: string }>>({});
  const q = useQuery({
    queryKey: ['meter', cycleId, headId], enabled: !!cycleId && !!headId,
    queryFn: () => api.get<Row[]>('/admin/billing/meter-readings', { params: { cycleId, headId } }).then((r) => r.data),
  });
  useEffect(() => {
    setVals(Object.fromEntries((q.data ?? []).map((r) => [r.property_id, { previous: String(Number(r.previous_reading ?? 0)), current: r.current_reading == null ? '' : String(Number(r.current_reading)) }])));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/billing/meter-readings', {
      cycleId: Number(cycleId), headId: Number(headId),
      readings: Object.entries(vals).filter(([, v]) => v.current !== '').map(([pid, v]) => ({ propertyId: Number(pid), previous: Number(v.previous || 0), current: Number(v.current) })),
    }),
    onSuccess: () => { toast.ok('Readings saved'); q.refetch(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const head = metered.find((h) => String(h.id) === headId);
  const open = (cycles.data ?? []).filter((c) => c.status !== 'CLOSED');
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color="#5e35b1">
        For charges such as water billed on consumption, create a charge head with “Metered (reading × rate)”, then enter each unit's reading here before generating the cycle's bills.
        The previous reading is carried from the last cycle.
      </Hint>
      {metered.length === 0 && <Alert severity="info" sx={{ mb: 2 }}>No metered charge head yet. Add one under Charge heads & rates (e.g. Water charges, ₹ per kL).</Alert>}
      <Panel title="Readings" actions={canWrite && !!q.data?.length && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save readings</Button>}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField select size="small" label="Billing cycle" value={cycleId} onChange={(e) => setCycleId(e.target.value)} sx={{ minWidth: 240 }}>
            {open.map((c) => <MenuItem key={c.id} value={String(c.id)}>{c.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Metered charge" value={headId} onChange={(e) => setHeadId(e.target.value)} sx={{ minWidth: 220 }}>
            {metered.map((h) => <MenuItem key={h.id} value={String(h.id)}>{h.name}</MenuItem>)}
          </TextField>
        </Stack>
        {cycleId && headId && (
          <DataTable rows={q.data} dense maxHeight={520}
            columns={[
              { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
              { key: 'owner_names', label: 'Owner', hide: 'md' },
              { key: 'prev', label: 'Previous', render: (r) => <TextField size="small" type="number" sx={{ width: 110 }} value={vals[r.property_id]?.previous ?? ''} disabled={!canWrite}
                onChange={(e) => setVals({ ...vals, [r.property_id]: { ...vals[r.property_id], previous: e.target.value } })} /> },
              { key: 'cur', label: 'Current', render: (r) => <TextField size="small" type="number" sx={{ width: 110 }} value={vals[r.property_id]?.current ?? ''} disabled={!canWrite}
                onChange={(e) => setVals({ ...vals, [r.property_id]: { ...vals[r.property_id], current: e.target.value } })} /> },
              { key: 'used', label: `Used (${head?.meter_unit ?? 'units'})`, align: 'right', render: (r) => {
                const v = vals[r.property_id]; if (!v || v.current === '') return '—';
                const u = Number(v.current) - Number(v.previous || 0); return <Typography variant="body2" color={u < 0 ? 'error' : 'text.primary'} fontWeight={700}>{u}</Typography>;
              } },
            ]} />
        )}
      </Panel>
    </>
  );
}
