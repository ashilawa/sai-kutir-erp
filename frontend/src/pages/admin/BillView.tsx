import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import { useQuery } from '@tanstack/react-query';
import { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, dateStr, Row } from '../../api';
import { PageHeader } from '../../components/common';
import { GrihaSetuMark, SocietyLogo } from '../../components/Brand';

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen',
  'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;

/** Indian-style amount in words: 1,23,456.50 → "One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees and Fifty Paise Only". */
export function inWords(value: unknown): string {
  const v = Math.abs(Number(value ?? 0));
  let r = Math.floor(v);
  const paise = Math.round((v - r) * 100);
  if (r === 0 && paise === 0) return 'Zero Rupees Only';
  const parts: string[] = [];
  const crore = Math.floor(r / 1e7); r %= 1e7;
  const lakh = Math.floor(r / 1e5); r %= 1e5;
  const thousand = Math.floor(r / 1e3); r %= 1e3;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (r) parts.push(three(r));
  const rupees = parts.join(' ');
  return `${rupees ? `${rupees} Rupees` : ''}${paise ? `${rupees ? ' and ' : ''}${two(paise)} Paise` : ''} Only`;
}

const inr = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (it: Row) => (Number(it.quantity) > 1 && !it.basis ? ` (${Number(it.quantity)} months)` : '');

