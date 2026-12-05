import { Alert, Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateStr, errMsg, money, Row, today } from '../../../api';
import { FormDialog, useToast } from '../../../components/common';
import DataTable from '../../../components/DataTable';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, NameAvatar, StatGrid, StatusPill, STATUS_COLORS, sum } from '../../../components/ui';
import { Hint, Panel, parseItems, useBanks, useIncomeAccounts, usePerms, useRefresh } from './shared';

const C = '#c2185b';

// ================================================================ items
export function NonMemberItems() {
  const toast = useToast();
  const refresh = useRefresh();
  const { committee } = usePerms();
  const accounts = useIncomeAccounts();
  const q = useQuery({ queryKey: ['nm-items'], queryFn: () => api.get<Row[]>('/admin/billing/non-member/items').then((r) => r.data) });
  const empty = { id: 0, name: '', rate: '', unitLabel: '', incomeAccountId: '', gstRate: '18', hsnSac: '997212', active: true };
  const [f, setF] = useState<typeof empty | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f!.name, rate: Number(f!.rate), unitLabel: f!.unitLabel, incomeAccountId: Number(f!.incomeAccountId), gstRate: Number(f!.gstRate || 0), hsnSac: f!.hsnSac, active: f!.active };
      return f!.id ? api.put(`/admin/billing/non-member/items/${f!.id}`, body) : api.post('/admin/billing/non-member/items', body);
    },
    onSuccess: () => { toast.ok('Item saved'); setF(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      <Hint icon={<InfoOutlinedIcon fontSize="small" />} color={C}>
        Items you bill to outsiders: clubhouse / hall hire, mobile-tower rent, hoardings, film shoots, guest parking. Each item has a default rate, GST and the income head it posts to.
      </Hint>
      <Panel title="Non-member items" actions={committee && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setF({ ...empty })}>New item</Button>}>
        <DataTable rows={q.data} empty="No items yet." accent={(i) => (i.is_active ? C : '#bdbdbd')}
          onRowClick={committee ? (i) => setF({ id: i.id, name: i.name, rate: String(Number(i.rate)), unitLabel: i.unit_label ?? '', incomeAccountId: String(i.income_account_id), gstRate: String(Number(i.gst_rate ?? 0)), hsnSac: i.hsn_sac ?? '', active: i.is_active }) : undefined}
          columns={[
            { key: 'name', label: 'Item', render: (i) => <Typography variant="body2" fontWeight={700}>{i.name}</Typography> },
            { key: 'rate', label: 'Rate', align: 'right', render: (i) => <span><b>{money(i.rate)}</b>{i.unit_label && <Typography component="span" variant="caption" color="text.secondary"> / {i.unit_label}</Typography>}</span> },
            { key: 'gst_rate', label: 'GST', align: 'right', hide: 'sm', render: (i) => (Number(i.gst_rate) ? `${Number(i.gst_rate)}%` : '—') },
            { key: 'account_name', label: 'Posts to', hide: 'md' },
            { key: 'is_active', label: '', render: (i) => <StatusPill status={i.is_active ? 'APPROVED' : 'ENDED'} label={i.is_active ? 'Active' : 'Inactive'} /> },
          ]} />
      </Panel>
      {f && (
        <FormDialog open title={f.id ? `Edit — ${f.name}` : 'New non-member item'} onClose={() => setF(null)} onSubmit={() => save.mutate()} busy={save.isPending}>
          <TextField label="Name (e.g. Clubhouse hire)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          <Stack direction="row" spacing={2}>
            <TextField fullWidth label="Default rate (₹)" type="number" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} required />
            <TextField fullWidth label="Per (day, month, sq ft …)" value={f.unitLabel} onChange={(e) => setF({ ...f, unitLabel: e.target.value })} />
          </Stack>
          <TextField select label="Income account" value={f.incomeAccountId} onChange={(e) => setF({ ...f, incomeAccountId: e.target.value })} required>
            {(accounts.data ?? []).map((a) => <MenuItem key={a.id} value={String(a.id)}>{a.name}</MenuItem>)}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField fullWidth label="GST %" type="number" value={f.gstRate} onChange={(e) => setF({ ...f, gstRate: e.target.value })} />
            <TextField fullWidth label="HSN / SAC" value={f.hsnSac} onChange={(e) => setF({ ...f, hsnSac: e.target.value })} />
          </Stack>
          <FormControlLabel control={<Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label="Active" />
        </FormDialog>
      )}
    </>
  );
}

