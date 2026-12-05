import { Box, Card, CardContent, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, money, Row } from '../../api';
import { BarChart, PageHeader } from '../../components/common';

function Stat({ label, value, sub, onClick, color }: { label: string; value: string; sub?: string; onClick?: () => void; color?: string }) {
  return (
    <Card onClick={onClick} sx={{ cursor: onClick ? 'pointer' : 'default' }}>
      <CardContent>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography variant="h5" fontWeight={700} sx={{ color }}>{value}</Typography>
        {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Row>('/admin/reports/dashboard').then((r) => r.data) });
  if (!data) return <Typography>Loading…</Typography>;
  const collectionPct = Number(data.billed) > 0 ? Math.round((Number(data.collected) / Number(data.billed)) * 100) : 0;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={data.financialYear ? `Financial year ${data.financialYear}` : undefined} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
        <Stat label="Outstanding dues" value={money(data.outstanding)} sub={`${data.defaulters} units owe money`} color="#c62828" onClick={() => nav('/admin/reports')} />
        <Stat label="Billed this year" value={money(data.billed)} sub={`${data.properties} active units`} />
        <Stat label="Collected this year" value={money(data.collected)} sub={`${collectionPct}% of billed`} color="#2e7d32" />
        <Stat label="Expenses this year" value={money(data.expenses)} />
        <Stat label="Cash and bank" value={money(data.cash_and_bank)} />
        <Stat label="Advances held" value={money(data.advances)} sub="paid ahead by members" />
        <Stat label="UPI claims to verify" value={String(data.pending_claims)} onClick={() => nav('/admin/payments')} color={Number(data.pending_claims) > 0 ? '#ed6c02' : undefined} />
      </Box>
      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={600} gutterBottom>Month by month</Typography>
          <BarChart
            data={(data.trend ?? []) as Row[]}
            series={[
              { key: 'billed', label: 'Billed', color: '#1b5e8a' },
              { key: 'collected', label: 'Collected', color: '#2e7d32' },
              { key: 'spent', label: 'Spent', color: '#ed6c02' },
            ]}
          />
        </CardContent>
      </Card>
    </>
  );
}
