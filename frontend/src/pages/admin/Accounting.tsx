import {
  Alert, alpha, Autocomplete, Box, Button, Chip, IconButton, MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import ReceiptRoundedIcon from '@mui/icons-material/ReceiptRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { hasRole, useAuth } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { HeadwiseDialog, OpeningImport, TallyImport } from './Migration';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, SearchField, StatGrid, downloadCsv } from '../../components/ui';

const FINANCE = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT'];
const MANAGERS = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER'];
const VTYPES: Record<string, { label: string; color: string; icon: JSX.Element; help: string }> = {
  PAYMENT: { label: 'Payment', color: '#c62828', icon: <PaymentsRoundedIcon />, help: 'Money paid out — debit the expense / party, credit cash or bank.' },
  RECEIPT: { label: 'Receipt', color: '#2e7d32', icon: <ReceiptRoundedIcon />, help: 'Money received (not a member bill receipt) — debit cash or bank, credit income / party.' },
  CONTRA: { label: 'Contra', color: '#1565c0', icon: <SwapHorizRoundedIcon />, help: 'Cash ↔ bank: cash deposited in bank or withdrawn from bank.' },
  JOURNAL: { label: 'Journal', color: '#6a1b9a', icon: <MenuBookRoundedIcon />, help: 'Adjustments with no cash — provisions, transfers between funds, depreciation, corrections.' },
};
const TYPE_LABEL: Record<string, string> = { ASSET: 'Asset', LIABILITY: 'Liability / fund', EQUITY: 'Capital & reserves', INCOME: 'Income', EXPENSE: 'Expense' };
const TYPE_COLOR: Record<string, string> = { ASSET: '#1565c0', LIABILITY: '#ef6c00', EQUITY: '#6a1b9a', INCOME: '#2e7d32', EXPENSE: '#c62828' };
const SECTIONS = ['vouchers', 'cash-book', 'accounts', 'opening', 'tally'];
const isCashBank = (a: Row) => /^(1000|1100)/.test(String(a.code));
const accLabel = (a: Row) => `${a.code} · ${a.name}`;

const useAccounts = (units = false) => useQuery({ queryKey: ['acct-accounts', units], queryFn: () => api.get<Row[]>('/admin/accounting/accounts', { params: { units } }).then((r) => r.data) });

export default function Accounting() {
  const { section } = useParams();
  const tab = Math.max(0, SECTIONS.indexOf(section ?? 'vouchers'));
  const TITLES = ['Vouchers', 'Cash & bank book', 'Account heads', 'Opening balances', 'Import from Tally'];
  return (
    <>
      <PageHeader title={`Accounting · ${TITLES[tab]}`} subtitle="Journal, payment, receipt and contra vouchers · cash & bank book · account heads · opening balances" />
      {tab === 0 && <Vouchers />}
      {tab === 1 && <CashBook />}
      {tab === 2 && <AccountHeads />}
      {tab === 3 && <OpeningBalances />}
      {tab === 4 && <TallyImport />}
    </>
  );
}

// ================================================================ vouchers
interface VLine { accountId: number | null; debit: string; credit: string; narration: string }
const blankLine = (): VLine => ({ accountId: null, debit: '', credit: '', narration: '' });

function Vouchers() {
  const toast = useToast();
  const qc = useQueryClient();
  const { session } = useAuth();
  const canWrite = hasRole(session, FINANCE);
  const [filter, setFilter] = useState('ALL');
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');
  const list = useQuery({ queryKey: ['vouchers', all], queryFn: () => api.get<Row[]>('/admin/accounting/vouchers', { params: { all } }).then((r) => r.data) });
  const accounts = useAccounts(true);
  const [form, setForm] = useState<{ type: string; date: string; narration: string; reference: string; party: string; lines: VLine[] } | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const detail = useQuery({ queryKey: ['voucher', sel], enabled: !!sel, queryFn: () => api.get<Row>(`/admin/accounting/vouchers/${sel}`).then((r) => r.data) });
  const refresh = () => { ['vouchers', 'acct-accounts', 'cash-book', 'voucher'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); };

  const post = useMutation({
    mutationFn: () => api.post<Row>('/admin/accounting/vouchers', {
      voucherType: form!.type, date: form!.date, narration: form!.narration, reference: form!.reference, party: form!.party,
      lines: form!.lines.filter((l) => l.accountId && (Number(l.debit) || Number(l.credit))).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, narration: l.narration })),
    }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`Voucher #${d.entryNo} posted`); setForm(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const reverse = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => api.post(`/admin/accounting/vouchers/${id}/reverse`, { reason, date: today() }),
    onSuccess: () => { toast.ok('Reversal posted'); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const start = (type: string) => {
    const cash = (accounts.data ?? []).find((a) => a.code === '1000');
    const bank = (accounts.data ?? []).find((a) => String(a.code).startsWith('1100-'));
    const lines = type === 'PAYMENT' ? [blankLine(), { ...blankLine(), accountId: cash?.id ?? null }]
      : type === 'RECEIPT' ? [{ ...blankLine(), accountId: cash?.id ?? null }, blankLine()]
        : type === 'CONTRA' ? [{ ...blankLine(), accountId: bank?.id ?? null }, { ...blankLine(), accountId: cash?.id ?? null }]
          : [blankLine(), blankLine()];
    setForm({ type, date: today(), narration: '', reference: '', party: '', lines });
  };

  const rows = (list.data ?? []).filter((v) => (filter === 'ALL' || v.voucher_type === filter)
    && (!search || [v.narration, v.party, v.reference, v.debit_accounts, v.credit_accounts, String(v.entry_no)].join(' ').toLowerCase().includes(search.toLowerCase())));
  const count = (t: string) => (list.data ?? []).filter((v) => v.voucher_type === t).length;
  const accOpts = (accounts.data ?? []).filter((a) => a.is_active);
  const pickable = form?.type === 'CONTRA' ? accOpts.filter(isCashBank) : accOpts;
  const dr = form ? form.lines.reduce((a, l) => a + (Number(l.debit) || 0), 0) : 0;
  const cr = form ? form.lines.reduce((a, l) => a + (Number(l.credit) || 0), 0) : 0;
  const setLine = (i: number, p: Partial<VLine>) => setForm((f) => (f ? { ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) } : f));

  return (
    <>
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
        {Object.entries(VTYPES).map(([k, t]) => (
          <Paper key={k} variant="outlined" onClick={canWrite ? () => start(k) : undefined}
            sx={{ p: 2, borderRadius: 3, cursor: canWrite ? 'pointer' : 'default', borderColor: alpha(t.color, 0.25), transition: '.15s',
              background: `linear-gradient(135deg, ${alpha(t.color, 0.07)}, transparent 70%)`, '&:hover': canWrite ? { borderColor: t.color, transform: 'translateY(-2px)' } : {} }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Box sx={{ width: 42, height: 42, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: alpha(t.color, 0.12), color: t.color }}>{t.icon}</Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={800}>{canWrite ? `New ${t.label.toLowerCase()}` : t.label}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{t.help}</Typography>
              </Box>
            </Stack>
          </Paper>
        ))}
      </Box>
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ lg: 'center' }} sx={{ mb: 1.5 }}>
          <FilterChips value={filter} onChange={setFilter} options={[
            { value: 'ALL', label: 'All', count: (list.data ?? []).length },
            ...Object.entries(VTYPES).map(([k, t]) => ({ value: k, label: t.label, count: count(k) })),
            ...(all ? [{ value: 'BILL', label: 'Bills', count: count('BILL') }, { value: 'RECEIPT', label: 'Receipts', count: count('RECEIPT') }, { value: 'OPENING', label: 'Opening', count: count('OPENING') }] : []),
          ].filter((o, i, a) => a.findIndex((x) => x.value === o.value) === i)} />
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip label={all ? 'All journal entries' : 'Manual vouchers only'} onClick={() => setAll(!all)} variant={all ? 'filled' : 'outlined'} color="primary" />
            <SearchField value={search} onChange={setSearch} placeholder="Search narration, party, ref" />
          </Stack>
        </Stack>
        <DataTable rows={rows} pageSize={20} onRowClick={(v) => setSel(v.id)} empty="No vouchers yet — use the cards above to record one."
          accent={(v) => VTYPES[v.voucher_type]?.color ?? '#90a4ae'}
          columns={[
            { key: 'entry_no', label: 'No.', width: 70, render: (v) => <Typography variant="body2" fontWeight={700}>#{v.entry_no}</Typography> },
            { key: 'entry_date', label: 'Date', width: 110, render: (v) => dateStr(v.entry_date) },
            { key: 'voucher_type', label: 'Type', width: 110, render: (v) => <Chip size="small" label={VTYPES[v.voucher_type]?.label ?? v.voucher_type} sx={{ bgcolor: alpha(VTYPES[v.voucher_type]?.color ?? '#90a4ae', 0.12), color: VTYPES[v.voucher_type]?.color ?? 'text.secondary', fontWeight: 700 }} /> },
            { key: 'narration', label: 'Particulars', render: (v) => (
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={600} noWrap>{v.narration}</Typography>
                <Typography variant="caption" color="text.secondary" noWrap component="div">Dr {v.debit_accounts} · Cr {v.credit_accounts}</Typography>
              </Box>) },
            { key: 'party', label: 'Party / ref', hide: 'md', render: (v) => [v.party, v.reference].filter(Boolean).join(' · ') || '—' },
            { key: 'amount', label: 'Amount', align: 'right', render: (v) => <Typography variant="body2" fontWeight={700}>{money(v.amount)}</Typography> },
            { key: 'st', label: '', align: 'right', render: (v) => (v.reversed ? <Chip size="small" label="Reversed" /> : v.reverses_entry_id ? <Chip size="small" variant="outlined" label="Reversal" /> : null) },
          ]} />
      </Paper>

      {form && (
        <FormDialog open title={`New ${VTYPES[form.type].label.toLowerCase()} voucher`} onClose={() => setForm(null)} onSubmit={() => post.mutate()} busy={post.isPending}
          submitLabel={`Post ${money(dr)}`} maxWidth="md">
          <Alert severity="info" icon={VTYPES[form.type].icon}>{VTYPES[form.type].help}</Alert>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '160px 1fr 1fr' } }}>
            <TextField label="Date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} InputLabelProps={{ shrink: true }} />
            <TextField label={form.type === 'PAYMENT' ? 'Paid to' : form.type === 'RECEIPT' ? 'Received from' : 'Party (optional)'} value={form.party} onChange={(e) => setForm({ ...form, party: e.target.value })} />
            <TextField label="Reference (cheque / UTR / bill no.)" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Box>
          <TextField label="Narration" value={form.narration} onChange={(e) => setForm({ ...form, narration: e.target.value })} required placeholder="e.g. Paid lift AMC for Dec 2026" />
          <Box>
            {form.lines.map((l, i) => (
              <Box key={i} sx={{ display: 'grid', gap: 1, mb: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(0, 2.4fr) 1fr 1fr minmax(0, 1.4fr) 40px' } }}>
                <Autocomplete size="small" options={pickable} value={pickable.find((a) => a.id === l.accountId) ?? null} sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                  onChange={(_, a) => setLine(i, { accountId: a?.id ?? null })} getOptionLabel={accLabel} groupBy={(a) => TYPE_LABEL[a.account_type] ?? a.account_type}
                  renderInput={(p) => <TextField {...p} label={`Account ${i + 1}`} />} />
                <TextField size="small" label="Debit ₹" type="number" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
                <TextField size="small" label="Credit ₹" type="number" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
                <TextField size="small" label="Line note" value={l.narration} onChange={(e) => setLine(i, { narration: e.target.value })} sx={{ display: { xs: 'none', md: 'flex' } }} />
                <IconButton size="small" onClick={() => setForm({ ...form, lines: form.lines.filter((_, j) => j !== i) })} disabled={form.lines.length <= 2}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>
              </Box>
            ))}
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1 }}>
              <Button size="small" startIcon={<AddRoundedIcon />} onClick={() => setForm({ ...form, lines: [...form.lines, blankLine()] })}>Add line</Button>
              <Stack direction="row" spacing={1}>
                <Chip label={`Dr ${money(dr)}`} variant="outlined" />
                <Chip label={`Cr ${money(cr)}`} variant="outlined" />
                <Chip label={Math.abs(dr - cr) < 0.005 && dr > 0 ? 'Balanced' : `Difference ${money(Math.abs(dr - cr))}`} color={Math.abs(dr - cr) < 0.005 && dr > 0 ? 'success' : 'warning'} />
              </Stack>
            </Stack>
          </Box>
        </FormDialog>
      )}

      <DetailDrawer open={!!sel} onClose={() => setSel(null)} width={560}
        title={detail.data ? `${VTYPES[detail.data.voucher_type]?.label ?? detail.data.voucher_type} #${detail.data.entry_no}` : 'Voucher'}
        subtitle={detail.data ? dateStr(detail.data.entry_date) : ''}
        actions={detail.data && canWrite && detail.data.source_type === 'VOUCHER' && !detail.data.reverses_entry_id && (
          <Button color="error" startIcon={<UndoRoundedIcon />} onClick={() => {
            const reason = window.prompt('Reason for reversing this voucher? A reversal entry dated today will be posted.');
            if (reason?.trim()) reverse.mutate({ id: detail.data!.id, reason });
          }}>Reverse</Button>)}>
        {detail.data && <>
          <DrawerSection title="Voucher">
            <KV label="Narration" value={detail.data.narration} />
            {detail.data.party && <KV label="Party" value={detail.data.party} />}
            {detail.data.reference && <KV label="Reference" value={detail.data.reference} />}
            <KV label="Entered by" value={detail.data.created_by_name ?? '—'} />
            {detail.data.source_type !== 'VOUCHER' && <KV label="Source" value={`${detail.data.source_type} (posted automatically)`} />}
          </DrawerSection>
          <DrawerSection title="Entries">
            <DataTable dense rows={detail.data.lines} columns={[
              { key: 'account_name', label: 'Account', render: (l) => <Box><Typography variant="body2" fontWeight={600}>{l.account_name}</Typography><Typography variant="caption" color="text.secondary">{l.code}{l.narration ? ` · ${l.narration}` : ''}</Typography></Box> },
              { key: 'debit', label: 'Debit', align: 'right', render: (l) => (Number(l.debit) ? money(l.debit) : '') },
              { key: 'credit', label: 'Credit', align: 'right', render: (l) => (Number(l.credit) ? money(l.credit) : '') },
            ]} />
          </DrawerSection>
        </>}
      </DetailDrawer>
    </>
  );
}

