import { Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import SavingsRoundedIcon from '@mui/icons-material/SavingsRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import AccountBalanceRoundedIcon from '@mui/icons-material/AccountBalanceRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { hasRole, useAuth, WRITE_ROLES } from '../../auth';
import { FormDialog, PageHeader, pretty, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { FilterChips, MiniStat, SearchField, StatGrid } from '../../components/ui';
import { addYears, statusChip } from './Amc';

const TYPE_LABEL: Record<string, string> = { FD: 'Fixed deposit', RD: 'Recurring deposit', BOND: 'Bond', MUTUAL_FUND: 'Mutual fund', POST_OFFICE: 'Post office scheme', OTHER: 'Other' };
const PAYOUTS = ['CUMULATIVE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];
const iso = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const num = (s: string) => (s === '' ? null : Number(s));

type Form = { invType: string; institution: string; branch: string; referenceNo: string; principal: string; interestRate: string; interestPayout: string;
  startDate: string; maturityDate: string; maturityAmount: string; autoRenew: boolean; notes: string };
const blank = (): Form => ({ invType: 'FD', institution: '', branch: '', referenceNo: '', principal: '', interestRate: '', interestPayout: 'CUMULATIVE',
  startDate: today(), maturityDate: addYears(today(), 1), maturityAmount: '', autoRenew: false, notes: '' });
const fromRow = (r: Row): Form => ({ invType: r.inv_type, institution: r.institution, branch: r.branch ?? '', referenceNo: r.reference_no ?? '',
  principal: String(r.principal ?? ''), interestRate: r.interest_rate == null ? '' : String(Number(r.interest_rate)), interestPayout: r.interest_payout,
  startDate: iso(r.start_date), maturityDate: iso(r.maturity_date), maturityAmount: r.maturity_amount == null ? '' : String(r.maturity_amount), autoRenew: !!r.auto_renew, notes: r.notes ?? '' });

/** Simple estimate for a cumulative FD compounded quarterly (Indian bank convention); other payouts return principal. */
function estimate(f: Form) {
  const p = Number(f.principal), r = Number(f.interestRate);
  if (!p || !r || !f.maturityDate || !f.startDate) return null;
  const years = (Date.parse(f.maturityDate) - Date.parse(f.startDate)) / 86400000 / 365;
  if (years <= 0) return null;
  return f.interestPayout === 'CUMULATIVE' ? Math.round(p * Math.pow(1 + r / 400, 4 * years)) : p;
}

export default function Investments() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canWrite = hasRole(session, WRITE_ROLES);
  const [params, setParams] = useSearchParams();
  const focus = Number(params.get('focus')) || undefined;
  const [filter, setFilter] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [dlg, setDlg] = useState<{ mode: 'add' | 'edit' | 'renew'; id?: number; prev?: Row; f: Form } | null>(null);
  const [close, setClose] = useState<{ row: Row; kind: 'withdraw' | 'cancel'; closedOn: string; amount: string; note: string } | null>(null);

  const q = useQuery({ queryKey: ['investments'], queryFn: () => api.get<Row>('/admin/investments').then((r) => r.data) });
  const alertDays = Number(q.data?.alertDays ?? 60);
  const all: Row[] = (q.data?.investments ?? []).map((r: Row) => ({ ...r, __alert: alertDays }));
  const t = q.data?.totals ?? {};
  useEffect(() => { if (focus) setFilter('ALL'); }, [focus]);

  const refresh = () => { qc.invalidateQueries({ queryKey: ['investments'] }); qc.invalidateQueries({ queryKey: ['due-alerts'] }); };
  const save = useMutation({
    mutationFn: () => {
      const f = dlg!.f;
      const body = { ...f, principal: Number(f.principal), interestRate: num(f.interestRate), maturityAmount: num(f.maturityAmount), maturityDate: f.maturityDate || null };
      if (dlg!.mode === 'add') return api.post('/admin/investments', body);
      if (dlg!.mode === 'edit') return api.put(`/admin/investments/${dlg!.id}`, body);
      return api.post(`/admin/investments/${dlg!.id}/renew`, body);
    },
    onSuccess: () => { toast.ok(dlg!.mode === 'renew' ? 'Investment renewed' : 'Investment saved'); setDlg(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const doClose = useMutation({
    mutationFn: () => api.post(`/admin/investments/${close!.row.id}/${close!.kind}`, { closedOn: close!.closedOn || null, amount: num(close!.amount), note: close!.note }),
    onSuccess: () => { toast.ok(close!.kind === 'withdraw' ? 'Withdrawal recorded' : 'Investment cancelled'); setClose(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const active = all.filter((r) => r.status === 'ACTIVE');
  const due = active.filter((r) => r.maturity_date && Number(r.days_left) <= alertDays);
  const filters: Record<string, (r: Row) => boolean> = {
    ACTIVE: (r) => r.status === 'ACTIVE', DUE: (r) => r.status === 'ACTIVE' && !!r.maturity_date && Number(r.days_left) <= alertDays,
    CLOSED: (r) => r.status !== 'ACTIVE', ALL: () => true,
  };
  const rows = all.filter((r) => filters[filter](r)
    && (!search || `${r.institution} ${r.branch ?? ''} ${r.reference_no ?? ''} ${TYPE_LABEL[r.inv_type]}`.toLowerCase().includes(search.toLowerCase())));
  const set = (patch: Partial<Form>) => setDlg((d) => (d ? { ...d, f: { ...d.f, ...patch } } : d));
  const startRenew = (r: Row) => {
    const s = iso(r.maturity_date) || today();
    setDlg({ mode: 'renew', id: r.id, prev: r, f: { ...fromRow(r), principal: String(r.maturity_amount ?? r.principal), startDate: s, maturityDate: addYears(s, 1), maturityAmount: '', referenceNo: '' } });
  };
  const est = dlg ? estimate(dlg.f) : null;

  return (
    <>
      <PageHeader title="Investments & fixed deposits" subtitle={`FDs, RDs, bonds and other investments — reminders start ${alertDays} days before maturity and continue until renewed, withdrawn or cancelled`}
        actions={canWrite && <Button variant="contained" startIcon={<SavingsRoundedIcon />} onClick={() => setDlg({ mode: 'add', f: blank() })}>Add investment</Button>} />
      <StatGrid>
        <MiniStat label="Active investments" value={Number(t.active_count ?? 0)} sub="Currently held" color="#1565c0" icon={<SavingsRoundedIcon />} onClick={() => setFilter('ACTIVE')} active={filter === 'ACTIVE'} />
        <MiniStat label="Amount invested" value={money(t.principal)} sub="Principal of active items" color="#2e7d32" icon={<AccountBalanceRoundedIcon />} />
        <MiniStat label="Maturity value" value={money(t.maturity_value)} sub="Where recorded" color="#6a1b9a" icon={<TrendingUpRoundedIcon />} />
        <MiniStat label={`Maturing in ${alertDays} days`} value={due.length} sub="Includes overdue" color="#ef6c00" icon={<ScheduleRoundedIcon />} onClick={() => setFilter('DUE')} active={filter === 'DUE'} />
      </StatGrid>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
        <FilterChips value={filter} onChange={setFilter} options={[
          { value: 'ACTIVE', label: 'Active', count: active.length }, { value: 'DUE', label: 'Maturing / overdue', count: due.length },
          { value: 'CLOSED', label: 'Renewed / withdrawn / cancelled', count: all.length - active.length }, { value: 'ALL', label: 'All', count: all.length }]} />
        <SearchField value={search} onChange={setSearch} placeholder="Bank, branch or receipt no." />
      </Stack>
      <DataTable rows={q.isLoading ? undefined : rows} selectedId={focus} pageSize={25}
        onRowClick={canWrite ? (r) => (r.status === 'ACTIVE' ? setDlg({ mode: 'edit', id: r.id, f: fromRow(r) }) : undefined) : undefined}
        empty={filter === 'ACTIVE' ? 'No investments recorded. Add the society\'s fixed deposits to get maturity reminders.' : 'Nothing here.'}
        footer={filter === 'ACTIVE' && rows.length ? { institution: 'Total', principal: money(rows.reduce((a, r) => a + Number(r.principal), 0)) } : undefined}
        columns={[
          { key: 'institution', label: 'Investment', render: (r) => <><b>{r.institution}</b>{r.branch ? `, ${r.branch}` : ''}<Typography variant="caption" color="text.secondary" display="block">{TYPE_LABEL[r.inv_type]}{r.reference_no ? ` · ${r.reference_no}` : ''}{r.auto_renew ? ' · auto-renew' : ''}</Typography></> },
          { key: 'principal', label: 'Principal', align: 'right', render: (r) => money(r.principal) },
          { key: 'rate', label: 'Rate', align: 'right', render: (r) => (r.interest_rate != null ? <>{Number(r.interest_rate)}%<Typography variant="caption" color="text.secondary" display="block">{pretty(r.interest_payout)}</Typography></> : '—') },
          { key: 'period', label: 'Start – maturity', render: (r) => `${dateStr(r.start_date)} – ${r.maturity_date ? dateStr(r.maturity_date) : 'open'}` },
          { key: 'maturity_amount', label: 'Maturity amount', align: 'right', render: (r) => (r.maturity_amount != null ? money(r.maturity_amount) : '—') },
          { key: 'status', label: 'Status', render: (r) => <>{r.maturity_date || r.status !== 'ACTIVE' ? statusChip(r) : statusChip({ ...r, days_left: 99999 })}
            {r.status !== 'ACTIVE' && <Typography variant="caption" color="text.secondary" display="block" sx={{ maxWidth: 230, whiteSpace: 'normal' }}>
              {[r.closed_on && dateStr(r.closed_on), r.closed_amount != null && money(r.closed_amount), r.close_note].filter(Boolean).join(' · ')}</Typography>}</> },
          ...(canWrite ? [{ key: 'actions', label: '', align: 'right' as const, render: (r: Row) => r.status === 'ACTIVE' ? (
            <Stack direction="row" spacing={0.5} justifyContent="flex-end" onClick={(e) => e.stopPropagation()}>
              <Button size="small" variant="outlined" onClick={() => startRenew(r)}>Renew</Button>
              <Button size="small" variant="outlined" color="success" onClick={() => setClose({ row: r, kind: 'withdraw', closedOn: iso(r.maturity_date) && iso(r.maturity_date) <= today() ? iso(r.maturity_date) : today(), amount: String(r.maturity_amount ?? r.principal), note: '' })}>Withdraw</Button>
              <Button size="small" color="inherit" onClick={() => setClose({ row: r, kind: 'cancel', closedOn: today(), amount: '', note: '' })}>Cancel</Button>
            </Stack>) : null }] : []),
        ]} />
      {focus && <Button size="small" sx={{ mt: 1 }} onClick={() => { params.delete('focus'); setParams(params); }}>Clear highlight</Button>}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
        This is a register for tracking and reminders. Record the bank entries (investment, interest, maturity) in Accounting → Vouchers as usual.
      </Typography>

      {dlg && (
        <FormDialog open maxWidth="md" busy={save.isPending} onClose={() => setDlg(null)} onSubmit={() => save.mutate()}
          title={dlg.mode === 'add' ? 'Add investment' : dlg.mode === 'edit' ? 'Edit investment' : `Renew — ${dlg.prev?.institution} ${dlg.prev?.reference_no ?? ''}`}
          submitLabel={dlg.mode === 'renew' ? 'Renew investment' : 'Save'}>
          {dlg.mode === 'renew' && <Typography variant="body2" color="text.secondary">The current investment is closed as renewed and the new one below starts tracking. Amount defaults to the old maturity value; change it if part was withdrawn or added.</Typography>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Type" value={dlg.f.invType} onChange={(e) => set({ invType: e.target.value })} sx={{ minWidth: 200 }}>
              {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <TextField label="Bank / institution" value={dlg.f.institution} onChange={(e) => set({ institution: e.target.value })} required fullWidth />
            <TextField label="Branch" value={dlg.f.branch} onChange={(e) => set({ branch: e.target.value })} fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Receipt / folio / reference no." value={dlg.f.referenceNo} onChange={(e) => set({ referenceNo: e.target.value })} fullWidth />
            <TextField type="number" label="Amount invested (₹)" value={dlg.f.principal} onChange={(e) => set({ principal: e.target.value })} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="number" label="Interest rate (% p.a.)" value={dlg.f.interestRate} onChange={(e) => set({ interestRate: e.target.value })} fullWidth />
            <TextField select label="Interest payout" value={dlg.f.interestPayout} onChange={(e) => set({ interestPayout: e.target.value })} fullWidth>
              {PAYOUTS.map((p) => <MenuItem key={p} value={p}>{p === 'CUMULATIVE' ? 'Cumulative (paid at maturity)' : pretty(p)}</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="date" label="Start / deposit date" value={dlg.f.startDate} onChange={(e) => set({ startDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
            <TextField type="date" label="Maturity date" value={dlg.f.maturityDate} onChange={(e) => set({ maturityDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth
              helperText={dlg.f.invType === 'FD' ? 'Required for FDs' : 'Leave empty if open-ended (no reminder)'} />
            <TextField type="number" label="Maturity amount (₹)" value={dlg.f.maturityAmount} onChange={(e) => set({ maturityAmount: e.target.value })} fullWidth
              helperText={est && !dlg.f.maturityAmount ? <span>Estimate {money(est)} — <a href="#" onClick={(e) => { e.preventDefault(); set({ maturityAmount: String(est) }); }}>use</a></span> : 'As on the receipt'} />
          </Stack>
          <FormControlLabel control={<Switch checked={dlg.f.autoRenew} onChange={(e) => set({ autoRenew: e.target.checked })} />} label="Bank auto-renews on maturity (still reminded, so the committee can confirm)" />
          <TextField label="Notes (nominee, purpose — e.g. sinking fund)" value={dlg.f.notes} onChange={(e) => set({ notes: e.target.value })} multiline minRows={2} />
        </FormDialog>
      )}
      {close && (
        <FormDialog open title={`${close.kind === 'withdraw' ? 'Withdraw' : 'Cancel'} — ${close.row.institution} ${close.row.reference_no ?? ''}`}
          onClose={() => setClose(null)} onSubmit={() => doClose.mutate()} busy={doClose.isPending} submitLabel={close.kind === 'withdraw' ? 'Record withdrawal' : 'Cancel investment'}>
          <Typography variant="body2" color="text.secondary">
            {close.kind === 'withdraw' ? 'Record the money received back (on maturity or premature closure). Reminders stop.' : 'Use when the entry was a mistake or the investment never happened. Reminders stop.'}
          </Typography>
          <TextField type="date" label={close.kind === 'withdraw' ? 'Date received' : 'Date'} value={close.closedOn} onChange={(e) => setClose({ ...close, closedOn: e.target.value })} InputLabelProps={{ shrink: true }} />
          {close.kind === 'withdraw' && <TextField type="number" label="Amount received (₹)" value={close.amount} onChange={(e) => setClose({ ...close, amount: e.target.value })} required />}
          <TextField label={close.kind === 'withdraw' ? 'Note (optional)' : 'Reason'} value={close.note} onChange={(e) => setClose({ ...close, note: e.target.value })} required={close.kind === 'cancel'} />
        </FormDialog>
      )}
    </>
  );
}
