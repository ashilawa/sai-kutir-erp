import {
  Alert, alpha, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Paper, Stack,
  Step, StepLabel, Stepper, TextField, Typography,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../api';
import { useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { MiniStat, SearchField, StatGrid } from '../../components/ui';

const BASE = '/admin/accounting/migration';
const INVALIDATE = ['opening-balances', 'acct-accounts', 'accounts', 'billing-outstanding', 'properties', 'bills', 'dashboard', 'billing-summary', 'acct-vouchers'];

/** Reads a file as text, handling Tally's UTF-16 exports. */
export async function readText(f: File) {
  const buf = await f.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  if (b.length > 3 && b[1] === 0 && b[3] === 0) return new TextDecoder('utf-16le').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

const useHeads = () => useQuery({ queryKey: ['migration-heads'], queryFn: () => api.get<Row[]>(`${BASE}/heads`).then((r) => r.data) });

// ================================================================ head-wise opening balance of one unit
export function HeadwiseDialog({ unit, onClose }: { unit: Row; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const heads = useHeads();
  const cur = useQuery({ queryKey: ['opening-unit', unit.property_id], queryFn: () => api.get<Row>(`${BASE}/opening/${unit.property_id}`).then((r) => r.data) });
  const [vals, setVals] = useState<Record<string, string>>({});
  const [date, setDate] = useState(today());
  const [due, setDue] = useState('');
  const [post, setPost] = useState(true);
  useEffect(() => {
    if (!cur.data) return;
    const v: Record<string, string> = {};
    (cur.data.items as Row[]).forEach((it) => {
      const d = String(it.description ?? '').toUpperCase();
      const k = it.head_id ? `h${it.head_id}` : d.startsWith('CGST') ? 'cgst' : d.startsWith('SGST') ? 'sgst' : 'other';
      v[k] = String((Number(v[k] || 0) + Number(it.amount)) || '');
    });
    if (Number(cur.data.advance)) v.advance = String(Number(cur.data.advance));
    setVals(v);
    if (cur.data.bill) { setDate(cur.data.bill.bill_date); setDue(cur.data.bill.due_date); setPost(!!cur.data.bill.journal_entry_id); }
  }, [cur.data]);
  const n = (k: string) => Number(vals[k] || 0);
  const arrears = (heads.data ?? []).reduce((a, h) => a + n(`h${h.id}`), 0) + n('cgst') + n('sgst') + n('other');
  const net = arrears - n('advance');
  const save = useMutation({
    mutationFn: () => api.put(`${BASE}/opening/${unit.property_id}`, {
      date, dueDate: due || null, post, advance: n('advance'),
      items: [
        ...(heads.data ?? []).map((h) => ({ headId: h.id, amount: n(`h${h.id}`) })),
        { headId: null, amount: n('cgst'), description: 'CGST on arrears b/f' },
        { headId: null, amount: n('sgst'), description: 'SGST on arrears b/f' },
        { headId: null, amount: n('other'), description: 'Arrears b/f' },
      ],
    }),
    onSuccess: () => { toast.ok('Opening balance saved'); INVALIDATE.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onClose(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const field = (k: string, label: string, help?: string) => (
    <TextField key={k} size="small" type="number" label={label} value={vals[k] ?? ''} placeholder="0" helperText={help}
      onChange={(e) => setVals({ ...vals, [k]: e.target.value })} inputProps={{ style: { textAlign: 'right' } }} />
  );
  const interest = (heads.data ?? []).filter((h) => h.calc_type === 'INTEREST');
  const normal = (heads.data ?? []).filter((h) => h.calc_type !== 'INTEREST');
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Opening balance — {unit.wing ? `${unit.wing}-` : ''}{unit.unit_no}<Typography variant="body2" color="text.secondary">{unit.owner_names}</Typography></DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <Box>
            <Typography fontWeight={700} sx={{ mb: 1 }}>Unpaid charges, by head</Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1fr 1fr 1fr' } }}>
              {normal.map((h) => field(`h${h.id}`, h.name))}
              {field('other', 'Other arrears (no head)')}
            </Box>
          </Box>
          <Box>
            <Typography fontWeight={700}>Late payment charges</Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
              Interest already worked out in the old system, including interest on bills that were paid late. No further interest is charged on this amount.
            </Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
              {interest.map((h) => field(`h${h.id}`, h.name))}
              {!interest.length && <Alert severity="warning">No interest head. Save the late payment interest rules once (Billing → Late payment interest) to create it.</Alert>}
            </Box>
          </Box>
          <Box>
            <Typography fontWeight={700}>GST on the unpaid bills</Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
              GST charged on the old bills that is still unpaid. It was already counted in the old books, so it is not reported as GST again.
            </Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
              {field('cgst', 'CGST')}
              {field('sgst', 'SGST')}
              {field('advance', 'Advance paid (credit)', 'Money paid ahead; adjusted against the next bills')}
            </Box>
          </Box>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField size="small" type="date" label="As on" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" type="date" label="Due date (interest starts after this)" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }}
              helperText="Blank = due on the as-on date" />
          </Box>
          <FormControlLabel control={<Checkbox checked={!post} onChange={(e) => setPost(!e.target.checked)} />}
            label={<Box><Typography variant="body2">The unit's ledger balance is already imported (e.g. from Tally)</Typography>
              <Typography variant="caption" color="text.secondary">Records the breakdown only, with no accounting entry, so the balance is not counted twice.</Typography></Box>} />
          {cur.data && <Typography variant="caption" color="text.secondary">Ledger balance of the unit now: <b>{money(cur.data.ledger_balance)}</b></Typography>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 3 }}>
        <Typography fontWeight={800}>{net >= 0 ? 'Dues' : 'Advance'}: {money(Math.abs(net))}</Typography>
        <Box><Button onClick={onClose}>Cancel</Button>
          <Button variant="contained" disabled={save.isPending || !date} onClick={() => save.mutate()}>Save</Button></Box>
      </DialogActions>
    </Dialog>
  );
}

// ================================================================ head-wise opening balances from a spreadsheet
export function OpeningImport({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  const [date, setDate] = useState(today());
  const [due, setDue] = useState('');
  const [post, setPost] = useState(true);
  const [result, setResult] = useState<Row | null>(null);
  const run = useMutation({
    mutationFn: (commit: boolean) => api.post<Row>(`${BASE}/opening/import`, { csv, date, dueDate: due || null, post, commit }).then((r) => r.data),
    onSuccess: (d) => {
      setResult(d);
      if (d.committed) { toast.ok(`Opening balances imported for ${d.ok + d.zero} units`); INVALIDATE.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onClose(); }
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const template = async () => {
    const t = await api.get<string>(`${BASE}/opening/template`, { responseType: 'text' as const, transformResponse: (x) => x }).then((r) => r.data);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv' }));
    a.download = 'opening-balances-headwise.csv';
    a.click();
  };
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Import head-wise opening balances</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info">
            <b>1.</b> Download the template. It has every unit, one column per charge head, plus interest, CGST, SGST, other arrears and advance.
            Balances already saved are filled in. <b>2.</b> Fill it in Excel from the old system's outstanding register and save it as CSV.
            Put late payment charges (including interest on bills paid late) in the <b>Interest on Arrears</b> column. <b>3.</b> Upload and preview, then import.
            Importing a unit again replaces its earlier opening balance.
          </Alert>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <Button variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={template}>Download template</Button>
            <Button variant="contained" component="label" startIcon={<UploadFileRoundedIcon />}>Choose filled CSV
              <input hidden type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) readText(f).then((t) => { setCsv(t); setResult(null); }); }} /></Button>
            <TextField size="small" type="date" label="As on" value={date} onChange={(e) => { setDate(e.target.value); setResult(null); }} InputLabelProps={{ shrink: true }} />
            <TextField size="small" type="date" label="Due date (optional)" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
          <FormControlLabel control={<Checkbox checked={!post} onChange={(e) => setPost(!e.target.checked)} />}
            label="Members' ledger balances are already imported from Tally (record the breakdown only, no accounting entry)" />
          {csv && !result && <Typography variant="body2" color="text.secondary">{csv.split('\n').length - 1} rows loaded. Click Preview.</Typography>}
          {result && (
            <>
              <StatGrid>
                <MiniStat label="Units with dues / advance" value={result.ok} color="#2e7d32" />
                <MiniStat label="Units with nothing" value={result.zero} color="#90a4ae" />
                <MiniStat label="Rows with errors" value={result.errors} color={result.errors ? '#c62828' : '#90a4ae'} />
                <MiniStat label="Net total" value={money(result.total)} color="#5e35b1" />
              </StatGrid>
              <Typography variant="caption" color="text.secondary">Columns read as heads: {(result.heads as string[]).join(', ') || '—'}</Typography>
              <DataTable rows={(result.rows as Row[]).filter((r) => r.status !== 'ZERO').map((r, i) => ({ ...r, id: i }))} dense pageSize={15}
                accent={(r) => (r.status === 'OK' ? '#2e7d32' : '#c62828')}
                columns={[
                  { key: 'unit', label: 'Unit', width: 120, render: (r) => <b>{r.unit}</b> },
                  { key: 'detail', label: 'Breakdown', render: (r) => (r.status === 'ERROR' ? <Typography variant="body2" color="error">{r.error}</Typography> : <Typography variant="body2">{r.detail}</Typography>) },
                  { key: 'amount', label: 'Net', align: 'right', render: (r) => (r.amount != null ? <b>{money(r.amount)}</b> : '') },
                ]} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="outlined" disabled={!csv.trim() || run.isPending} onClick={() => run.mutate(false)}>Preview</Button>
        <Button variant="contained" disabled={!result || result.errors > 0 || run.isPending}
          onClick={() => { if (window.confirm(`Import opening balances as on ${dateStr(date)}? Units in the file get their opening balance replaced.`)) run.mutate(true); }}>Import</Button>
      </DialogActions>
    </Dialog>
  );
}

// ================================================================ Tally import
const ACTION: Record<string, { label: string; color: string }> = {
  NAME: { label: 'Matched by name', color: '#2e7d32' }, SIMILAR: { label: 'Similar name', color: '#558b2f' }, GROUP: { label: 'Matched by group', color: '#558b2f' },
  UNIT: { label: 'Member → unit', color: '#1565c0' }, CHOSEN: { label: 'Your choice', color: '#6a1b9a' }, NEW: { label: 'New ledger', color: '#ef6c00' },
  UNKNOWN: { label: 'Needs mapping', color: '#c62828' },
};

export function TallyImport() {
  const toast = useToast();
  const qc = useQueryClient();
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [openingDate, setOpeningDate] = useState('');
  const [importOpening, setImportOpening] = useState(true);
  const [importVouchers, setImportVouchers] = useState(true);
  const [result, setResult] = useState<Row | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const accounts = useQuery({ queryKey: ['acct-accounts', true], queryFn: () => api.get<Row[]>('/admin/accounting/accounts', { params: { units: true } }).then((r) => r.data) });
  const run = useMutation({
    mutationFn: (commit: boolean) => api.post<Row>(`${BASE}/tally`, { content, mapping, openingDate: openingDate || null, importOpening, importVouchers, commit }).then((r) => r.data),
    onSuccess: (d) => {
      setResult(d);
      if (d.committed) {
        toast.ok(`Imported: ${d.accountsCreated} new ledgers, ${d.vouchersPosted} vouchers${d.vouchersSkipped ? ` (${d.vouchersSkipped} already imported)` : ''}${d.openingPosted ? ', opening balances' : ''}`);
        INVALIDATE.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      }
    },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const ledgers = (result?.ledgers ?? []) as Row[];
  const shown = ledgers.filter((l) => (filter === 'ALL' || (filter === 'ATTN' ? ['UNKNOWN', 'NEW'].includes(l.action) : l.action === filter))
    && (!search || `${l.name} ${l.group ?? ''} ${l.account ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const counts = useMemo(() => ledgers.reduce((a: Record<string, number>, l) => { a[l.action] = (a[l.action] ?? 0) + 1; return a; }, {}), [ledgers]);
  const step = !result ? 0 : result.committed ? 3 : 1 + (result.unresolved ? 0 : 1);
  const accOptions = (accounts.data ?? []).filter((a) => a.is_active);

  return (
    <Stack spacing={2}>
      <Alert severity="info">
        <b>From Tally:</b> open <i>Gateway of Tally → Export → Masters</i> (ledgers with their groups and opening balances) and
        <i> Export → Transactions → Day Book</i> for the vouchers. Choose <b>XML</b> format; you can upload each file in turn. A simple ledger list saved as CSV
        (Ledger, Group, Debit, Credit) also works for opening balances. Ledgers are matched to existing accounts by name. Member ledgers like
        “K-0502 …” are matched to their unit. Anything else is created under its Tally group. Re-importing the same vouchers is skipped.
      </Alert>
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 2 }}>
          {['Upload Tally file', 'Check ledger mapping', 'Import', 'Done'].map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}
        </Stepper>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <Button variant="contained" component="label" startIcon={<UploadFileRoundedIcon />}>Choose Tally file (XML / CSV)
            <input hidden type="file" accept=".xml,.csv,text/xml,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) readText(f).then((t) => { setContent(t); setFileName(f.name); setResult(null); setMapping({}); }); }} /></Button>
          {fileName && <Chip label={`${fileName} · ${(content.length / 1024).toFixed(0)} KB`} onDelete={() => { setContent(''); setFileName(''); setResult(null); }} />}
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" disabled={!content || run.isPending} onClick={() => run.mutate(false)}>{result ? 'Refresh preview' : 'Preview'}</Button>
        </Stack>
      </Paper>

      {result && (
        <>
          <StatGrid>
            <MiniStat label="Ledgers in file" value={ledgers.length} color="#1565c0" />
            <MiniStat label="New ledgers to create" value={counts.NEW ?? 0} color="#ef6c00" />
            <MiniStat label="Need mapping" value={result.unresolved} color={result.unresolved ? '#c62828' : '#90a4ae'} />
            <MiniStat label="Vouchers" value={result.vouchers} color="#6a1b9a"
              sub={result.vouchers ? `${dateStr(result.voucherFrom)} – ${dateStr(result.voucherTo)}${result.alreadyImported ? ` · ${result.alreadyImported} already imported` : ''}` : 'none in this file'} />
          </StatGrid>
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
              <Typography fontWeight={700}>Ledger mapping</Typography>
              <Box sx={{ flex: 1 }} />
              {[['ALL', 'All'], ['ATTN', 'New / needs mapping'], ['UNIT', 'Members'], ['NAME', 'Matched']].map(([k, l]) => (
                <Chip key={k} label={l} color={filter === k ? 'primary' : 'default'} onClick={() => setFilter(k)} />
              ))}
              <SearchField value={search} onChange={setSearch} placeholder="Find ledger" />
            </Stack>
            <DataTable rows={shown.map((l, i) => ({ ...l, id: i }))} dense pageSize={20} accent={(l) => ACTION[l.action]?.color ?? '#90a4ae'}
              columns={[
                { key: 'name', label: 'Tally ledger', render: (l) => <Box><Typography variant="body2" fontWeight={600}>{l.name}</Typography><Typography variant="caption" color="text.secondary">{l.group ?? 'no group'}{l.primary && l.primary !== l.group ? ` → ${l.primary}` : ''}</Typography></Box> },
                { key: 'opening', label: 'Opening', align: 'right', render: (l) => (Number(l.opening) ? `${money(Math.abs(l.opening))} ${Number(l.opening) > 0 ? 'Dr' : 'Cr'}` : '—') },
                { key: 'action', label: 'Result', render: (l) => <Chip size="small" label={ACTION[l.action]?.label ?? l.action} sx={{ bgcolor: alpha(ACTION[l.action]?.color ?? '#90a4ae', 0.12), color: ACTION[l.action]?.color, fontWeight: 700 }} /> },
                { key: 'account', label: 'Posts to', render: (l) => (
                  <TextField select size="small" value={mapping[l.name] ?? 'AUTO'} sx={{ minWidth: 260 }} onChange={(e) => setMapping({ ...mapping, [l.name]: e.target.value })}
                    error={l.action === 'UNKNOWN' && !mapping[l.name]}>
                    <MenuItem value="AUTO">{l.account ? `Auto: ${l.account}` : l.action === 'NEW' ? `Auto: new ledger (${l.type?.toLowerCase()})` : 'Pick an account…'}</MenuItem>
                    {l.action !== 'NEW' && l.primary && <MenuItem value="NEW">Create as a new ledger</MenuItem>}
                    {accOptions.map((a) => <MenuItem key={a.id} value={String(a.id)}>{a.code} · {a.name}</MenuItem>)}
                  </TextField>) },
              ]} />
            <Typography variant="caption" color="text.secondary">After changing a mapping, click <b>Refresh preview</b>.</Typography>
          </Paper>
          {!result.committed && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
              <Stack spacing={1.5}>
                <Typography fontWeight={700}>What to import</Typography>
                <FormControlLabel control={<Checkbox checked={importOpening} onChange={(e) => setImportOpening(e.target.checked)} />}
                  label={`Opening balances of the ledgers (Dr ${money(result.openingDebit)} · Cr ${money(result.openingCredit)})`} />
                {importOpening && <TextField size="small" type="date" label="Opening balances as on (start of the books in Tally)" value={openingDate}
                  onChange={(e) => setOpeningDate(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ maxWidth: 360 }} />}
                <FormControlLabel control={<Checkbox checked={importVouchers} onChange={(e) => setImportVouchers(e.target.checked)} disabled={!result.vouchers} />}
                  label={`Vouchers (${result.vouchers}) — ${Object.entries(result.voucherTypes ?? {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`} />
                <Alert severity="warning">
                  Members' balances: if you import member ledgers here, record their head-wise dues under <b>Opening balances</b> with
                  “ledger balance already imported” ticked, so the dues are not counted twice. Any difference in Tally's opening balances goes to
                  <b> 3900 Opening Balance Adjustment</b>. The balance sheet shows it until it is cleared.
                </Alert>
                <Box><Button variant="contained" disabled={!!result.unresolved || run.isPending || (importOpening && !openingDate) || (!importOpening && !importVouchers)}
                  onClick={() => { if (window.confirm('Import into the accounts now?')) run.mutate(true); }}>Import into accounts</Button></Box>
              </Stack>
            </Paper>
          )}
          {result.committed && <Alert severity="success">Imported: {result.accountsCreated} new ledgers, {result.vouchersPosted} vouchers{result.vouchersSkipped ? `, ${result.vouchersSkipped} skipped (already imported)` : ''}{result.openingPosted ? ', opening balances posted' : ''}. Check Reports → Balance sheet.</Alert>}
        </>
      )}
    </Stack>
  );
}