// ================================================================ cash & bank book
function CashBook() {
  const accounts = useAccounts();
  const books = (accounts.data ?? []).filter((a) => isCashBank(a) && a.code !== '1100');
  const [accountId, setAccountId] = useState<string>('');
  const fyStart = () => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01`; };
  const [from, setFrom] = useState(fyStart());
  const [to, setTo] = useState(today());
  const acc = accountId || String(books.find((b) => b.code === '1000')?.id ?? '');
  const q = useQuery({ queryKey: ['cash-book', acc, from, to], enabled: !!acc, queryFn: () => api.get<Row>('/admin/accounting/book', { params: { accountId: acc, from, to } }).then((r) => r.data) });
  const d = q.data;
  const nav = useNavigate();
  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <TextField select size="small" label="Book" value={acc} onChange={(e) => setAccountId(e.target.value)} sx={{ minWidth: 280 }}>
            {books.map((b) => <MenuItem key={b.id} value={String(b.id)}>{b.code === '1000' ? 'Cash book — ' : 'Bank book — '}{b.name}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" onClick={() => nav('/admin/accounting/vouchers')}>Record cash in / out</Button>
          {d && <Button onClick={() => downloadCsv(`${d.account.name}-${from}-${to}.csv`, [
            { key: 'entry_date', label: 'Date' }, { key: 'voucher_type', label: 'Type' }, { key: 'entry_no', label: 'No' }, { key: 'narration', label: 'Particulars' },
            { key: 'against', label: 'Against' }, { key: 'debit', label: 'In' }, { key: 'credit', label: 'Out' }, { key: 'balance', label: 'Balance' }], d.rows)}>Export CSV</Button>}
        </Stack>
      </Paper>
      {d && (
        <StatGrid>
          <MiniStat label="Opening balance" value={money(d.opening)} color="#546e7a" icon={<AccountBalanceWalletRoundedIcon />} sub={`as on ${dateStr(d.from)}`} />
          <MiniStat label="Money in" value={money(d.totalIn)} color="#2e7d32" icon={<TrendingUpRoundedIcon />} sub="Receipts / deposits" />
          <MiniStat label="Money out" value={money(d.totalOut)} color="#c62828" icon={<TrendingDownRoundedIcon />} sub="Payments / withdrawals" />
          <MiniStat label="Closing balance" value={money(d.closing)} color="#1565c0" icon={<AccountBalanceWalletRoundedIcon />} sub={`as on ${dateStr(d.to)}`} />
        </StatGrid>
      )}
      <DataTable rows={d?.rows} pageSize={25} empty="No entries in this period."
        accent={(r) => (Number(r.debit) > 0 ? '#2e7d32' : '#c62828')}
        columns={[
          { key: 'entry_date', label: 'Date', width: 110, render: (r) => dateStr(r.entry_date) },
          { key: 'voucher_type', label: 'Voucher', width: 120, render: (r) => `${VTYPES[r.voucher_type]?.label ?? r.voucher_type.charAt(0) + r.voucher_type.slice(1).toLowerCase()} #${r.entry_no}` },
          { key: 'narration', label: 'Particulars', render: (r) => <Box><Typography variant="body2" fontWeight={600}>{r.narration}</Typography><Typography variant="caption" color="text.secondary">{[r.against, r.party, r.reference].filter(Boolean).join(' · ')}</Typography></Box> },
          { key: 'debit', label: 'In', align: 'right', render: (r) => (Number(r.debit) ? <Typography variant="body2" color="success.main" fontWeight={700}>{money(r.debit)}</Typography> : '') },
          { key: 'credit', label: 'Out', align: 'right', render: (r) => (Number(r.credit) ? <Typography variant="body2" color="error.main" fontWeight={700}>{money(r.credit)}</Typography> : '') },
          { key: 'balance', label: 'Balance', align: 'right', render: (r) => <Typography variant="body2" fontWeight={700}>{money(r.balance)}</Typography> },
        ]} />
    </>
  );
}

