import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { COMMITTEE_ROLES, hasRole, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import ReceiptDialog from './ReceiptDialog';
import VehiclesPanel from '../../components/VehiclesPanel';

const REL: Record<string, string> = { OWNER: 'Owner', CO_OWNER: 'Co-owner', FAMILY: 'Family member', TENANT: 'Tenant' };

export default function PropertyDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const [tab, setTab] = useState(0);
  const [receipt, setReceipt] = useState(false);
  const [addMember, setAddMember] = useState(false);
  const [m, setM] = useState({ fullName: '', phone: '', email: '', relation: 'OWNER' });
  const canTransfer = hasRole(session, COMMITTEE_ROLES);
  const [edit, setEdit] = useState<Row | null>(null);
  const [xfer, setXfer] = useState<{ effectiveDate: string; owners: Row[]; billToName: string; keepFamily: boolean } | null>(null);
  const [moveOut, setMoveOut] = useState<Row | null>(null);
  const types = useQuery({ queryKey: ['unit-types', '/admin'], queryFn: () => api.get<Row[]>('/admin/unit-types').then((r) => r.data), enabled: !!edit });

  const property = useQuery({ queryKey: ['property', id], queryFn: () => api.get<Row>(`/admin/properties/${id}`).then((r) => r.data) });
  const list = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data) });
  const ledger = useQuery({ queryKey: ['ledger', id], queryFn: () => api.get<Row[]>(`/admin/properties/${id}/ledger`).then((r) => r.data) });
  const bills = useQuery({ queryKey: ['bills', 'property', id], queryFn: () => api.get<Row[]>('/admin/billing/bills', { params: { propertyId: id } }).then((r) => r.data) });
  const members = useQuery({ queryKey: ['property-members', id], queryFn: () => api.get<Row[]>(`/admin/properties/${id}/members`).then((r) => r.data) });

  const balance = Number(list.data?.find((p) => String(p.id) === id)?.balance ?? 0);
  const p = property.data;
  const unit = p ? `${p.wing ? p.wing + '-' : ''}${p.unit_no}` : '';

  const addM = useMutation({
    mutationFn: () => api.post('/admin/members', { ...m, propertyId: Number(id), primary: true }),
    onSuccess: () => { toast.ok('Member added'); setAddMember(false); setM({ fullName: '', phone: '', email: '', relation: 'OWNER' }); qc.invalidateQueries({ queryKey: ['property-members', id] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const refreshUnit = () => ['property', 'property-members', 'properties', 'members', 'users'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const endLink = useMutation({
    mutationFn: () => api.post(`/admin/properties/${id}/members/${moveOut!.link_id}/end`, null, { params: { date: moveOut!.date } }),
    onSuccess: () => { toast.ok('Moved out — their portal access for this unit has ended'); setMoveOut(null); refreshUnit(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const saveUnit = useMutation({
    mutationFn: () => api.put(`/admin/properties/${id}`, { unitNo: edit!.unit_no, wing: edit!.wing, floor: edit!.floor === '' || edit!.floor == null ? null : Number(edit!.floor),
      propertyType: edit!.property_type, areaSqft: Number(edit!.area_sqft), occupancy: edit!.occupancy, status: edit!.status, billToName: edit!.bill_to_name }),
    onSuccess: () => { toast.ok('Unit saved'); setEdit(null); refreshUnit(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const transfer = useMutation({
    mutationFn: () => api.post<Row>(`/admin/properties/${id}/transfer`, { ...xfer, owners: xfer!.owners.filter((o) => o.fullName.trim()) }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`Ownership changed — ${d.ended} old link(s) ended, ${d.newOwners} new owner(s) added`); setXfer(null); refreshUnit(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const newOwner = () => ({ fullName: '', phone: '', email: '', relation: 'OWNER' });
  const setOwner = (i: number, k: string, v: string) => setXfer({ ...xfer!, owners: xfer!.owners.map((o, j) => (j === i ? { ...o, [k]: v } : o)) });

  return (
    <>
      <PageHeader
        title={p ? `Unit ${unit}` : 'Unit'}
        subtitle={p ? `${p.unit_type_name ?? p.property_type} · ${Number(p.area_sqft)} sq ft${p.occupancy ? ` · ${String(p.occupancy).replace('_', ' ').toLowerCase()}` : ''}` : undefined}
        actions={
          <>
            <Button onClick={() => nav('/admin/properties')}>Back</Button>
            {canTransfer && p && <Button onClick={() => setEdit({ ...p, floor: p.floor ?? '', wing: p.wing ?? '', occupancy: p.occupancy ?? '', bill_to_name: p.bill_to_name ?? '' })}>Edit unit</Button>}
            {canTransfer && <Button variant="outlined" onClick={() => setXfer({ effectiveDate: today(), owners: [newOwner()], billToName: '', keepFamily: false })}>Change ownership</Button>}
            {canWrite && <Button variant="contained" onClick={() => setReceipt(true)}>Record receipt</Button>}
          </>
        }
      />
      {p?.bill_to_name && <Alert severity="info" sx={{ mb: 2 }}>Bills for this unit are raised in the name of <b>{p.bill_to_name}</b> (owner is not a society member yet).</Alert>}
      <Box sx={{ mb: 2 }}>
        {balance > 0 ? <Chip color="error" label={`Outstanding ${money(balance)}`} />
          : balance < 0 ? <Chip color="success" label={`Advance ${money(-balance)}`} /> : <Chip label="No dues" />}
      </Box>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
        <Tab label="Ledger" /><Tab label="Bills" /><Tab label="Members" /><Tab label="Vehicles" />
      </Tabs>

      {tab === 0 && (
        <DataTable rows={ledger.data} dense empty="No transactions yet."
          columns={[
            { key: 'entry_date', label: 'Date', render: (r) => dateStr(r.entry_date) },
            { key: 'voucher_type', label: 'Type' },
            { key: 'reference', label: 'Reference' },
            { key: 'debit', label: 'Billed (Dr)', align: 'right', render: (r) => (Number(r.debit) ? money(r.debit) : '') },
            { key: 'credit', label: 'Paid (Cr)', align: 'right', render: (r) => (Number(r.credit) ? money(r.credit) : '') },
            { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
          ]} />
      )}
      {tab === 1 && (
        <DataTable rows={bills.data} dense empty="No bills yet." onRowClick={(r) => nav(`/admin/bills/${r.id}`)}
          columns={[
            { key: 'bill_no', label: 'Bill no' },
            { key: 'bill_date', label: 'Date', render: (r) => dateStr(r.bill_date) },
            { key: 'due_date', label: 'Due', render: (r) => dateStr(r.due_date) },
            { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) },
            { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
            { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'PAID' ? 'success' : r.status === 'PARTIAL' ? 'warning' : 'default'} /> },
          ]} />
      )}
      {tab === 2 && (
        <>
          {canWrite && <Button sx={{ mb: 2 }} variant="outlined" onClick={() => setAddMember(true)}>Add owner / co-owner / family</Button>}
          <DataTable rows={members.data} dense empty="No members linked to this unit."
            columns={[
              { key: 'full_name', label: 'Name' },
              { key: 'relation', label: 'Relation', render: (r) => REL[r.relation] ?? r.relation },
              { key: 'phone', label: 'Phone' },
              { key: 'email', label: 'Email' },
              { key: 'from_date', label: 'Since', render: (r) => dateStr(r.from_date) },
              { key: 'to_date', label: 'Until', render: (r) => (r.to_date ? dateStr(r.to_date) : <Typography variant="body2" color="success.main">Current</Typography>) },
              { key: 'x', label: '', render: (r) => (canWrite && !r.to_date ? <Button size="small" color="warning" onClick={() => setMoveOut({ ...r, date: today() })}>Move out</Button> : null) },
            ]} />
        </>
      )}

      {tab === 3 && <VehiclesPanel propertyId={id!} canWrite={canWrite} source="admin" />}

      <ReceiptDialog open={receipt} onClose={() => setReceipt(false)} fixedPropertyId={Number(id)} />
      <FormDialog open={addMember} title="Add owner / tenant" onClose={() => setAddMember(false)} onSubmit={() => addM.mutate()} busy={addM.isPending}>
        <TextField label="Full name" value={m.fullName} onChange={(e) => setM({ ...m, fullName: e.target.value })} required />
        <TextField label="Mobile number" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} required helperText="Used to sign in to the resident portal" />
        <TextField label="Email" type="email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} required />
        <TextField select label="Relation" value={m.relation} onChange={(e) => setM({ ...m, relation: e.target.value })}>
          {['OWNER', 'CO_OWNER', 'FAMILY'].map((r) => <MenuItem key={r} value={r}>{REL[r]}</MenuItem>)}
        </TextField>
      </FormDialog>

      {edit && (
        <FormDialog open title={`Edit unit ${unit}`} onClose={() => setEdit(null)} onSubmit={() => saveUnit.mutate()} busy={saveUnit.isPending}>
          <Stack direction="row" spacing={1.5}>
            <TextField label="Wing" value={edit.wing} onChange={(e) => setEdit({ ...edit, wing: e.target.value })} sx={{ flex: 1 }} />
            <TextField label="Unit no" value={edit.unit_no} onChange={(e) => setEdit({ ...edit, unit_no: e.target.value })} required sx={{ flex: 1 }} />
            <TextField label="Floor" type="number" value={edit.floor} onChange={(e) => setEdit({ ...edit, floor: e.target.value })} sx={{ width: 100 }} />
          </Stack>
          <TextField select label="Unit type" value={edit.property_type} onChange={(e) => setEdit({ ...edit, property_type: e.target.value })}>
            {(types.data ?? [{ code: edit.property_type, name: edit.unit_type_name ?? edit.property_type }]).map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>)}
          </TextField>
          <TextField label="Area (sq ft)" type="number" value={edit.area_sqft} onChange={(e) => setEdit({ ...edit, area_sqft: e.target.value })} required />
          <TextField select label="Occupancy" value={edit.occupancy} onChange={(e) => setEdit({ ...edit, occupancy: e.target.value })}>
            <MenuItem value="">—</MenuItem>
            {['OWNER_OCCUPIED', 'TENANTED', 'VACANT'].map((o) => <MenuItem key={o} value={o}>{o.replace('_', ' ').toLowerCase()}</MenuItem>)}
          </TextField>
          <TextField label="Bill in the name of (builder / non-member owner)" value={edit.bill_to_name} onChange={(e) => setEdit({ ...edit, bill_to_name: e.target.value })}
            helperText="Leave blank to bill the owners linked to this unit. Use for unsold flats (builder) or an owner who is not a member." />
        </FormDialog>
      )}

      {xfer && (
        <FormDialog open maxWidth="md" title={`Change ownership — ${unit}`} onClose={() => setXfer(null)} onSubmit={() => transfer.mutate()} busy={transfer.isPending} submitLabel="Transfer ownership">
          <Alert severity="warning">
            All current owners, co-owners{xfer.keepFamily ? '' : ' and family members'} are moved out on the effective date and lose portal access to this unit.
            Old bills keep the previous owner's name. Dues and advance stay with the unit.
          </Alert>
          <TextField type="date" label="Effective date (sale / transfer date)" value={xfer.effectiveDate} onChange={(e) => setXfer({ ...xfer, effectiveDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <Typography variant="subtitle2">New owner(s)</Typography>
          {xfer.owners.map((o, i) => (
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems="center">
              <TextField size="small" label="Full name" value={o.fullName} onChange={(e) => setOwner(i, 'fullName', e.target.value)} sx={{ flex: 2 }} />
              <TextField size="small" label="Mobile" value={o.phone} onChange={(e) => setOwner(i, 'phone', e.target.value)} sx={{ flex: 1 }} />
              <TextField size="small" label="Email" value={o.email} onChange={(e) => setOwner(i, 'email', e.target.value)} sx={{ flex: 1.5 }} />
              <TextField size="small" select value={o.relation} onChange={(e) => setOwner(i, 'relation', e.target.value)} sx={{ width: 130 }}>
                <MenuItem value="OWNER">Owner</MenuItem><MenuItem value="CO_OWNER">Co-owner</MenuItem>
              </TextField>
              <IconButton size="small" onClick={() => setXfer({ ...xfer, owners: xfer.owners.filter((_, j) => j !== i) })}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
          <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setXfer({ ...xfer, owners: [...xfer.owners, { ...newOwner(), relation: 'CO_OWNER' }] })}>+ Add co-owner</Button>
          <TextField label="Or / also bill in the name of (builder, non-member owner)" value={xfer.billToName} onChange={(e) => setXfer({ ...xfer, billToName: e.target.value })}
            helperText="Use when the new owner has not joined yet — e.g. the builder. Leave blank to bill the new owners." />
          <FormControlLabel control={<Checkbox checked={xfer.keepFamily} onChange={(e) => setXfer({ ...xfer, keepFamily: e.target.checked })} />} label="Keep existing family members linked" />
        </FormDialog>
      )}

      {moveOut && (
        <FormDialog open title={`Move out ${moveOut.full_name}`} onClose={() => setMoveOut(null)} onSubmit={() => endLink.mutate()} busy={endLink.isPending} submitLabel="Move out">
          <Typography variant="body2" color="text.secondary">
            Ends their link to {unit} ({REL[moveOut.relation] ?? moveOut.relation}). If they have no other unit, their portal login is disabled.
            For a sale, use <b>Change ownership</b> instead so the new owner is added at the same time.
          </Typography>
          <TextField type="date" label="Moved out on" value={moveOut.date} onChange={(e) => setMoveOut({ ...moveOut, date: e.target.value })} InputLabelProps={{ shrink: true }} />
        </FormDialog>
      )}
    </>
  );
}
