import { Button, Chip, MenuItem, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errMsg, money, Row } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';

const empty = { unitNo: '', wing: '', floor: '', propertyType: 'FLAT', areaSqft: '', occupancy: '' };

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

  const { data } = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data) });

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
    return t ? data?.filter((r) => `${r.wing ?? ''}-${r.unit_no} ${r.owners ?? ''}`.toLowerCase().includes(t)) : data;
  }, [data, q]);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) upload.mutate(f);
    e.target.value = '';
  };

  return (
    <>
      <PageHeader
        title="Units"
        subtitle="Flats, shops, offices and halls"
        actions={canWrite ? (
          <>
            <input ref={fileRef} type="file" accept=".csv" hidden onChange={onFile} />
            <Button variant="outlined" onClick={() => fileRef.current?.click()} disabled={upload.isPending}>Import CSV</Button>
            <Button variant="contained" onClick={() => setOpen(true)}>Add unit</Button>
          </>
        ) : undefined}
      />
      <TextField size="small" placeholder="Search unit or owner" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 2, width: { xs: '100%', sm: 320 } }} />
      <DataTable
        rows={rows}
        onRowClick={(r) => nav(`/admin/properties/${r.id}`)}
        empty="No units yet. Add one, or import a CSV (unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email)."
        columns={[
          { key: 'unit', label: 'Unit', render: (r) => <b>{r.wing ? `${r.wing}-` : ''}{r.unit_no}</b> },
          { key: 'property_type', label: 'Type' },
          { key: 'area_sqft', label: 'Area (sq ft)', align: 'right' },
          { key: 'owners', label: 'Owner(s)' },
          { key: 'balance', label: 'Balance', align: 'right', render: (r) => (
            Number(r.balance) > 0 ? <Chip size="small" color="error" label={`Due ${money(r.balance)}`} />
              : Number(r.balance) < 0 ? <Chip size="small" color="success" label={`Advance ${money(-Number(r.balance))}`} />
              : <Typography variant="body2" color="text.secondary">Clear</Typography>) },
        ]}
      />
      <FormDialog open={open} title="Add unit" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Unit number" value={form.unitNo} onChange={(e) => setForm({ ...form, unitNo: e.target.value })} required />
        <TextField label="Wing / building (optional)" value={form.wing} onChange={(e) => setForm({ ...form, wing: e.target.value })} />
        <TextField label="Floor" type="number" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} />
        <TextField select label="Type" value={form.propertyType} onChange={(e) => setForm({ ...form, propertyType: e.target.value })}>
          {['FLAT', 'SHOP', 'OFFICE', 'HALL'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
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