// ================================================================ chart of accounts
function AccountHeads() {
  const toast = useToast();
  const qc = useQueryClient();
  const { session } = useAuth();
  const canWrite = hasRole(session, FINANCE);
  const q = useAccounts();
  const [type, setType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [f, setF] = useState<Row | null>(null);
  const save = useMutation({
    mutationFn: (): Promise<unknown> => (f!.id
      ? api.put(`/admin/accounting/accounts/${f!.id}`, { name: f!.name, tallyGroup: f!.tally_group, active: f!.is_active })
      : api.post('/admin/accounting/accounts', { code: f!.code, name: f!.name, accountType: f!.account_type, tallyGroup: f!.tally_group })),
    onSuccess: () => { toast.ok('Account saved'); setF(null); qc.invalidateQueries({ queryKey: ['acct-accounts'] }); qc.invalidateQueries({ queryKey: ['accounts'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const rows = (q.data ?? []).filter((a) => (type === 'ALL' || a.account_type === type) && (!search || accLabel(a).toLowerCase().includes(search.toLowerCase())));
  const groups = useMemo(() => [...new Set((q.data ?? []).map((a) => a.tally_group).filter(Boolean))].sort(), [q.data]);
  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ lg: 'center' }} sx={{ mb: 1.5 }}>
          <FilterChips value={type} onChange={setType} options={[{ value: 'ALL', label: 'All', count: (q.data ?? []).length },
            ...Object.entries(TYPE_LABEL).map(([k, l]) => ({ value: k, label: l, count: (q.data ?? []).filter((a) => a.account_type === k).length }))]} />
          <Stack direction="row" spacing={1}>
            <SearchField value={search} onChange={setSearch} placeholder="Search heads" />
            {canWrite && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setF({ code: '', name: '', account_type: 'EXPENSE', tally_group: 'Indirect Expenses', is_active: true })}>New account head</Button>}
          </Stack>
        </Stack>
        <DataTable rows={rows} pageSize={50} onRowClick={canWrite ? (a) => setF({ ...a }) : undefined} accent={(a) => TYPE_COLOR[a.account_type]}
          columns={[
            { key: 'code', label: 'Code', width: 90, render: (a) => <Typography variant="body2" fontWeight={700} sx={{ fontFamily: 'monospace' }}>{a.code}</Typography> },
            { key: 'name', label: 'Account head', render: (a) => <Typography variant="body2" fontWeight={600} sx={{ opacity: a.is_active ? 1 : 0.5 }}>{a.name}{!a.is_active && ' (inactive)'}</Typography> },
            { key: 'account_type', label: 'Type', render: (a) => <Chip size="small" label={TYPE_LABEL[a.account_type]} sx={{ bgcolor: alpha(TYPE_COLOR[a.account_type], 0.1), color: TYPE_COLOR[a.account_type], fontWeight: 700 }} /> },
            { key: 'tally_group', label: 'Group', hide: 'md' },
            { key: 'entries', label: 'Entries', align: 'right', hide: 'sm' },
            { key: 'balance', label: 'Balance', align: 'right', render: (a) => { const b = Number(a.balance); return b === 0 ? '—' : <Typography variant="body2" fontWeight={700}>{money(Math.abs(b))} {b > 0 ? 'Dr' : 'Cr'}</Typography>; } },
          ]} />
      </Paper>
      {f && (
        <FormDialog open title={f.id ? `Edit — ${f.name}` : 'New account head'} onClose={() => setF(null)} onSubmit={() => save.mutate()} busy={save.isPending}>
          {f.is_system && <Alert severity="info">A system account: its name is fixed, but you can change its group.</Alert>}
          <TextField select label="Type" value={f.account_type} onChange={(e) => setF({ ...f, account_type: e.target.value })} disabled={!!f.id}>
            {Object.entries(TYPE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required disabled={!!f.is_system} placeholder="e.g. Lift AMC, Security charges, FD with bank" />
          <TextField label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} disabled={!!f.id} helperText={f.id ? ' ' : 'Leave blank to number it automatically'} />
          <Autocomplete freeSolo options={groups} value={f.tally_group ?? ''} onInputChange={(_, v) => setF({ ...f, tally_group: v })}
            renderInput={(p) => <TextField {...p} label="Group (Tally)" helperText="e.g. Indirect Expenses, Current Liabilities, Reserves & Surplus" />} />
          {!!f.id && <TextField select label="Status" value={f.is_active ? '1' : '0'} onChange={(e) => setF({ ...f, is_active: e.target.value === '1' })}>
            <MenuItem value="1">Active</MenuItem><MenuItem value="0">Inactive (hidden from new vouchers)</MenuItem>
          </TextField>}
        </FormDialog>
      )}
    </>
  );
}

// ================================================================ opening balances
function OpeningBalances() {
  const toast = useToast();
  const qc = useQueryClient();
  const { session } = useAuth();
  const canWrite = hasRole(session, MANAGERS);
  const q = useQuery({ queryKey: ['opening-balances'], queryFn: () => api.get<Row[]>('/admin/accounting/opening-balances').then((r) => r.data) });
  const [vals, setVals] = useState<Record<number, string>>({});
  const [date, setDate] = useState(today());
  const [search, setSearch] = useState('');
  const [headwise, setHeadwise] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  useEffect(() => { setVals(Object.fromEntries((q.data ?? []).map((r) => [r.property_id, Number(r.opening_amount) ? String(Number(r.opening_amount)) : '']))); }, [q.data]);
  const changed = (q.data ?? []).filter((r) => Number(vals[r.property_id] || 0) !== Number(r.opening_amount));
  const save = useMutation({
    mutationFn: () => api.post<Row>('/admin/accounting/opening-balances', { date, rows: changed.map((r) => ({ propertyId: r.property_id, amount: Number(vals[r.property_id] || 0) })) }).then((r) => r.data),
    onSuccess: (d) => { toast.ok(`Opening balances saved for ${d.units} unit${d.units === 1 ? '' : 's'}`); ['opening-balances', 'acct-accounts', 'billing-outstanding', 'properties', 'bills', 'dashboard'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const rows = (q.data ?? []).filter((r) => !search || `${r.wing}-${r.unit_no} ${r.owner_names ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const total = Object.values(vals).reduce((a, v) => a + (Number(v) || 0), 0);
  const withOb = (q.data ?? []).filter((r) => Number(r.opening_amount) !== 0).length;
  return (
    <>
      {headwise && <HeadwiseDialog unit={headwise} onClose={() => setHeadwise(null)} />}
      {importing && <OpeningImport onClose={() => setImporting(false)} />}
      <Alert severity="info" sx={{ mb: 2 }} action={canWrite && <Button variant="contained" size="small" onClick={() => setImporting(true)}>Import head-wise (CSV)</Button>}>
        <b>Moving from another system?</b> Use <b>Head-wise</b> on a unit, or import the template for all units, to bring dues in by charge head:
        maintenance, funds, late payment interest and GST, each on its own line. Or type a single amount below.
        Enter each unit's dues brought forward when the society starts using the app (positive = arrears, negative = advance paid).
        Arrears become an opening bill (<b>OB/…</b>) that later receipts settle first; advances are adjusted against the next bills.
        Changing an amount replaces the earlier opening entry. The other side is posted to <b>3900 Opening Balance Adjustment</b>.
      </Alert>
      <StatGrid>
        <MiniStat label="Units with opening balance" value={withOb} color="#5e35b1" />
        <MiniStat label="Total (as entered)" value={money(total)} color="#c62828" />
        <MiniStat label="Unsaved changes" value={changed.length} color={changed.length ? '#ef6c00' : '#90a4ae'} />
      </StatGrid>
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <SearchField value={search} onChange={setSearch} placeholder="Search unit or owner" />
          <Box sx={{ flex: 1 }} />
          <TextField size="small" type="date" label="As on" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} disabled={!canWrite} />
          {canWrite && <Button variant="contained" disabled={!changed.length || save.isPending}
            onClick={() => { if (window.confirm(`Save opening balances for ${changed.length} unit(s) as on ${dateStr(date)}?`)) save.mutate(); }}>Save {changed.length || ''} change{changed.length === 1 ? '' : 's'}</Button>}
        </Stack>
        <DataTable rows={rows} pageSize={50} accent={(r) => (Number(vals[r.property_id] || 0) > 0 ? '#c62828' : Number(vals[r.property_id] || 0) < 0 ? '#2e7d32' : '#cfd8dc')}
          columns={[
            { key: 'unit', label: 'Unit', width: 130, render: (r) => <Typography variant="body2" fontWeight={700}>{r.wing ? `${r.wing}-` : ''}{r.unit_no}</Typography> },
            { key: 'owner_names', label: 'Owner', render: (r) => r.owner_names ?? <Typography variant="caption" color="text.secondary">—</Typography> },
            { key: 'unit_type', label: 'Type', hide: 'md' },
            { key: 'opening_date', label: 'Saved as on', hide: 'md', render: (r) => (r.opening_date ? dateStr(r.opening_date) : '—') },
            { key: 'opening_amount', label: 'Opening balance ₹', align: 'right', width: 180, render: (r) => (
              <TextField size="small" type="number" value={vals[r.property_id] ?? ''} disabled={!canWrite} placeholder="0"
                onChange={(e) => setVals({ ...vals, [r.property_id]: e.target.value })} inputProps={{ style: { textAlign: 'right' } }}
                sx={{ width: 150, '& input': { fontWeight: 700 } }} />) },
            { key: 'current_balance', label: 'Ledger balance now', align: 'right', hide: 'sm', render: (r) => (
              <Tooltip title="Everything on the unit's ledger today (opening + bills − receipts)"><span>{money(r.current_balance)}</span></Tooltip>) },
            { key: 'hw', label: '', align: 'right', render: (r) => (canWrite ? <Button size="small" variant="outlined" onClick={() => setHeadwise(r)}>Head-wise</Button> : null) },
          ]} />
      </Paper>
    </>
  );
}
