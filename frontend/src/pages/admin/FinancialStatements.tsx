import { Alert, Box, Button, GlobalStyles, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import { useQuery } from '@tanstack/react-query';
import { Fragment, ReactNode, useRef, useState } from 'react';
import { api, dateStr, Row } from '../../api';

/** Indian number format, 2 decimals, negatives in brackets, blank for zero. */
const amt = (v: unknown) => {
  const n = Number(v ?? 0);
  if (!n) return '';
  const s = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};

const PRINT = {
  '@media print': {
    '@page': { size: 'A4 portrait', margin: '10mm' },
    '.fs-doc': { boxShadow: 'none !important', border: '0 !important', padding: '0 !important' },
    '.fs-doc table': { fontSize: '10.5px' },
    '.fs-break': { breakBefore: 'page' },
  },
};

const T = {
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 },
  th: { borderTop: '1.5px solid #333', borderBottom: '1.5px solid #333', padding: '6px 8px', textAlign: 'left' as const, fontWeight: 700, whiteSpace: 'nowrap' as const },
  td: { padding: '3px 8px', verticalAlign: 'top' as const },
  num: { padding: '3px 8px', textAlign: 'right' as const, whiteSpace: 'nowrap' as const, fontVariantNumeric: 'tabular-nums' as const },
  total: { borderTop: '1.5px solid #333', borderBottom: '3px double #333', fontWeight: 800 },
};

function Heading({ society, title }: { society?: Row; title: string }) {
  return (
    <Box sx={{ textAlign: 'center', mb: 2 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 17, textTransform: 'uppercase' }}>{society?.name}</Typography>
      {society?.registration_no && <Typography variant="body2">Registration No. {society.registration_no}</Typography>}
      {society?.address && <Typography variant="body2">{[society.address, society.city, society.pincode].filter(Boolean).join(', ')}</Typography>}
      <Typography sx={{ fontWeight: 800, mt: 1, textDecoration: 'underline' }}>{title}</Typography>
    </Box>
  );
}

function Toolbar({ children, docRef, file }: { children: ReactNode; docRef: React.RefObject<HTMLDivElement>; file: string }) {
  const excel = () => {
    if (!docRef.current) return;
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>td,th{font-family:Arial;font-size:11pt} .n{mso-number-format:"#,##0.00"}</style></head><body>${docRef.current.innerHTML}</body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'application/vnd.ms-excel' }));
    a.download = `${file}.xls`;
    a.click();
  };
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }} className="no-print">
      {children}
      <Box sx={{ flex: 1 }} />
      <Button variant="outlined" startIcon={<GridOnRoundedIcon />} onClick={excel}>Excel</Button>
      <Button variant="contained" startIcon={<PrintRoundedIcon />} onClick={() => window.print()}>Print / PDF</Button>
    </Stack>
  );
}

// ================================================================ balance sheet
export function BalanceSheet() {
  const [asOn, setAsOn] = useState(new Date().toISOString().slice(0, 10));
  const [format, setFormat] = useState<'H' | 'V'>('H');
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['balance-sheet', asOn], queryFn: () => api.get<Row>('/admin/reports/balance-sheet', { params: { asOn } }).then((r) => r.data) });
  const d = q.data;
  return (
    <>
      <GlobalStyles styles={PRINT} />
      <Toolbar docRef={ref} file={`Balance Sheet ${asOn}`}>
        <TextField size="small" type="date" label="As on" value={asOn} onChange={(e) => setAsOn(e.target.value)} InputLabelProps={{ shrink: true }} />
        <ToggleButtonGroup size="small" exclusive value={format} onChange={(_, v) => v && setFormat(v)}>
          <ToggleButton value="H">Two-column (current format)</ToggleButton>
          <ToggleButton value="V">Vertical with schedules</ToggleButton>
        </ToggleButtonGroup>
      </Toolbar>
      {d && Math.abs(Number(d.difference)) > 0.005 && <Alert severity="error" sx={{ mb: 2 }} className="no-print">Assets and liabilities differ by {amt(d.difference)}. Check the trial balance.</Alert>}
      {d && (d.sections as Row[]).some((s) => (s.lines as Row[]).some((l) => l.warning)) && (
        <Alert severity="warning" sx={{ mb: 2 }} className="no-print">
          “Opening balance difference” is the balance of 3900 Opening Balance Adjustment. Once the opening balances of all ledgers (from Tally) and members are in,
          it should be zero. If it isn't, something is missing or entered twice.
        </Alert>
      )}
      <Paper ref={ref} variant="outlined" className="fs-doc" sx={{ p: { xs: 2, md: 4 }, borderRadius: 3, overflowX: 'auto' }}>
        {d && (format === 'H' ? <BsHorizontal d={d} /> : <BsVertical d={d} />)}
      </Paper>
    </>
  );
}

