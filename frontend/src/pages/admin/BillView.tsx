import { Box, Button, Card, CardContent, Chip, Divider, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { api, dateStr, money, Row } from '../../api';
import { PageHeader } from '../../components/common';

/** Printable bill / tax invoice. Used by the admin portal; the member portal links here via its own route. */
export function BillDocument({ bill }: { bill: Row }) {
  const gst = Number(bill.cgst) + Number(bill.sgst) > 0;
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" fontWeight={700}>{bill.society_name}</Typography>
        {bill.gstin && <Typography variant="body2">GSTIN: {bill.gstin}</Typography>}
        <Typography variant="subtitle1" sx={{ mt: 1 }}>{gst ? 'Tax invoice' : 'Maintenance bill'} · {bill.bill_no}</Typography>
        <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', my: 1 }}>
          <Typography variant="body2">Unit: <b>{bill.unit}</b></Typography>
          <Typography variant="body2">Date: <b>{dateStr(bill.bill_date)}</b></Typography>
          <Typography variant="body2">Due: <b>{dateStr(bill.due_date)}</b></Typography>
          <Chip size="small" label={bill.status} color={bill.status === 'PAID' ? 'success' : bill.status === 'PARTIAL' ? 'warning' : 'default'} />
        </Box>
        <Divider sx={{ my: 1 }} />
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Description</TableCell>
                {gst && <TableCell>SAC</TableCell>}
                <TableCell align="right">Amount</TableCell>
                {gst && <TableCell align="right">GST %</TableCell>}
                {gst && <TableCell align="right">CGST</TableCell>}
                {gst && <TableCell align="right">SGST</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {(bill.items as Row[]).map((it, i) => (
                <TableRow key={i}>
                  <TableCell>{it.description}{Number(it.quantity) > 1 ? ` (${it.quantity} months)` : ''}</TableCell>
                  {gst && <TableCell>{it.hsn_sac}</TableCell>}
                  <TableCell align="right">{money(it.amount)}</TableCell>
                  {gst && <TableCell align="right">{it.gst_rate}</TableCell>}
                  {gst && <TableCell align="right">{money(it.cgst)}</TableCell>}
                  {gst && <TableCell align="right">{money(it.sgst)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
        <Divider sx={{ my: 1 }} />
        <Box sx={{ textAlign: 'right' }}>
          <Typography variant="body2">Subtotal {money(bill.subtotal)}</Typography>
          {gst && <Typography variant="body2">CGST {money(bill.cgst)} · SGST {money(bill.sgst)}</Typography>}
          <Typography variant="h6">Total {money(bill.total)}</Typography>
          <Typography variant="body2">Paid {money(bill.paid_amount)} · <b>Balance {money(bill.balance)}</b></Typography>
        </Box>
      </CardContent>
    </Card>
  );
}

export default function BillView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['bill', id], queryFn: () => api.get<Row>(`/admin/billing/bills/${id}`).then((r) => r.data) });
  return (
    <>
      <PageHeader title="Bill" actions={<><Button onClick={() => nav(-1)}>Back</Button><Button variant="outlined" onClick={() => window.print()}>Print</Button></>} />
      {data ? <BillDocument bill={data} /> : <Typography>Loading…</Typography>}
    </>
  );
}
