import { Box, Button, Chip, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row } from '../../api';
import { useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import ReceiptDialog from './ReceiptDialog';
import VehiclesPanel from '../../components/VehiclesPanel';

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
  const endLink = useMutation({
    mutationFn: (linkId: number) => api.post(`/admin/properties/${id}/members/${linkId}/end`),
    onSuccess: () => { toast.ok('Ended'); qc.invalidateQueries({ queryKey: ['property-members', id] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <>
      <PageHeader
        title={p ? `Unit ${unit}` : 'Unit'}
        subtitle={p ? `${p.unit_type_name ?? p.property_type} · ${Number(p.area_sqft)} sq ft${p.occupancy ? ` · ${String(p.occupancy).replace('_', ' ').toLowerCase()}` : ''}` : undefined}
        actions={
          <>
            <Button onClick={() => nav('/admin/properties')}>Back</Button>
            {canWrite && <Button variant="contained" onClick={() => setReceipt(true)}>Record receipt</Button>}
          </>
        }
      />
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
          {canWrite && <Button sx={{ mb: 2 }} variant="outlined" onClick={() => setAddMember(true)}>Add owner / tenant</Button>}
          <DataTable rows={members.data} dense empty="No members linked to this unit."
            columns={[
              { key: 'full_name', label: 'Name' },
              { key: 'relation', label: 'Relation' },
              { key: 'phone', label: 'Phone' },
              { key: 'email', label: 'Email' },
              { key: 'from_date', label: 'Since', render: (r) => dateStr(r.from_date) },
              { key: 'to_date', label: 'Until', render: (r) => (r.to_date ? dateStr(r.to_date) : <Typography variant="body2" color="success.main">Current</Typography>) },
              { key: 'x', label: '', render: (r) => (canWrite && !r.to_date ? <Button size="small" onClick={() => endLink.mutate(r.link_id)}>End</Button> : null) },
            ]} />
        </>
      )}

      {tab === 3 && <VehiclesPanel propertyId={id!} canWrite={canWrite} source="admin" />}

      <ReceiptDialog open={receipt} onClose={() => setReceipt(false)} fixedPropertyId={Number(id)} />
      <FormDialog open={addMember} title="Add owner / tenant" onClose={() => setAddMember(false)} onSubmit={() => addM.mutate()} busy={addM.isPending}>
        <TextField label="Full name" value={m.fullName} onChange={(e) => setM({ ...m, fullName: e.target.value })} required />
        <TextField label="Phone" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
        <TextField label="Email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} />
        <TextField select label="Relation" value={m.relation} onChange={(e) => setM({ ...m, relation: e.target.value })}>
          {['OWNER', 'CO_OWNER', 'TENANT', 'FAMILY'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
      </FormDialog>
    </>
  );
}