function BsHorizontal({ d }: { d: Row }) {
  const side = (s: string) => {
    const rows: { prev?: unknown; label: ReactNode; cur?: unknown; bold?: boolean; indent?: boolean }[] = [];
    (d.sections as Row[]).filter((x) => x.side === s).forEach((x) => {
      rows.push({ label: <>{x.title.toUpperCase()}{x.key === 'FIXED' || x.key === 'MEMBERS' ? <i style={{ fontWeight: 400 }}> (Schedule {x.schedule})</i> : null}</>, prev: x.prev, cur: x.cur, bold: true });
      (x.lines as Row[]).forEach((l) => rows.push({ label: l.name, prev: l.prev, cur: l.cur, indent: true }));
    });
    return rows;
  };
  const L = side('L'), A = side('A');
  const n = Math.max(L.length, A.length);
  const cell = (r: (typeof L)[number] | undefined, k: 'prev' | 'cur') => (
    <td className="n" style={{ ...T.num, fontWeight: r?.bold ? 700 : 400, color: r?.bold ? undefined : '#333' }}>{r ? amt(r[k]) : ''}</td>
  );
  const label = (r: (typeof L)[number] | undefined) => <td style={{ ...T.td, fontWeight: r?.bold ? 700 : 400, paddingLeft: r?.indent ? 20 : 8 }}>{r?.label}</td>;
  return (
    <>
      <Heading society={d.society} title={`BALANCE SHEET AS ON ${dateStr(d.asOn).toUpperCase()}`} />
      <table style={T.table}>
        <thead><tr>
          <th style={{ ...T.th, textAlign: 'right' }}>{d.prevFy}</th><th style={T.th}>LIABILITIES</th><th style={{ ...T.th, textAlign: 'right', borderRight: '1px solid #999' }}>{d.fy}</th>
          <th style={{ ...T.th, textAlign: 'right' }}>{d.prevFy}</th><th style={T.th}>ASSETS</th><th style={{ ...T.th, textAlign: 'right' }}>{d.fy}</th>
        </tr></thead>
        <tbody>
          {Array.from({ length: n }).map((_, i) => (
            <tr key={i}>
              {cell(L[i], 'prev')}{label(L[i])}<td className="n" style={{ ...T.num, fontWeight: L[i]?.bold ? 700 : 400, borderRight: '1px solid #999' }}>{L[i] ? amt(L[i].cur) : ''}</td>
              {cell(A[i], 'prev')}{label(A[i])}{cell(A[i], 'cur')}
            </tr>
          ))}
          <tr>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(d.totals.liabPrev)}</td><td style={{ ...T.td, ...T.total }}>TOTAL</td>
            <td className="n" style={{ ...T.num, ...T.total, borderRight: '1px solid #999' }}>{amt(d.totals.liabCur)}</td>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(d.totals.assetPrev)}</td><td style={{ ...T.td, ...T.total }}>TOTAL</td>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(d.totals.assetCur)}</td>
          </tr>
        </tbody>
      </table>
      <Signatures />
      <Schedules d={d} only={['FIXED', 'MEMBERS']} />
    </>
  );
}

