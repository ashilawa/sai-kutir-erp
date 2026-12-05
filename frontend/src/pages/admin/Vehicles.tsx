import { Box, Chip, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import TwoWheelerRoundedIcon from '@mui/icons-material/TwoWheelerRounded';
import LocalParkingRoundedIcon from '@mui/icons-material/LocalParkingRounded';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, Row } from '../../api';
import { PageHeader, StatCard } from '../../components/common';
import DataTable from '../../components/DataTable';
import { VEHICLE_TYPES, vehicleIcon } from '../../components/VehiclesPanel';

export default function Vehicles() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const { data } = useQuery({ queryKey: ['all-vehicles'], queryFn: () => api.get<Row[]>('/admin/vehicles').then((r) => r.data) });
  const active = (data ?? []).filter((v) => v.is_active);
  const rows = useMemo(() => active.filter((v) => (!type || v.vehicle_type === type)
    && `${v.reg_no} ${v.unit} ${v.make_model ?? ''} ${v.parking_slot ?? ''}`.toLowerCase().includes(q.toLowerCase())), [active, q, type]);
  const count = (t: string) => active.filter((v) => v.vehicle_type === t).length;

  return (
    <>
      <PageHeader title="Vehicles & parking" subtitle="Every registered vehicle. Add or remove vehicles from each unit's Vehicles tab." />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 3 }}>
        <StatCard label="Cars" value={String(count('CAR'))} icon={<DirectionsCarRoundedIcon />} />
        <StatCard label="Two-wheelers" value={String(count('TWO_WHEELER'))} icon={<TwoWheelerRoundedIcon />} color="#00897b" />
        <StatCard label="Billed for parking" value={String(active.filter((v) => v.is_billable).length)} icon={<LocalParkingRoundedIcon />} color="#5e35b1" />
        <StatCard label="Units with vehicles" value={String(new Set(active.map((v) => v.property_id)).size)} icon={<LocalParkingRoundedIcon />} color="#ed6c02" />
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
        <TextField size="small" placeholder="Search number, unit, slot" value={q} onChange={(e) => setQ(e.target.value)} sx={{ width: { xs: '100%', sm: 320 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
        <TextField size="small" select label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All</MenuItem>
          {Object.entries(VEHICLE_TYPES).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </Stack>
      <DataTable rows={data ? rows : undefined} onRowClick={(v) => nav(`/admin/properties/${v.property_id}`)} empty="No vehicles registered yet."
        columns={[
          { key: 'reg_no', label: 'Vehicle', render: (v) => <Stack direction="row" spacing={1} alignItems="center"><Box sx={{ color: 'primary.main', display: 'flex' }}>{vehicleIcon(v.vehicle_type)}</Box><Typography fontWeight={700} variant="body2">{v.reg_no}</Typography></Stack> },
          { key: 'unit', label: 'Unit' },
          { key: 'make_model', label: 'Make / model' },
          { key: 'parking_slot', label: 'Slot' },
          { key: 'is_billable', label: 'Parking charge', render: (v) => <Chip size="small" variant="outlined" color={v.is_billable ? 'primary' : 'default'} label={v.is_billable ? 'Billed' : 'Free'} /> },
        ]} />
    </>
  );
}