/** Printable bill / tax invoice. Shared by the admin bill page and the member portal. */
export function BillDocument({ bill }: { bill: Row }) {
  const brand = bill.brand_color || '#3949ab';
  const items = (bill.items ?? []) as Row[];
  const cgst = Number(bill.cgst), sgst = Number(bill.sgst);
  const hasGst = cgst + sgst > 0;
  const prev = Number(bill.previous_balance ?? 0);
  const payable = Number(bill.total_payable ?? bill.total);
  const address = [bill.address, bill.city, bill.state && `${bill.state}${bill.pincode ? ` – ${bill.pincode}` : ''}`].filter(Boolean).join(', ');
  const notes = String(bill.bill_notes ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  const period = bill.period_start ? `${dateStr(bill.period_start)} to ${dateStr(bill.period_end)}` : bill.cycle_name;
  const receipt = bill.last_receipt as Row | null;
  const bank = bill.bank as Row | null;
  // Taxable / non-taxable split (shown when the society is GST-registered or GST was charged).
  const split = !!bill.gst_registered || hasGst;
  const isTaxable = (it: Row) => (it.taxable == null ? Number(it.cgst) + Number(it.sgst) > 0 : !!it.taxable);
  const taxableTotal = items.filter(isTaxable).reduce((a, it) => a + Number(it.amount), 0);
  const nonTaxableTotal = items.filter((it) => !isTaxable(it)).reduce((a, it) => a + Number(it.amount), 0);
  // One CGST and one SGST line per rate, naming the Sr. Nos. they apply to (e.g. "CGST @ 9% on Sr. No. 10, 11").
  const gstRows = Object.entries(items.reduce((acc, it, i) => {
    if (Number(it.cgst) + Number(it.sgst) <= 0) return acc;
    const k = String(Number(it.gst_rate) / 2);
    (acc[k] ??= { srs: [], cgst: 0, sgst: 0 });
    acc[k].srs.push(i + 1); acc[k].cgst += Number(it.cgst); acc[k].sgst += Number(it.sgst);
    return acc;
  }, {} as Record<string, { srs: number[]; cgst: number; sgst: number }>));
  const mentions = (re: RegExp) => notes.some((n) => re.test(n));

  const cell = { px: 1.25, py: 0.9, borderBottom: '1px solid #e6e8ef', fontSize: 13, verticalAlign: 'top' } as const;
  const head = { ...cell, fontWeight: 700, fontSize: 11.5, textTransform: 'uppercase' as const, letterSpacing: 0.4, color: '#5b6275', bgcolor: '#f5f6fa' };
  const kv = (k: string, v: ReactNode) => (
    <Box sx={{ display: 'flex', gap: 1, fontSize: 13, py: 0.25 }}>
      <Box sx={{ color: '#6b7280', minWidth: 92 }}>{k}</Box><Box sx={{ fontWeight: 600 }}>{v}</Box>
    </Box>
  );

  return (
    <Box className="bill-doc" sx={{
      bgcolor: '#fff', color: '#1f2433', maxWidth: 880, mx: 'auto', borderRadius: 3, overflow: 'hidden',
      boxShadow: '0 4px 24px rgba(20,24,40,.08)', border: '1px solid #e6e8ef',
      '@media print': { boxShadow: 'none', border: 'none', borderRadius: 0, maxWidth: '100%' },
    }}>
      {/* Header band */}
      <Box sx={{ px: 4, py: 3, color: '#fff', background: `linear-gradient(120deg, ${brand}, ${brand}cc)`, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2}>
          <Stack direction="row" spacing={2} alignItems="flex-start">
          <Box sx={{ bgcolor: '#fff', borderRadius: 2, p: 0.5, display: 'flex', flexShrink: 0 }}>
            <SocietyLogo societyId={bill.society_id} version={bill.logo_version} size={56} name={bill.society_name} />
          </Box>
          <Box>
            <Typography sx={{ fontSize: 22, fontWeight: 800, lineHeight: 1.2 }}>{bill.society_name}</Typography>
            {bill.registration_no && <Typography sx={{ fontSize: 12.5, opacity: 0.9 }}>Regn. No. {bill.registration_no}</Typography>}
            {address && <Typography sx={{ fontSize: 12.5, opacity: 0.9, maxWidth: 460 }}>{address}</Typography>}
            <Typography sx={{ fontSize: 12.5, opacity: 0.9 }}>
              {[bill.gstin && `GSTIN ${bill.gstin}`, bill.pan && `PAN ${bill.pan}`, bill.society_phone, bill.society_email].filter(Boolean).join('  ·  ')}
            </Typography>
          </Box>
          </Stack>
          <Box sx={{ textAlign: { sm: 'right' } }}>
            <Typography sx={{ fontSize: 13, letterSpacing: 2, textTransform: 'uppercase', opacity: 0.85 }}>{hasGst ? 'Tax Invoice' : 'Maintenance Bill'}</Typography>
            <Typography sx={{ fontSize: 20, fontWeight: 800 }}>{bill.bill_no}</Typography>
            <Chip size="small" label={bill.status === 'PAID' ? 'PAID' : bill.status === 'PARTIAL' ? 'PART PAID' : bill.status === 'CANCELLED' ? 'CANCELLED' : 'DUE'}
              sx={{ mt: 0.5, bgcolor: 'rgba(255,255,255,.2)', color: '#fff', fontWeight: 700 }} />
          </Box>
        </Stack>
      </Box>

      <Box sx={{ px: 4, py: 3 }}>
        {/* Bill-to and bill info */}
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, mb: 3 }}>
          <Box>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.6, mb: 0.75 }}>Billed to</Typography>
            <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{bill.owner_names || '—'}</Typography>
            {kv('Unit', `${bill.unit}${bill.unit_type_name ? ` (${bill.unit_type_name})` : ''}`)}
            {Number(bill.area_sqft) > 0 && kv('Area', `${Number(bill.area_sqft)} sq ft`)}
          </Box>
          <Box>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.6, mb: 0.75 }}>Bill details</Typography>
            {kv('Bill date', dateStr(bill.bill_date))}
            {period && kv('Period', period)}
            {kv('Due date', <Box component="span" sx={{ color: '#c62828' }}>{dateStr(bill.due_date)}</Box>)}
            {hasGst && bill.sac_code && kv('SAC', bill.sac_code)}
          </Box>
        </Box>

        {/* Lines */}
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', mb: 2 }}>
          <thead>
            <tr>
              <Box component="th" sx={{ ...head, width: 36, textAlign: 'left' }}>#</Box>
              <Box component="th" sx={{ ...head, textAlign: 'left' }}>Particulars</Box>
              {split && <Box component="th" sx={{ ...head, textAlign: 'right', width: 120 }}>Taxable value</Box>}
              {split && <Box component="th" sx={{ ...head, textAlign: 'right', width: 120 }}>Non-taxable value</Box>}
              <Box component="th" sx={{ ...head, textAlign: 'right', width: 120 }}>Amount (₹)</Box>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <Box component="td" sx={{ ...cell, color: '#6b7280' }}>{i + 1}</Box>
                <Box component="td" sx={cell}>
                  <Box sx={{ fontWeight: 600 }}>{it.description}{qtyText(it)}</Box>
                  {it.basis && <Box sx={{ fontSize: 11.5, color: '#6b7280' }}>{it.basis}</Box>}
                </Box>
                {split && <Box component="td" sx={{ ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: isTaxable(it) ? 'inherit' : '#c0c4ce' }}>{isTaxable(it) ? inr(it.amount) : '—'}</Box>}
                {split && <Box component="td" sx={{ ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: !isTaxable(it) ? 'inherit' : '#c0c4ce' }}>{!isTaxable(it) ? inr(it.amount) : '—'}</Box>}
                <Box component="td" sx={{ ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{inr(it.amount)}</Box>
              </tr>
            ))}
            {split && (
              <tr>
                <Box component="td" sx={{ ...cell, bgcolor: '#fafbfd' }} />
                <Box component="td" sx={{ ...cell, fontWeight: 700, bgcolor: '#fafbfd' }}>Sub-total</Box>
                <Box component="td" sx={{ ...cell, textAlign: 'right', fontWeight: 700, bgcolor: '#fafbfd' }}>{inr(taxableTotal)}</Box>
                <Box component="td" sx={{ ...cell, textAlign: 'right', fontWeight: 700, bgcolor: '#fafbfd' }}>{inr(nonTaxableTotal)}</Box>
                <Box component="td" sx={{ ...cell, textAlign: 'right', fontWeight: 700, bgcolor: '#fafbfd' }}>{inr(bill.subtotal)}</Box>
              </tr>
            )}
            {gstRows.flatMap(([half, g]) => [['CGST', g.cgst], ['SGST', g.sgst]].map(([name, amt]) => (
              <tr key={`${name}-${half}`}>
                <Box component="td" sx={cell} />
                <Box component="td" sx={{ ...cell, color: '#444b5c' }}>{name} @ {half}% on Sr. No. {g.srs.join(', ')}</Box>
                {split && <Box component="td" sx={cell} />}
                {split && <Box component="td" sx={cell} />}
                <Box component="td" sx={{ ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{inr(amt)}</Box>
              </tr>
            )))}
          </tbody>
        </Box>

        {/* Totals */}
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', sm: '1.2fr 1fr' }, alignItems: 'start' }}>
          <Box>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.6 }}>Amount payable in words</Typography>
            <Typography sx={{ fontSize: 13.5, fontWeight: 600, mb: 2 }}>{payable < 0 ? 'Nil — advance held: ' : ''}{inWords(Math.abs(payable))}</Typography>
            {receipt && (
              <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f1f8f2', fontSize: 12.5, mb: 2, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                <b>Last payment received with thanks:</b> ₹{inr(receipt.amount)} on {dateStr(receipt.payment_date)} vide receipt {receipt.receipt_no}
                {receipt.mode ? ` (${String(receipt.mode).replace('_', ' ').toLowerCase()}${receipt.reference_no ? ` ${receipt.reference_no}` : ''})` : ''}.
              </Box>
            )}
          </Box>
          <Box sx={{ border: '1px solid #e6e8ef', borderRadius: 2, overflow: 'hidden', fontSize: 13.5 }}>
            {[
              ['Current charges', inr(bill.subtotal)],
              ...(hasGst ? [['CGST', inr(cgst)], ['SGST', inr(sgst)]] : []),
              ['Total of this bill', inr(bill.total)],
              [prev > 0 ? 'Previous dues (arrears)' : prev < 0 ? 'Less: advance / credit' : 'Previous balance', prev < 0 ? `(${inr(-prev)})` : inr(prev)],
            ].map(([k, v], i) => (
              <Stack key={i} direction="row" justifyContent="space-between" sx={{ px: 2, py: 0.8, borderBottom: '1px solid #eef0f5', fontWeight: k === 'Total of this bill' ? 700 : 400 }}>
                <span>{k}</span><Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>{v}</Box>
              </Stack>
            ))}
            <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1.25, color: '#fff', bgcolor: brand, fontWeight: 800, fontSize: 15.5, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
              <span>Total payable</span><span>₹ {inr(Math.max(payable, 0))}</span>
            </Stack>
            {Number(bill.paid_amount) > 0 && (
              <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 0.8, fontSize: 12.5, color: '#2e7d32' }}>
                <span>Paid against this bill</span><span>{inr(bill.paid_amount)}</span>
              </Stack>
            )}
          </Box>
        </Box>

        {/* Payment & notes */}
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, mt: 3 }}>
          <Box sx={{ fontSize: 12.5 }}>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.6, mb: 0.5 }}>Notes</Typography>
            <Box component="ol" sx={{ m: 0, pl: 2.25, color: '#444b5c', '& li': { mb: 0.4 } }}>
              {Number(bill.interest_rate_pct) > 0 && !mentions(/interest/i) && <li>Interest @ {Number(bill.interest_rate_pct)}% p.a. is charged on dues not paid by the due date.</li>}
              {hasGst && !mentions(/GST/i) && <li>GST is levied as per law on applicable charges.</li>}
              {notes.map((n, i) => <li key={i}>{n.replace(/^\d+[.)]\s*/, '')}</li>)}
              <li>Please quote unit <b>{bill.unit}</b> and bill no. <b>{bill.bill_no}</b> with every payment.</li>
            </Box>
          </Box>
          <Box sx={{ fontSize: 12.5 }}>
            {bank && (
              <Box sx={{ p: 1.5, borderRadius: 2, border: `1px solid ${brand}40`, bgcolor: `${brand}0a`, mb: 1.5, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: brand, textTransform: 'uppercase', letterSpacing: 0.6, mb: 0.5 }}>For online payment</Typography>
                {kv('Bank', bank.bank_name || bank.display_name)}
                {bank.account_number && kv('A/c No.', bank.account_number)}
                {bank.ifsc && kv('IFSC', bank.ifsc)}
                {bank.branch && kv('Branch', bank.branch)}
              </Box>
            )}
            {(bill.upi_vpa || bank?.upi_vpa) && (
              <Box sx={{ p: 1.5, borderRadius: 2, border: `1px dashed ${brand}`, mb: 1.5 }}>
                <b>Pay by UPI:</b> {bank?.upi_vpa || bill.upi_vpa}
                <Box sx={{ color: '#6b7280' }}>Or pay online from the resident app.</Box>
              </Box>
            )}
            <Box sx={{ mt: 3, textAlign: 'right', color: '#444b5c' }}>
              <Box sx={{ fontWeight: 700 }}>For {bill.society_name}</Box>
            </Box>
          </Box>
        </Box>
        <Typography sx={{ mt: 3, fontSize: 11, color: '#9aa0ad', textAlign: 'center' }}>This is a computer generated invoice, hence signature is not required.</Typography>
        <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="center" sx={{ mt: 1, opacity: 0.75 }}>
          <GrihaSetuMark size={14} />
          <Typography sx={{ fontSize: 10.5, color: '#9aa0ad' }}>Generated with GrihaSetu</Typography>
        </Stack>
      </Box>
    </Box>
  );
}

export default function BillView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['bill', id], queryFn: () => api.get<Row>(`/admin/billing/bills/${id}`).then((r) => r.data) });
  return (
    <>
      <Box className="no-print">
        <PageHeader title={data ? `Bill ${data.bill_no}` : 'Bill'}
          actions={<><Button onClick={() => nav(-1)}>Back</Button><Button variant="contained" startIcon={<PrintRoundedIcon />} onClick={() => window.print()}>Print / Save PDF</Button></>} />
      </Box>
      {data ? <BillDocument bill={data} /> : <Typography>Loading…</Typography>}
    </>
  );
}
