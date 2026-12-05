import { Box, Button, Checkbox, Chip, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import TwoWheelerRoundedIcon from '@mui/icons-material/TwoWheelerRounded';
import CommuteRoundedIcon from '@mui/icons-material/CommuteRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../api';
import { FormDialog, useToast } from './common';

export const VEHICLE_TYPES: Record<string, string> = { CAR: 'Car / 4-wheeler', TWO_WHEELER: 'Two-wheeler', OTHER: 'Other' };
export const vehicleIcon = (t: string) => (t === 'CAR' ? <DirectionsCarRoundedIcon /> : t === 'TWO_WHEELER' ? <TwoWheelerRoundedIcon /> : <CommuteRoundedIcon />);
const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const blank = { id: 0, vehicleType: 'CAR', regNo: '', makeModel: '', parkingSlot: '', billable: true, active: true };

/** Lists and edits one unit's vehicles. `readOnly` for the member portal (which reads from /member). */
export default function VehiclesPanel({ propertyId, canWrite, source }: { propertyId: number | string; canWrite: boolean; source: 'admin' | 'member' }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<typeof blank | null>(null);
  const key = ['vehicles', source, String(propertyId)];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Row[]>(`/${source}/properties/${propertyId}/vehicles`).then((r) => r.data) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['all-vehicles'] }); qc.invalidateQueries({ queryKey: ['properties'] }); };

  const save = useMutation({
    mutationFn: () => {
      const body = { vehicleType: f!.vehicleType, regNo: f!.regNo, makeModel: f!.makeModel, parkingSlot: f!.parkingSlot, billable: f!.billable, active: f!.active };
      return f!.id ? api.put(`/admin/properties/${propertyId}/vehicles/${f!.id}`, body) : api.post(`/${source}/properties/${propertyId}/vehicles`, body);
    },
    onSuccess: () => { toast.ok('Vehicle saved'); setF(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/${source}/properties/${propertyId}/vehicles/${id}`),
    onSuccess: () => { toast.ok('Vehicle removed'); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const rows = list.data ?? [];
  return (
    <Box>
      {canWrite && <Button variant="outlined" sx={{ mb: 2 }} onClick={() => setF({ ...blank })}>Add vehicle</Button>}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Parking is billed per active, billable vehicle: the 1st car, 2nd car, 3rd car each at their own rate (set under Billing setup → parking head).{source === 'member' && canWrite ? ' Vehicles you add here are added to the parking charges from the next bill.' : ''}
      </Typography>
      {rows.length === 0 && <Typography color="text.secondary">No vehicles registered.</Typography>}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        {rows.map((v) => (
          <Stack key={v.id} direction="row" spacing={1.5} alignItems="center"
            sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', opacity: v.is_active ? 1 : 0.5 }}>
            <Box sx={{ color: 'primary.main', display: 'flex' }}>{vehicleIcon(v.vehicle_type)}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700} sx={{ letterSpacing: 0.5 }}>{v.reg_no}</Typography>
              <Typography variant="caption" color="text.secondary">
                {VEHICLE_TYPES[v.vehicle_type]}{v.make_model ? ` · ${v.make_model}` : ''}{v.parking_slot ? ` · Slot ${v.parking_slot}` : ''}
              </Typography>
            </Box>
            {v.billing_seq ? <Chip size="small" color="primary" variant="outlined" label={`${ordinal(Number(v.billing_seq))} ${v.vehicle_type === 'CAR' ? 'car' : 'vehicle'}`} />
              : <Chip size="small" label={v.is_active ? 'Not billed' : 'Removed'} />}
            {canWrite && v.is_active && (
              <>
                {source === 'admin' && <Button size="small" onClick={() => setF({ id: v.id, vehicleType: v.vehicle_type, regNo: v.reg_no, makeModel: v.make_model ?? '', parkingSlot: v.parking_slot ?? '', billable: v.is_billable, active: v.is_active })}>Edit</Button>}
                <Button size="small" color="error" onClick={() => { if (window.confirm(`Remove ${v.reg_no}? It will stop being billed from the next bill.`)) remove.mutate(v.id); }}>Remove</Button>
              </>
            )}
          </Stack>
        ))}
      </Box>
      {f && (
        <FormDialog open title={f.id ? 'Edit vehicle' : 'Add vehicle'} onClose={() => setF(null)} onSubmit={() => save.mutate()} busy={save.isPending}>
          <TextField select label="Type" value={f.vehicleType} onChange={(e) => setF({ ...f, vehicleType: e.target.value })}>
            {Object.entries(VEHICLE_TYPES).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <TextField label="Registration no (e.g. MH43AB1234)" value={f.regNo} onChange={(e) => setF({ ...f, regNo: e.target.value.toUpperCase() })} required />
          <TextField label="Make / model" value={f.makeModel} onChange={(e) => setF({ ...f, makeModel: e.target.value })} />
          <TextField label="Parking slot" value={f.parkingSlot} onChange={(e) => setF({ ...f, parkingSlot: e.target.value })} />
          {source === 'admin' && <FormControlLabel control={<Checkbox checked={f.billable} onChange={(e) => setF({ ...f, billable: e.target.checked })} />} label="Charge parking for this vehicle" />}
        </FormDialog>
      )}
    </Box>
  );
}
