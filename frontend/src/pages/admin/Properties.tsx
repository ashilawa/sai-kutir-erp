import { Autocomplete, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row } from '../../api';
import { COMMITTEE_ROLES, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, pretty, useToast } from '../../components/common';
import { CATEGORY_COLOR } from '../../components/StructureEditors';
import DataTable from '../../components/DataTable';

const empty = { unitNo: '', wing: '', floor: '', propertyType: '', areaSqft: '', occupancy: '' };

export default function Properties() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [q, setQ] = useState('');
  const [params, setParams] = useSearchParams();
  const [pick, setPick] = useState(false);
  const [picked, setPicked] = useState<Row | null>(null);

  const { data } = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data) });
  const types = useQuery({ queryKey: ['unit-types', '/admin'], queryFn: () => api.get<Row[]>('/admin/unit-types').then((r) => r.data) });
  const wings = useQuery({ queryKey: ['wings', '/admin'], queryFn: () => api.get<Row[]>('/admin/wings').then((r) => r.data) });
  const [typeFilter, setTypeFilter] = useState('');
  const [wingFilter, setWingFilter] = useState('');

  // sidebar shortcuts: Units management → Add unit (?action=add) / Change ownership (?action=transfer)
  const action = params.get('action');
  useEffect(() => {
    if (!action || !types.data) return;
    if (action === 'add' && canWrite) { setForm({ ...empty, propertyType: types.data.find((t) => t.is_active)?.code ?? '' }); setOpen(true); }
    if (action === 'transfer' && COMMITTEE_ROLES.includes(session?.role ?? '')) { setPicked(null); setPick(true); }
    params.delete('action'); setParams(params, { replace: true });
  }, [action, types.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: () => api.post('/admin/properties', {
      unitNo: form.unitNo, wing: form.wing || null, floor: form.floor === '' ? null : Number(form.floor),
      propertyType: form.propertyType, areaSqft: Number(form.areaSqft || 0), occupancy: form.occupancy || null,
    }),
    onSuccess: () => { toast.ok('Unit added'); setOpen(false); setForm(empty); qc.invalidateQueries({ queryKey: ['properties'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); return api.post('/admin/properties/import', fd); },
    onSuccess: (r) => { toast.ok(`Imported ${r.data.properties} units and ${r.data.members} owners`); qc.invalidateQueries({ queryKey: ['properties'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return data?.filter((r) => (!t || `${r.wing ?? ''}-${r.unit_no} ${r.owners ?? ''}`.toLowerCase().includes(t))
      && (!typeFilter || r.property_type === typeFilter) && (!wingFilter || (r.wing ?? '') === wingFilter));
  }, [data, q, typeFilter, wingFilter]);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) upload.mutate(f);
    e.target.value = '';
  };

  return (
    <>
      <PageHeader
        title="Units"
        subtitle={types.data ? types.data.filter((t) => t.is_active).map((t) => t.name).join(', ') : undefined}
        actions={canWrite ? (
          <>
            <input ref={fileRef} type="file" accept=".csv" hidden onChange={onFile} />
            <Button variant="outlined" onClick={() => fileRef.current?.click()} disabled={upload.isPending}>Import CSV</Button>
            <Button variant="contained" onClick={() => { setForm({ ...empty, propertyType: types.data?.find((t) => t.is_active)?.code ?? '' }); setOpen(true); }}>Add unit</Button>
          </>
        ) : undefined}
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
        <TextField size="small" placeholder="Search unit or owner" value={q} onChange={(e) => setQ(e.target.value)} sx={{ width: { xs: '100%', sm: 300 } }} />
        <TextField size="small" select label="Type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All types</MenuItem>
          {(types.data ?? []).map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>)}
        </TextField>
        {(wings.data?.length ?? 0) > 0 && (
          <TextField size="small" select label="Wing" value={wingFilter} onChange={(e) => setWingFilter(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All wings</MenuItem>
            {(wings.data ?? []).map((w) => <MenuItem key={w.id} value={w.name}>{w.name}</MenuItem>)}
          </TextField>
        )}
      </Stack>
      <DataTable
        rows={rows}
        onRowClick={(r) => nav(`/admin/properties/${r.id}`)}
        empty="No units yet. Add one, or import a CSV (unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email). Type can be a unit-type code or name.."
        columns={[
          { key: 'unit', label: 'Unit', render: (r) => <b>{r.wing ? `${r.wing}-` : ''}{r.unit_no}</b> },
          { key: 'property_type', label: 'Type', render: (r) => <Chip size="small" variant="outlined" color={CATEGORY_COLOR[r.category] ?? 'default'} label={r.unit_type_name ?? r.property_type} /> },
          { key: 'occupancy', label: 'Occupancy', render: (r) => (r.occupancy === 'TENANTED' ? `Rented${r.let_out_from ? ` · since ${dateStr(r.let_out_from)}` : ''}` : r.occupancy ? pretty(r.occupancy) : '—') },
          { key: 'area_sqft', label: 'Area (sq ft)', align: 'right' },
          { key: 'owners', label: 'Owner(s)', render: (r) => r.bill_to_name ? <span>{r.owners ? `${r.owners} · ` : ''}<i>Bill to: {r.bill_to_name}</i></span> : (r.owners ?? '—') },
          { key: 'vehicles', label: 'Vehicles', align: 'right', render: (r) => (Number(r.vehicles ?? 0) || '—') },
          { key: 'balance', label: 'Balance', align: 'right', render: (r) => (
            Number(r.balance) > 0 ? <Chip size="small" color="error" label={`Due ${money(r.balance)}`} />
              : Number(r.balance) < 0 ? <Chip size="small" color="success" label={`Advance ${money(-Number(r.balance))}`} />
              : <Typography variant="body2" color="text.secondary">Clear</Typography>) },
        ]}
      />
      <FormDialog open={pick} title="Change ownership — choose the unit" onClose={() => setPick(false)} submitLabel="Continue"
        onSubmit={() => { if (picked) nav(`/admin/properties/${picked.id}?action=transfer`); else toast.fail('Choose a unit'); }}>
        <Typography variant="body2" color="text.secondary">Pick the flat / shop being sold or transferred. You will enter the new owner(s) and the transfer date next; the old owners' links end on that date and dues stay with the unit.</Typography>
        <Autocomplete options={data ?? []} value={picked} onChange={(_, v) => setPicked(v)} autoHighlight
          getOptionLabel={(r) => `${r.wing ? `${r.wing}-` : ''}${r.unit_no}${r.owners ? ` · ${r.owners}` : ''}`}
          renderInput={(p) => <TextField {...p} label="Unit" autoFocus />} />
      </FormDialog>
      <FormDialog open={open} title="Add unit" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Unit number" value={form.unitNo} onChange={(e) => setForm({ ...form, unitNo: e.target.value })} required />
        <Autocomplete freeSolo options={(wings.data ?? []).map((w) => w.name as string)} value={form.wing}
          onInputChange={(_, v) => setForm({ ...form, wing: v })}
          renderInput={(params) => <TextField {...params} label="Wing / building (optional — new names are added)" />} />
        <TextField label="Floor" type="number" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} />
        <TextField select label="Type" value={form.propertyType} onChange={(e) => setForm({ ...form, propertyType: e.target.value })}>
          {(types.data ?? []).filter((t) => t.is_active).map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>)}
        </TextField>
        <TextField label="Area (sq ft)" type="number" value={form.areaSqft} onChange={(e) => setForm({ ...form, areaSqft: e.target.value })} required />
        <TextField select label="Occupancy" value={form.occupancy} onChange={(e) => setForm({ ...form, occupancy: e.target.value })}>
          <MenuItem value="">Not set</MenuItem>
          <MenuItem value="OWNER_OCCUPIED">Owner occupied</MenuItem>
          <MenuItem value="TENANTED">Tenanted</MenuItem>
          <MenuItem value="VACANT">Vacant</MenuItem>
        </TextField>
      </FormDialog>
    </>
  );
}
