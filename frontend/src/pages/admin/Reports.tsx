import { Box, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, money, Row } from '../../api';
import { PageHeader } from '../../components/common';
import DataTable from '../../components/DataTable';
import { BalanceSheet, IncomeExpenditure } from './FinancialStatements';

function fyStart() {
  const t = new Date();
  const y = t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1;
  return `${y}-04-01`;
}

export default function Reports() {
  const nav = useNavigate();
  const [tab, setTab] = useState(0);
  const [from, setFrom] = useState(fyStart());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));

  const defaulters = useQuery({ queryKey: ['defaulters'], queryFn: () => api.get<Row[]>('/admin/reports/defaulters').then((r) => r.data) });
  const tb = useQuery({
    queryKey: ['trial-balance', from, to],
    queryFn: () => api.get<Row[]>('/admin/reports/trial-balance', { params: { from, to } }).then((r) => r.data),
    enabled: tab === 1,
  });
  const totalDr = tb.data?.reduce((s, r) => s + Number(r.debit), 0) ?? 0;
  const totalCr = tb.data?.reduce((s, r) => s + Number(r.credit), 0) ?? 0;

  return (
    <>
      <Box className="no-print"><PageHeader title="Reports" /></Box>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} className="no-print" variant="scrollable"><Tab label="Defaulters" /><Tab label="Trial balance" /><Tab label="Balance sheet" /><Tab label="Income & expenditure" /></Tabs>
      {tab === 0 && (
        <DataTable rows={defaulters.data} dense empty="No outstanding dues. 🎉" onRowClick={(r) => nav(`/admin/properties/${r.property_id}`)}
          columns={[
            { key: 'unit', label: 'Unit' },
            { key: 'contact', label: 'Contact' },
            { key: 'phone', label: 'Phone' },
            { key: 'open_bills', label: 'Open bills', align: 'right' },
            { key: 'oldest_due', label: 'Oldest due', render: (r) => dateStr(r.oldest_due) },
            { key: 'balance', label: 'Outstanding', align: 'right', render: (r) => <b>{money(r.balance)}</b> },
          ]} />
      )}
      {tab === 1 && (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
            <TextField size="small" label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
          <DataTable rows={tb.data} dense empty="No transactions in this period."
            columns={[
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Account' },
              { key: 'account_type', label: 'Type' },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (Number(r.debit) ? money(r.debit) : '') },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (Number(r.credit) ? money(r.credit) : '') },
            ]} />
          {tb.data && tb.data.length > 0 && (
            <Box sx={{ textAlign: 'right', mt: 1 }}>
              <Typography fontWeight={600}>Total: Dr {money(totalDr)} · Cr {money(totalCr)}</Typography>
              {Math.abs(totalDr - totalCr) > 0.005 && <Typography color="error">Books do not balance — contact support.</Typography>}
            </Box>
          )}
        </>
      )}
      {tab === 2 && <BalanceSheet />}
      {tab === 3 && <IncomeExpenditure />}
    </>
  );
}
