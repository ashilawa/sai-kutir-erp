import { Autocomplete, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import HandymanRoundedIcon from '@mui/icons-material/HandymanRounded';
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import CurrencyRupeeRoundedIcon from '@mui/icons-material/CurrencyRupeeRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row } from '../../api';
import { hasRole, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, pretty, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { FilterChips, MiniStat, StatGrid, SearchField } from '../../components/ui';
import { dueLabel } from '../../components/DueAlerts';

export const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const addYears = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
const iso = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const TERMS = ['ANNUAL', 'HALF_YEARLY', 'QUARTERLY', 'MONTHLY', 'ONE_TIME'];

type Form = { title: string; category: string; vendorId: number | null; vendorName: string; contractNo: string; startDate: string; endDate: string;
  amount: string; paymentTerms: string; contact: string; notes: string };
const blank = (): Form => {
  const s = new Date().toISOString().slice(0, 10);
  return { title: '', category: 'OTHER', vendorId: null, vendorName: '', contractNo: '', startDate: s, endDate: addDays(addYears(s, 1), -1), amount: '', paymentTerms: 'ANNUAL', contact: '', notes: '' };
};
const fromRow = (r: Row): Form => ({ title: r.title, category: r.category, vendorId: r.vendor_id ?? null, vendorName: r.vendor_name ?? '', contractNo: r.contract_no ?? '',
  startDate: iso(r.start_date), endDate: iso(r.end_date), amount: String(r.amount ?? ''), paymentTerms: r.payment_terms, contact: r.contact ?? '', notes: r.notes ?? '' });

export function statusChip(r: Row) {
  if (r.status !== 'ACTIVE') return <Chip size="small" variant="outlined" label={pretty(r.status)} color={r.status === 'RENEWED' ? 'success' : 'default'} />;
  const d = dueLabel(Number(r.days_left));
  return Number(r.days_left) <= r.__alert ? <Chip size="small" color={d.color} label={d.text} /> : <Chip size="small" color="success" variant="outlined" label="Active" />;
}

export default function Amc() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = hasRole(session, WRITE_ROLES);
  const [params, setParams] = useSearchParams();
  const focus = Number(params.get('focus')) || undefined;
  const [filter, setFilter] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [dlg, setDlg] = useState<{ mode: 'add' | 'edit' | 'renew'; id?: number; prev?: Row; f: Form } | null>(null);
  const [cancel, setCancel] = useState<{ row: Row; note: string } | null>(null);

  const q = useQuery({ queryKey: ['amc'], queryFn: () => api.get<Row>('/admin/amc').then((r) => r.data) });
  const vendors = useQuery({ queryKey: ['vendors'], enabled: !!dlg, queryFn: () => api.get<Row[]>('/admin/vendors').then((r) => r.data) });
  const alertDays = Number(q.data?.alertDays ?? 60);
  const all: Row[] = (q.data?.contracts ?? []).map((r: Row) => ({ ...r, __alert: alertDays }));
  useEffect(() => { if (focus) setFilter('ALL'); }, [focus]);

  const refresh = () => { qc.invalidateQueries({ queryKey: ['amc'] }); qc.invalidateQueries({ queryKey: ['due-alerts'] }); };
  const save = useMutation({
    mutationFn: () => {
      const f = dlg!.f;
      const body = { ...f, amount: f.amount === '' ? 0 : Number(f.amount), vendorName: f.vendorId ? null : f.vendorName };
      if (dlg!.mode === 'add') return api.post('/admin/amc', body);
      if (dlg!.mode === 'edit') return api.put(`/admin/amc/${dlg!.id}`, body);
      return api.post(`/admin/amc/${dlg!.id}/renew`, body);
    },
    onSuccess: () => { toast.ok(dlg!.mode === 'renew' ? 'Contract renewed' : 'Contract saved'); setDlg(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const doCancel = useMutation({
    mutationFn: () => api.post(`/admin/amc/${cancel!.row.id}/cancel`, { note: cancel!.note }),
    onSuccess: () => { toast.ok('Contract closed'); setCancel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const active = all.filter((r) => r.status === 'ACTIVE');
  const dueSoon = active.filter((r) => Number(r.days_left) <= alertDays && Number(r.days_left) >= 0);
  const overdue = active.filter((r) => Number(r.days_left) < 0);
  const filters: Record<string, (r: Row) => boolean> = {
    ACTIVE: (r) => r.status === 'ACTIVE', DUE: (r) => r.status === 'ACTIVE' && Number(r.days_left) <= alertDays,
    RENEWED: (r) => r.status === 'RENEWED', CANCELLED: (r) => r.status === 'CANCELLED', ALL: () => true,
  };
  const rows = all.filter((r) => filters[filter](r)
    && (!search || `${r.title} ${r.vendor ?? ''} ${r.contract_no ?? ''} ${pretty(r.category)}`.toLowerCase().includes(search.toLowerCase())));

  const startRenew = (r: Row) => {
    const s = addDays(iso(r.end_date), 1);
    const len = Math.max(1, Math.round((Date.parse(iso(r.end_date)) - Date.parse(iso(r.start_date))) / 86400000 / 365));
    setDlg({ mode: 'renew', id: r.id, prev: r, f: { ...fromRow(r), startDate: s, endDate: addDays(addYears(s, len), -1), contractNo: '' } });
  };
  const set = (patch: Partial<Form>) => setDlg((d) => (d ? { ...d, f: { ...d.f, ...patch } } : d));

  return (
    <>
      <PageHeader title="AMC contracts" subtitle={`Annual maintenance contracts — reminders start ${alertDays} days before the end date and continue until renewed or cancelled`}
        actions={canWrite && <Button variant="contained" startIcon={<HandymanRoundedIcon />} onClick={() => setDlg({ mode: 'add', f: blank() })}>Add contract</Button>} />
      <StatGrid>
        <MiniStat label="Active contracts" value={active.length} sub="Currently running" color="#1565c0" icon={<HandymanRoundedIcon />} onClick={() => setFilter('ACTIVE')} active={filter === 'ACTIVE'} />
        <MiniStat label={`Due in ${alertDays} days`} value={dueSoon.length} sub="Renewal coming up" color="#ef6c00" icon={<ScheduleRoundedIcon />} onClick={() => setFilter('DUE')} active={filter === 'DUE'} />
        <MiniStat label="Overdue" value={overdue.length} sub="Ended, not renewed" color="#c62828" icon={<EventBusyRoundedIcon />} onClick={() => setFilter('DUE')} />
        <MiniStat label="Contract value" value={money(active.reduce((a, r) => a + Number(r.amount ?? 0), 0))} sub="Active contracts" color="#2e7d32" icon={<CurrencyRupeeRoundedIcon />} />
      </StatGrid>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
        <FilterChips value={filter} onChange={setFilter} options={[
          { value: 'ACTIVE', label: 'Active', count: active.length }, { value: 'DUE', label: 'Due / overdue', count: dueSoon.length + overdue.length },
          { value: 'RENEWED', label: 'Renewed', count: all.filter(filters.RENEWED).length }, { value: 'CANCELLED', label: 'Cancelled', count: all.filter(filters.CANCELLED).length },
          { value: 'ALL', label: 'All', count: all.length }]} />
        <SearchField value={search} onChange={setSearch} placeholder="Service, vendor or contract no." />
      </Stack>
      <DataTable rows={q.isLoading ? undefined : rows} selectedId={focus} pageSize={25}
        onRowClick={canWrite ? (r) => (r.status === 'ACTIVE' ? setDlg({ mode: 'edit', id: r.id, f: fromRow(r) }) : undefined) : undefined}
        empty={filter === 'ACTIVE' ? 'No active contracts. Add your lift, fire-safety, pump, CCTV and other AMCs to get renewal reminders.' : 'Nothing here.'}
        columns={[
          { key: 'title', label: 'Service', render: (r) => <><b>{r.title}</b><Typography variant="caption" color="text.secondary" display="block">{pretty(r.category)}{r.contract_no ? ` · #${r.contract_no}` : ''}</Typography></> },
          { key: 'vendor', label: 'Vendor', render: (r) => <>{r.vendor ?? '—'}{r.contact && <Typography variant="caption" color="text.secondary" display="block">{r.contact}</Typography>}</> },
          { key: 'period', label: 'Period', render: (r) => `${dateStr(r.start_date)} – ${dateStr(r.end_date)}` },
          { key: 'amount', label: 'Amount', align: 'right', render: (r) => <>{money(r.amount)}<Typography variant="caption" color="text.secondary" display="block">{pretty(r.payment_terms)}</Typography></> },
          { key: 'status', label: 'Status', render: (r) => <>{statusChip(r)}{r.close_note && r.status !== 'ACTIVE' && <Typography variant="caption" color="text.secondary" display="block" sx={{ maxWidth: 220, whiteSpace: 'normal' }}>{r.close_note}</Typography>}</> },
          ...(canWrite ? [{ key: 'actions', label: '', align: 'right' as const, render: (r: Row) => r.status === 'ACTIVE' ? (
            <Stack direction="row" spacing={0.5} justifyContent="flex-end" onClick={(e) => e.stopPropagation()}>
              <Button size="small" variant="outlined" onClick={() => startRenew(r)}>Renew</Button>
              <Button size="small" color="inherit" onClick={() => setCancel({ row: r, note: '' })}>Cancel</Button>
            </Stack>) : null }] : []),
        ]} />
      {focus && <Button size="small" sx={{ mt: 1 }} onClick={() => { params.delete('focus'); setParams(params); }}>Clear highlight</Button>}

      {dlg && (
        <FormDialog open maxWidth="md" busy={save.isPending} onClose={() => setDlg(null)} onSubmit={() => save.mutate()}
          title={dlg.mode === 'add' ? 'Add AMC contract' : dlg.mode === 'edit' ? 'Edit AMC contract' : `Renew — ${dlg.prev?.title}`}
          submitLabel={dlg.mode === 'renew' ? 'Renew contract' : 'Save'}>
          {dlg.mode === 'renew' && <Typography variant="body2" color="text.secondary">The current contract (ending {dateStr(dlg.prev?.end_date)}) is marked as renewed and this new period starts tracking. Change the vendor or amount if they changed.</Typography>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Service / contract for" value={dlg.f.title} onChange={(e) => set({ title: e.target.value })} required fullWidth placeholder="e.g. Lift maintenance" />
            <TextField select label="Category" value={dlg.f.category} onChange={(e) => set({ category: e.target.value })} sx={{ minWidth: 200 }}>
              {(q.data?.categories ?? []).map((c: string) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Autocomplete freeSolo fullWidth options={(vendors.data ?? []).filter((v) => v.is_active !== false)} getOptionLabel={(v) => (typeof v === 'string' ? v : v.name)}
              value={dlg.f.vendorId ? (vendors.data ?? []).find((v) => v.id === dlg.f.vendorId) ?? dlg.f.vendorName : dlg.f.vendorName}
              onChange={(_, v) => set(typeof v === 'string' || !v ? { vendorId: null, vendorName: v ?? '' } : { vendorId: v.id, vendorName: v.name })}
              onInputChange={(_, v, reason) => { if (reason === 'input') set({ vendorId: null, vendorName: v }); }}
              renderInput={(p) => <TextField {...p} label="Vendor" helperText="Pick from Expenses → vendors, or type a name" />} />
            <TextField label="Contract / PO no." value={dlg.f.contractNo} onChange={(e) => set({ contractNo: e.target.value })} sx={{ minWidth: 200 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="date" label="Start date" value={dlg.f.startDate} onChange={(e) => set({ startDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
            <TextField type="date" label="End / renewal date" value={dlg.f.endDate} onChange={(e) => set({ endDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="number" label="Contract amount (₹)" value={dlg.f.amount} onChange={(e) => set({ amount: e.target.value })} fullWidth />
            <TextField select label="Payment terms" value={dlg.f.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} fullWidth>
              {TERMS.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField label="Service contact (name / phone)" value={dlg.f.contact} onChange={(e) => set({ contact: e.target.value })} />
          <TextField label="Notes (scope, visits per year …)" value={dlg.f.notes} onChange={(e) => set({ notes: e.target.value })} multiline minRows={2} />
        </FormDialog>
      )}
      {cancel && (
        <FormDialog open title={`Cancel / close — ${cancel.row.title}`} onClose={() => setCancel(null)} onSubmit={() => doCancel.mutate()} busy={doCancel.isPending} submitLabel="Close contract">
          <Typography variant="body2" color="text.secondary">Use this when the contract will not be renewed (vendor changed, service discontinued, entered by mistake). Reminders stop.</Typography>
          <TextField label="Reason" value={cancel.note} onChange={(e) => setCancel({ ...cancel, note: e.target.value })} required autoFocus />
        </FormDialog>
      )}
    </>
  );
}