// ================================================================ billing (parties, bills, receipts)
export function NonMemberBilling() {
  const toast = useToast();
  const refresh = useRefresh();
  const { canWrite } = usePerms();
  const accounts = useIncomeAccounts();
  const banks = useBanks();
  const parties = useQuery({ queryKey: ['nm-parties'], queryFn: () => api.get<Row[]>('/admin/billing/non-member/parties').then((r) => r.data) });
  const items = useQuery({ queryKey: ['nm-items'], queryFn: () => api.get<Row[]>('/admin/billing/non-member/items').then((r) => r.data) });
  const bills = useQuery({ queryKey: ['nm-bills'], queryFn: () => api.get<Row[]>('/admin/billing/non-member/bills').then((r) => r.data) });
  const [tab, setTab] = useState('BILLS');
  const [party, setParty] = useState<Row | null>(null);
  const [bill, setBill] = useState<Row | null>(null);
  const [sel, setSel] = useState<Row | null>(null);
  const [rec, setRec] = useState<Row | null>(null);
  const savePartyM = useMutation({
    mutationFn: () => {
      const body = { name: party!.name, phone: party!.phone, email: party!.email, gstin: party!.gstin, address: party!.address, active: party!.is_active ?? true };
      return party!.id ? api.put(`/admin/billing/non-member/parties/${party!.id}`, body) : api.post('/admin/billing/non-member/parties', body);
    },
    onSuccess: () => { toast.ok('Party saved'); setParty(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const saveBill = useMutation({
    mutationFn: () => api.post('/admin/billing/non-member/bills', {
      partyId: Number(bill!.partyId), billDate: bill!.billDate, dueDate: bill!.dueDate, remarks: bill!.remarks || null,
      items: (bill!.lines as Row[]).filter((l) => l.description && l.rate).map((l) => ({
        itemId: l.itemId ? Number(l.itemId) : null, description: l.description, quantity: Number(l.quantity || 1), rate: Number(l.rate), gstRate: Number(l.gstRate || 0),
        incomeAccountId: l.incomeAccountId ? Number(l.incomeAccountId) : null,
      })),
    }),
    onSuccess: () => { toast.ok('Bill created'); setBill(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const saveRec = useMutation({
    mutationFn: () => api.post(`/admin/billing/non-member/bills/${rec!.billId}/receipts`, { date: rec!.date, amount: Number(rec!.amount), mode: rec!.mode, reference: rec!.reference || null, bankAccountId: rec!.bankAccountId ? Number(rec!.bankAccountId) : null }),
    onSuccess: () => { toast.ok('Receipt recorded'); setRec(null); setSel(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const allBills = bills.data ?? [];
  const newLine = () => ({ itemId: '', description: '', quantity: '1', rate: '', gstRate: '18', incomeAccountId: '' });
  const lineTotal = (l: Row) => Number(l.quantity || 1) * Number(l.rate || 0) * (1 + Number(l.gstRate || 0) / 100);
  const setLine = (i: number, patch: Row) => setBill({ ...bill!, lines: (bill!.lines as Row[]).map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  return (
    <>
      <StatGrid>
        <MiniStat label="Billed" value={money(sum(allBills, 'total'))} sub={`${allBills.length} bills`} color={C} />
        <MiniStat label="Received" value={money(sum(allBills, 'paid_amount'))} color="#2e7d32" />
        <MiniStat label="Outstanding" value={money(sum(allBills.filter((b) => b.status !== 'CANCELLED'), 'balance'))} color="#ef6c00" />
        <MiniStat label="Parties" value={parties.data?.length ?? 0} color="#5e35b1" onClick={() => setTab('PARTIES')} active={tab === 'PARTIES'} />
      </StatGrid>
      <Panel title={<FilterChips value={tab} onChange={setTab} options={[{ value: 'BILLS', label: 'Bills', count: allBills.length }, { value: 'PARTIES', label: 'Parties', count: parties.data?.length }]} />}
        actions={canWrite && <>
          <Button variant="outlined" onClick={() => setParty({ name: '', phone: '', email: '', gstin: '', address: '' })}>New party</Button>
          <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!parties.data?.length}
            onClick={() => setBill({ partyId: '', billDate: today(), dueDate: today(), remarks: '', lines: [newLine()] })}>New bill</Button>
        </>}>
        {!parties.data?.length && <Alert severity="info" sx={{ mb: 2 }}>Add a party (the outsider you bill — e.g. a telecom company, an event organiser) before creating a bill.</Alert>}
        {tab === 'BILLS' ? (
          <DataTable rows={bills.data} onRowClick={setSel} pageSize={25} empty="No non-member bills yet." accent={(b) => STATUS_COLORS[b.status]}
            footer={{ bill_no: `${allBills.length} bills`, total: money(sum(allBills, 'total')), balance: money(sum(allBills, 'balance')) }}
            columns={[
              { key: 'bill_no', label: 'Bill', render: (b) => <Box><Typography variant="body2" fontWeight={700}>{b.bill_no}</Typography><Typography variant="caption" color="text.secondary">{dateStr(b.bill_date)}</Typography></Box> },
              { key: 'party_name', label: 'Party', render: (b) => <b>{b.party_name}</b> },
              { key: 'total', label: 'Amount', align: 'right', render: (b) => money(b.total) },
              { key: 'balance', label: 'Balance', align: 'right', hide: 'sm', render: (b) => (Number(b.balance) > 0 ? <Typography variant="body2" color="warning.dark" fontWeight={700}>{money(b.balance)}</Typography> : '—') },
              { key: 'status', label: 'Status', render: (b) => <StatusPill status={b.status} /> },
            ]} />
        ) : (
          <DataTable rows={parties.data} onRowClick={canWrite ? (p) => setParty({ ...p }) : undefined} empty="No parties."
            columns={[
              { key: 'name', label: 'Party', render: (p) => <Stack direction="row" spacing={1.25} alignItems="center"><NameAvatar name={p.name} size={30} /><Typography variant="body2" fontWeight={700}>{p.name}</Typography></Stack> },
              { key: 'phone', label: 'Phone', hide: 'sm' },
              { key: 'email', label: 'E-mail', hide: 'md' },
              { key: 'gstin', label: 'GSTIN', hide: 'md' },
              { key: 'bill_count', label: 'Bills', align: 'right' },
              { key: 'due', label: 'Due', align: 'right', render: (p) => (Number(p.due) ? <b>{money(p.due)}</b> : '—') },
            ]} />
        )}
      </Panel>

      <DetailDrawer open={!!sel} onClose={() => setSel(null)} title={sel?.bill_no} subtitle={sel ? `${sel.party_name} · ${dateStr(sel.bill_date)}` : ''}
        chips={sel && <StatusPill status={sel.status} />}
        actions={sel && canWrite && Number(sel.balance) > 0 && <Button variant="contained" onClick={() => setRec({ billId: sel.id, date: today(), amount: String(Number(sel.balance)), mode: 'NEFT', reference: '', bankAccountId: '' })}>Record receipt</Button>}>
        {sel && <>
          <DrawerSection title="Items">
            {parseItems(sel.items_json).map((x, i) => (
              <Stack key={i} direction="row" justifyContent="space-between" sx={{ py: 1, borderBottom: '1px dashed', borderColor: 'divider' }}>
                <Box><Typography variant="body2" fontWeight={600}>{x.description}</Typography><Typography variant="caption" color="text.secondary">{Number(x.quantity ?? 1)} × {money(x.rate)}{Number(x.gst_rate) ? ` + ${Number(x.gst_rate)}% GST` : ''}</Typography></Box>
                <Typography variant="body2" fontWeight={700}>{money(x.amount)}</Typography>
              </Stack>
            ))}
          </DrawerSection>
          <DrawerSection title="Totals">
            <KV label="Charges" value={money(sel.subtotal)} />
            <KV label="GST" value={money(Number(sel.cgst) + Number(sel.sgst))} />
            <KV label="Total" value={money(sel.total)} />
            <KV label="Received" value={money(sel.paid_amount)} />
            <KV label="Balance" value={money(sel.balance)} />
            <KV label="Receipts" value={sel.receipts} />
          </DrawerSection>
          <DrawerSection title="Party">
            <KV label="Phone" value={sel.party_phone} /><KV label="E-mail" value={sel.party_email} /><KV label="GSTIN" value={sel.party_gstin} />
          </DrawerSection>
        </>}
      </DetailDrawer>

      {party && (
        <FormDialog open title={party.id ? `Edit — ${party.name}` : 'New party'} onClose={() => setParty(null)} onSubmit={() => savePartyM.mutate()} busy={savePartyM.isPending}>
          <TextField label="Name" value={party.name} onChange={(e) => setParty({ ...party, name: e.target.value })} required />
          <Stack direction="row" spacing={2}>
            <TextField fullWidth label="Phone" value={party.phone ?? ''} onChange={(e) => setParty({ ...party, phone: e.target.value })} />
            <TextField fullWidth label="E-mail" value={party.email ?? ''} onChange={(e) => setParty({ ...party, email: e.target.value })} />
          </Stack>
          <TextField label="GSTIN" value={party.gstin ?? ''} onChange={(e) => setParty({ ...party, gstin: e.target.value.toUpperCase() })} />
          <TextField label="Address" multiline minRows={2} value={party.address ?? ''} onChange={(e) => setParty({ ...party, address: e.target.value })} />
        </FormDialog>
      )}

      {bill && (
        <FormDialog open title="New non-member bill" onClose={() => setBill(null)} onSubmit={() => saveBill.mutate()} busy={saveBill.isPending} maxWidth="md" submitLabel="Create bill">
          <TextField select label="Party" value={bill.partyId} onChange={(e) => setBill({ ...bill, partyId: e.target.value })} required>
            {(parties.data ?? []).filter((p) => p.is_active !== false).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.name}</MenuItem>)}
          </TextField>
          {(bill.lines as Row[]).map((l, i) => (
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }}>
              <TextField select size="small" label="Item" value={l.itemId} sx={{ minWidth: 180 }} onChange={(e) => {
                const it = (items.data ?? []).find((x) => String(x.id) === e.target.value);
                setLine(i, it ? { itemId: e.target.value, description: it.name, rate: String(Number(it.rate)), gstRate: String(Number(it.gst_rate ?? 0)), incomeAccountId: String(it.income_account_id) } : { itemId: '' });
              }}>
                <MenuItem value="">Custom</MenuItem>
                {(items.data ?? []).filter((x) => x.is_active).map((x) => <MenuItem key={x.id} value={String(x.id)}>{x.name}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Description" value={l.description} fullWidth onChange={(e) => setLine(i, { description: e.target.value })} />
              <TextField size="small" label="Qty" type="number" value={l.quantity} sx={{ width: 80 }} onChange={(e) => setLine(i, { quantity: e.target.value })} />
              <TextField size="small" label="Rate ₹" type="number" value={l.rate} sx={{ width: 120 }} onChange={(e) => setLine(i, { rate: e.target.value })} />
              <TextField size="small" label="GST %" type="number" value={l.gstRate} sx={{ width: 85 }} onChange={(e) => setLine(i, { gstRate: e.target.value })} />
              {!l.itemId && (
                <TextField select size="small" label="Income a/c" value={l.incomeAccountId} sx={{ minWidth: 160 }} onChange={(e) => setLine(i, { incomeAccountId: e.target.value })}>
                  {(accounts.data ?? []).map((a) => <MenuItem key={a.id} value={String(a.id)}>{a.name}</MenuItem>)}
                </TextField>
              )}
              <IconButton disabled={(bill.lines as Row[]).length === 1} onClick={() => setBill({ ...bill, lines: (bill.lines as Row[]).filter((_, j) => j !== i) })}><DeleteOutlineRoundedIcon /></IconButton>
            </Stack>
          ))}
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Button startIcon={<AddRoundedIcon />} onClick={() => setBill({ ...bill, lines: [...(bill.lines as Row[]), newLine()] })}>Add line</Button>
            <Typography>Total incl. GST: <b>{money((bill.lines as Row[]).reduce((a, l) => a + lineTotal(l), 0))}</b></Typography>
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField fullWidth label="Bill date" type="date" value={bill.billDate} onChange={(e) => setBill({ ...bill, billDate: e.target.value })} InputLabelProps={{ shrink: true }} />
            <TextField fullWidth label="Due date" type="date" value={bill.dueDate} onChange={(e) => setBill({ ...bill, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField label="Remarks" value={bill.remarks} onChange={(e) => setBill({ ...bill, remarks: e.target.value })} />
        </FormDialog>
      )}

      {rec && (
        <FormDialog open title="Record receipt" onClose={() => setRec(null)} onSubmit={() => saveRec.mutate()} busy={saveRec.isPending}>
          <Stack direction="row" spacing={2}>
            <TextField fullWidth label="Amount (₹)" type="number" value={rec.amount} onChange={(e) => setRec({ ...rec, amount: e.target.value })} />
            <TextField fullWidth label="Date" type="date" value={rec.date} onChange={(e) => setRec({ ...rec, date: e.target.value })} InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField select label="Mode" value={rec.mode} onChange={(e) => setRec({ ...rec, mode: e.target.value })}>
            {['NEFT', 'UPI', 'CHEQUE', 'CASH', 'OTHER'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
          </TextField>
          {rec.mode !== 'CASH' && (
            <TextField select label="Bank account" value={rec.bankAccountId} onChange={(e) => setRec({ ...rec, bankAccountId: e.target.value })}>
              <MenuItem value="">Default bank</MenuItem>
              {(banks.data ?? []).map((b) => <MenuItem key={b.id} value={String(b.id)}>{b.display_name}</MenuItem>)}
            </TextField>
          )}
          <TextField label="Reference / UTR / cheque no" value={rec.reference} onChange={(e) => setRec({ ...rec, reference: e.target.value })} />
        </FormDialog>
      )}
    </>
  );
}