function BsVertical({ d }: { d: Row }) {
  const part = (side: string, title: string, total: unknown, prev: unknown) => (
    <>
      <tr><td colSpan={4} style={{ ...T.td, fontWeight: 800, paddingTop: 12 }}>{title}</td></tr>
      {(d.sections as Row[]).filter((x) => x.side === side).map((x) => (
        <tr key={x.key}><td style={{ ...T.td, paddingLeft: 20 }}>{x.title}</td><td style={{ ...T.td, textAlign: 'center' }}>{x.schedule}</td>
          <td className="n" style={T.num}>{amt(x.cur)}</td><td className="n" style={T.num}>{amt(x.prev)}</td></tr>
      ))}
      <tr><td style={{ ...T.td, ...T.total }}>Total</td><td style={T.total} /><td className="n" style={{ ...T.num, ...T.total }}>{amt(total)}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(prev)}</td></tr>
    </>
  );
  return (
    <>
      <Heading society={d.society} title={`BALANCE SHEET AS AT ${dateStr(d.asOn).toUpperCase()}`} />
      <table style={T.table}>
        <thead><tr><th style={T.th}>Particulars</th><th style={{ ...T.th, textAlign: 'center' }}>Schedule</th>
          <th style={{ ...T.th, textAlign: 'right' }}>As at {dateStr(d.asOn)}</th><th style={{ ...T.th, textAlign: 'right' }}>As at {dateStr(d.prevAsOn)}</th></tr></thead>
        <tbody>
          {part('L', 'I. SOURCES OF FUNDS (Capital, funds & liabilities)', d.totals.liabCur, d.totals.liabPrev)}
          {part('A', 'II. APPLICATION OF FUNDS (Assets)', d.totals.assetCur, d.totals.assetPrev)}
        </tbody>
      </table>
      <Signatures />
      <Schedules d={d} />
    </>
  );
}

function Schedules({ d, only }: { d: Row; only?: string[] }) {
  const secs = (d.sections as Row[]).filter((s) => !only || only.includes(s.key));
  if (!secs.length) return null;
  return (
    <Box className="fs-break" sx={{ mt: 5 }}>
      <Typography sx={{ fontWeight: 800, textAlign: 'center', mb: 2, textDecoration: 'underline' }}>SCHEDULES FORMING PART OF THE BALANCE SHEET AS ON {dateStr(d.asOn).toUpperCase()}</Typography>
      {secs.map((s) => (
        <Box key={s.key} sx={{ mb: 3, breakInside: 'avoid' }}>
          <Typography sx={{ fontWeight: 800, mb: 0.5 }}>Schedule {s.schedule} — {s.title}</Typography>
          {s.key === 'FIXED' ? <FixedSchedule rows={d.fixedAssets as Row[]} d={d} />
            : s.key === 'MEMBERS' ? <MemberSchedule rows={d.members as Row[]} d={d} />
              : (
                <table style={T.table}>
                  <thead><tr><th style={T.th}>Particulars</th><th style={{ ...T.th, textAlign: 'right' }}>{dateStr(d.asOn)}</th><th style={{ ...T.th, textAlign: 'right' }}>{dateStr(d.prevAsOn)}</th></tr></thead>
                  <tbody>
                    {(s.lines as Row[]).map((l, i) => <tr key={i}><td style={T.td}>{l.name}</td><td className="n" style={T.num}>{amt(l.cur)}</td><td className="n" style={T.num}>{amt(l.prev)}</td></tr>)}
                    <tr><td style={{ ...T.td, ...T.total }}>Total</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(s.cur)}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(s.prev)}</td></tr>
                  </tbody>
                </table>
              )}
        </Box>
      ))}
    </Box>
  );
}

function FixedSchedule({ rows, d }: { rows: Row[]; d: Row }) {
  const sum = (k: string) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  return (
    <table style={T.table}>
      <thead><tr>
        <th style={T.th}>Asset</th><th style={{ ...T.th, textAlign: 'right' }}>As on {dateStr(d.prevAsOn)}</th><th style={{ ...T.th, textAlign: 'right' }}>Additions</th>
        <th style={{ ...T.th, textAlign: 'right' }}>Deductions / depreciation</th><th style={{ ...T.th, textAlign: 'right' }}>As on {dateStr(d.asOn)}</th>
      </tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}><td style={T.td}>{r.name}</td><td className="n" style={T.num}>{amt(r.opening)}</td><td className="n" style={T.num}>{amt(r.additions)}</td>
          <td className="n" style={T.num}>{amt(r.deductions)}</td><td className="n" style={T.num}>{amt(r.closing)}</td></tr>)}
        <tr><td style={{ ...T.td, ...T.total }}>Total</td>{['opening', 'additions', 'deductions', 'closing'].map((k) => <td key={k} className="n" style={{ ...T.num, ...T.total }}>{amt(sum(k))}</td>)}</tr>
      </tbody>
    </table>
  );
}

