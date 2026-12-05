import { Box, Button, Chip, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../api';
import { FormDialog, useToast } from './common';

export const CATEGORY_LABEL: Record<string, string> = { RESIDENTIAL: 'Residential', COMMERCIAL: 'Commercial', OTHER: 'Other / amenity' };
export const CATEGORY_COLOR: Record<string, 'primary' | 'secondary' | 'default'> = { RESIDENTIAL: 'primary', COMMERCIAL: 'secondary', OTHER: 'default' };

/** Ready-made unit-type sets offered when a society is created. */
export const UNIT_PRESETS: Record<string, { name: string; category: string }[]> = {
  Residential: [{ name: 'Flat', category: 'RESIDENTIAL' }, { name: 'Penthouse', category: 'RESIDENTIAL' }, { name: 'Clubhouse', category: 'OTHER' }],
  'Mixed (residential + commercial)': [{ name: 'Flat', category: 'RESIDENTIAL' }, { name: 'Shop', category: 'COMMERCIAL' }, { name: 'Office', category: 'COMMERCIAL' }, { name: 'Hall', category: 'OTHER' }],
  Commercial: [{ name: 'Shop', category: 'COMMERCIAL' }, { name: 'Office', category: 'COMMERCIAL' }, { name: 'Showroom', category: 'COMMERCIAL' }, { name: 'Godown', category: 'COMMERCIAL' }],
  'Row houses / bungalows': [{ name: 'Row house', category: 'RESIDENTIAL' }, { name: 'Bungalow', category: 'RESIDENTIAL' }, { name: 'Plot', category: 'OTHER' }],
};

/**
 * Edits unit types and wings for a society. `base` is the API prefix:
 * "/admin" for the society's own committee, "/platform/societies/{id}" for the platform console.
 */
export function UnitTypesEditor({ base, canEdit = true }: { base: string; canEdit?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('RESIDENTIAL');
  const [edit, setEdit] = useState<Row | null>(null);
  const key = ['unit-types', base];
  const types = useQuery({ queryKey: key, queryFn: () => (base === '/admin'
    ? api.get<Row[]>('/admin/unit-types').then((r) => r.data)
    : api.get<Row>(base).then((r) => r.data.unitTypes as Row[])) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['unit-types'] }); qc.invalidateQueries({ queryKey: ['platform-society'] }); };

  const add = useMutation({
    mutationFn: () => api.post(`${base}/unit-types`, { name, category }),
    onSuccess: () => { setName(''); refresh(); toast.ok('Unit type added'); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const toggle = useMutation({
    mutationFn: (t: Row) => api.put(`${base}/unit-types/${t.id}`, { name: t.name, category: t.category, active: !t.is_active }),
    onSuccess: refresh, onError: (e) => toast.fail(errMsg(e)),
  });
  const rename = useMutation({
    mutationFn: () => api.put(`${base}/unit-types/${edit!.id}`, { name: edit!.name, category: edit!.category, active: edit!.is_active }),
    onSuccess: () => { setEdit(null); refresh(); toast.ok('Unit type updated'); }, onError: (e) => toast.fail(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`${base}/unit-types/${id}`),
    onSuccess: () => { refresh(); toast.ok('Removed'); }, onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <Box>
      <Stack spacing={1}>
        {(types.data ?? []).map((t) => (
          <Stack key={t.id} direction="row" alignItems="center" spacing={1.5}
            sx={{ p: 1.25, pl: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', opacity: t.is_active ? 1 : 0.55 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={650}>{t.name}</Typography>
              <Typography variant="caption" color="text.secondary">Code {t.code} · {t.unit_count} unit{Number(t.unit_count) === 1 ? '' : 's'}</Typography>
            </Box>
            <Chip size="small" label={CATEGORY_LABEL[t.category] ?? t.category} color={CATEGORY_COLOR[t.category]} variant="outlined" />
            {canEdit && <Button size="small" onClick={() => setEdit({ ...t })}>Edit</Button>}
            {canEdit && <Button size="small" onClick={() => toggle.mutate(t)}>{t.is_active ? 'Deactivate' : 'Activate'}</Button>}
            {canEdit && Number(t.unit_count) === 0 && (
              <Tooltip title="Delete"><IconButton size="small" onClick={() => { if (window.confirm(`Delete unit type "${t.name}"?`)) del.mutate(t.id); }}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></Tooltip>
            )}
          </Stack>
        ))}
      </Stack>
      {canEdit && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
          <TextField label="New unit type (e.g. Duplex, Showroom)" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: 1 }} />
          <TextField select label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!name.trim() || add.isPending} onClick={() => add.mutate()}>Add</Button>
        </Stack>
      )}
      {edit && (
        <FormDialog open title={`Edit unit type — ${edit.code}`} onClose={() => setEdit(null)} onSubmit={() => rename.mutate()} busy={rename.isPending}>
          <TextField label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required
            helperText="The code stays the same, so existing units and rates are unaffected." />
          <TextField select label="Category" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
        </FormDialog>
      )}
    </Box>
  );
}

export function WingsEditor({ base, canEdit = true }: { base: string; canEdit?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const key = ['wings', base];
  const wings = useQuery({ queryKey: key, queryFn: () => (base === '/admin'
    ? api.get<Row[]>('/admin/wings').then((r) => r.data)
    : api.get<Row>(base).then((r) => r.data.wings as Row[])) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['wings'] }); qc.invalidateQueries({ queryKey: ['platform-society'] }); };
  const add = useMutation({
    mutationFn: () => api.post(`${base}/wings`, { name }),
    onSuccess: () => { setName(''); refresh(); }, onError: (e) => toast.fail(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`${base}/wings/${id}`),
    onSuccess: refresh, onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <Box>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {(wings.data ?? []).map((w) => (
          <Chip key={w.id} label={`${w.name} · ${w.unit_count}`} onDelete={canEdit && Number(w.unit_count) === 0 ? () => del.mutate(w.id) : undefined} sx={{ fontSize: 14, py: 2 }} />
        ))}
        {wings.data?.length === 0 && <Typography variant="body2" color="text.secondary">No wings yet — add buildings / wings such as "A", "Krishna", "Tower 2".</Typography>}
      </Stack>
      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <TextField label="Wing / building name" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: 1 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) add.mutate(); }} />
          <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!name.trim() || add.isPending} onClick={() => add.mutate()}>Add</Button>
        </Stack>
      )}
    </Box>
  );
}

/** Small colour picker used by the wizard and Settings. */
export function BrandPicker({ value, onChange, colors }: { value: string; onChange: (v: string) => void; colors: { name: string; value: string }[] }) {
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
      {colors.map((c) => (
        <Tooltip key={c.value} title={c.name}>
          <Box onClick={() => onChange(c.value)} sx={{
            width: 34, height: 34, borderRadius: '50%', bgcolor: c.value, cursor: 'pointer',
            outline: value === c.value ? `3px solid ${c.value}` : 'none', outlineOffset: 3, border: '2px solid #fff',
          }} />
        </Tooltip>
      ))}
      <TextField label="Custom" value={value} onChange={(e) => onChange(e.target.value)} sx={{ width: 120 }} />
    </Stack>
  );
}