function MemberSchedule({ rows, d }: { rows: Row[]; d: Row }) {
  const dues = rows.filter((r) => Number(r.cur) > 0), adv = rows.filter((r) => Number(r.cur) < 0);
  const sum = (rs: Row[], k: string) => rs.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const block = (title: string, rs: Row[], sign: number) => (
    <>
      <tr><td colSpan={4} style={{ ...T.td, fontWeight: 700, paddingTop: 8 }}>{title} ({rs.length})</td></tr>
      {rs.map((r, i) => <tr key={i}><td style={T.td}>{r.unit}</td><td style={T.td}>{r.owner}</td><td className="n" style={T.num}>{amt(sign * Number(r.cur))}</td><td className="n" style={T.num}>{amt(sign * Number(r.prev))}</td></tr>)}
      <tr><td colSpan={2} style={{ ...T.td, ...T.total }}>Total</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(sign * sum(rs, 'cur'))}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(sign * sum(rs, 'prev'))}</td></tr>
    </>
  );
  return (
    <table style={T.table}>
      <thead><tr><th style={T.th}>Unit</th><th style={T.th}>Member</th><th style={{ ...T.th, textAlign: 'right' }}>{dateStr(d.asOn)}</th><th style={{ ...T.th, textAlign: 'right' }}>{dateStr(d.prevAsOn)}</th></tr></thead>
      <tbody>
        {block('Receivable from members (dues)', dues, 1)}
        {adv.length > 0 && block('Advance from members', adv, -1)}
      </tbody>
    </table>
  );
}

function Signatures() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 6, px: 2, fontWeight: 700, fontSize: 13 }}>
      <span>Chairman</span><span>Secretary</span><span>Treasurer</span>
    </Box>
  );
}

// ================================================================ income & expenditure
export function IncomeExpenditure() {
  const t = new Date();
  const [from, setFrom] = useState(`${t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1}-04-01`);
  const [to, setTo] = useState(t.toISOString().slice(0, 10));
  const [format, setFormat] = useState<'H' | 'V'>('H');
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['income-expenditure', from, to], queryFn: () => api.get<Row>('/admin/reports/income-expenditure', { params: { from, to } }).then((r) => r.data) });
  const d = q.data;
  return (
    <>
      <GlobalStyles styles={PRINT} />
      <Toolbar docRef={ref} file={`Income and Expenditure ${from} to ${to}`}>
        <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <ToggleButtonGroup size="small" exclusive value={format} onChange={(_, v) => v && setFormat(v)}>
          <ToggleButton value="H">Two-column (current format)</ToggleButton>
          <ToggleButton value="V">Vertical with groups</ToggleButton>
        </ToggleButtonGroup>
      </Toolbar>
      <Paper ref={ref} variant="outlined" className="fs-doc" sx={{ p: { xs: 2, md: 4 }, borderRadius: 3, overflowX: 'auto' }}>
        {d && (format === 'H' ? <IeHorizontal d={d} /> : <IeVertical d={d} />)}
      </Paper>
    </>
  );
}

function IeHorizontal({ d }: { d: Row }) {
  const rows = (groups: Row[], prefix: string) => {
    const out: { prev?: unknown; label: ReactNode; cur?: unknown; bold?: boolean }[] = [];
    groups.forEach((g) => {
      out.push({ label: g.title, prev: g.prev, cur: g.cur, bold: true });
      (g.lines as Row[]).forEach((l, i) => out.push({ label: <span style={{ paddingLeft: 12 }}>{i === 0 ? prefix : '"'} {l.name}</span>, prev: l.prev, cur: l.cur }));
    });
    return out;
  };
  const E = rows(d.expense, 'To'), I = rows(d.income, 'By');
  const sur = Number(d.surplusCur), surP = Number(d.surplusPrev);
  if (sur >= 0 || surP >= 0) E.push({ label: `To surplus for the period (transferred to balance sheet)`, prev: surP > 0 ? surP : 0, cur: sur > 0 ? sur : 0, bold: true });
  if (sur < 0 || surP < 0) I.push({ label: `By deficit for the period (transferred to balance sheet)`, prev: surP < 0 ? -surP : 0, cur: sur < 0 ? -sur : 0, bold: true });
  const n = Math.max(E.length, I.length);
  const totE = Number(d.totals.expenseCur) + Math.max(sur, 0), totI = Number(d.totals.incomeCur) + Math.max(-sur, 0);
  const totEP = Number(d.totals.expensePrev) + Math.max(surP, 0), totIP = Number(d.totals.incomePrev) + Math.max(-surP, 0);
  const c = (r: (typeof E)[number] | undefined, k: 'prev' | 'cur', extra = {}) => <td className="n" style={{ ...T.num, fontWeight: r?.bold ? 700 : 400, ...extra }}>{r ? amt(r[k]) : ''}</td>;
  const l = (r: (typeof E)[number] | undefined) => <td style={{ ...T.td, fontWeight: r?.bold ? 700 : 400 }}>{r?.label}</td>;
  return (
    <>
      <Heading society={d.society} title={`INCOME & EXPENDITURE ACCOUNT FOR THE PERIOD ${dateStr(d.from).toUpperCase()} TO ${dateStr(d.to).toUpperCase()}`} />
      <table style={T.table}>
        <thead><tr>
          <th style={{ ...T.th, textAlign: 'right' }}>{d.prevFy}</th><th style={T.th}>EXPENDITURE</th><th style={{ ...T.th, textAlign: 'right', borderRight: '1px solid #999' }}>{d.fy}</th>
          <th style={{ ...T.th, textAlign: 'right' }}>{d.prevFy}</th><th style={T.th}>INCOME</th><th style={{ ...T.th, textAlign: 'right' }}>{d.fy}</th>
        </tr></thead>
        <tbody>
          {Array.from({ length: n }).map((_, i) => (
            <tr key={i}>{c(E[i], 'prev')}{l(E[i])}{c(E[i], 'cur', { borderRight: '1px solid #999' })}{c(I[i], 'prev')}{l(I[i])}{c(I[i], 'cur')}</tr>
          ))}
          <tr>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(totEP)}</td><td style={{ ...T.td, ...T.total }}>TOTAL</td><td className="n" style={{ ...T.num, ...T.total, borderRight: '1px solid #999' }}>{amt(totE)}</td>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(totIP)}</td><td style={{ ...T.td, ...T.total }}>TOTAL</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(totI)}</td>
          </tr>
        </tbody>
      </table>
      <Signatures />
    </>
  );
}

function IeVertical({ d }: { d: Row }) {
  const block = (title: string, groups: Row[], total: unknown, prev: unknown) => (
    <>
      <tr><td colSpan={3} style={{ ...T.td, fontWeight: 800, paddingTop: 12 }}>{title}</td></tr>
      {groups.map((g) => (
        <Fragment key={g.title}>
          <tr><td style={{ ...T.td, fontWeight: 700, paddingLeft: 14 }}>{g.title}</td><td className="n" style={{ ...T.num, fontWeight: 700 }}>{amt(g.cur)}</td><td className="n" style={{ ...T.num, fontWeight: 700 }}>{amt(g.prev)}</td></tr>
          {(g.lines as Row[]).map((l, i) => <tr key={`${g.title}${i}`}><td style={{ ...T.td, paddingLeft: 30 }}>{l.name}</td><td className="n" style={{ ...T.num, color: '#444' }}>{amt(l.cur)}</td><td className="n" style={{ ...T.num, color: '#444' }}>{amt(l.prev)}</td></tr>)}
        </Fragment>
      ))}
      <tr><td style={{ ...T.td, ...T.total }}>Total {title.toLowerCase().replace(/^[a-z]\. /, '')}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(total)}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(prev)}</td></tr>
    </>
  );
  return (
    <>
      <Heading society={d.society} title={`INCOME & EXPENDITURE ACCOUNT FOR THE PERIOD ${dateStr(d.from).toUpperCase()} TO ${dateStr(d.to).toUpperCase()}`} />
      <table style={T.table}>
        <thead><tr><th style={T.th}>Particulars</th><th style={{ ...T.th, textAlign: 'right' }}>{d.fy} ({dateStr(d.from)} – {dateStr(d.to)})</th><th style={{ ...T.th, textAlign: 'right' }}>{d.prevFy}</th></tr></thead>
        <tbody>
          {block('A. INCOME', d.income, d.totals.incomeCur, d.totals.incomePrev)}
          {block('B. EXPENDITURE', d.expense, d.totals.expenseCur, d.totals.expensePrev)}
          <tr><td style={{ ...T.td, ...T.total }}>{Number(d.surplusCur) >= 0 ? 'Surplus' : 'Deficit'} for the period (A − B)</td>
            <td className="n" style={{ ...T.num, ...T.total }}>{amt(d.surplusCur)}</td><td className="n" style={{ ...T.num, ...T.total }}>{amt(d.surplusPrev)}</td></tr>
        </tbody>
      </table>
      <Signatures />
    </>
  );
}
