import { Box, Button, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import SavingsRoundedIcon from '@mui/icons-material/SavingsRounded';
import ShoppingCartRoundedIcon from '@mui/icons-material/ShoppingCartRounded';
import AccountBalanceRoundedIcon from '@mui/icons-material/AccountBalanceRounded';
import ForwardRoundedIcon from '@mui/icons-material/ForwardRounded';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, money, Row } from '../../api';
import { useAuth } from '../../auth';
import { BarChart, PageHeader, StatCard, StatusChip } from '../../components/common';
import { DueList, useDueAlerts } from '../../components/DueAlerts';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';

export default function Dashboard() {
  const nav = useNavigate();
  const { session } = useAuth();
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Row>('/admin/reports/dashboard').then((r) => r.data) });
  const tickets = useQuery({ queryKey: ['tickets-summary'], queryFn: () => api.get<Row>('/admin/tickets/summary').then((r) => r.data) });
  const recent = useQuery({ queryKey: ['tickets', 'ACTIVE'], queryFn: () => api.get<Row[]>('/admin/tickets', { params: { status: 'ACTIVE' } }).then((r) => r.data) });
  const due = useDueAlerts();
  const notices = useQuery({ queryKey: ['notices'], queryFn: () => api.get<Row>('/admin/notices').then((r) => r.data) });
  if (!data) return <Typography>Loading…</Typography>;
  const collectionPct = Number(data.billed) > 0 ? Math.round((Number(data.collected) / Number(data.billed)) * 100) : 0;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const t = tickets.data ?? {};
  const live = ((notices.data?.notices ?? []) as Row[]).filter((n) => n.status === 'PUBLISHED').slice(0, 4);

  return (
    <>
      <PageHeader title={`${greet}, ${session?.user.name?.split(' ')[0] ?? ''}`}
        subtitle={data.financialYear ? `Here's how ${session?.societyName} is doing in FY ${data.financialYear}` : undefined}
        actions={<><Button variant="outlined" onClick={() => nav('/admin/notices')}>New notice</Button><Button variant="contained" onClick={() => nav('/admin/billing')}>Generate bills</Button></>} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, 1fr)' } }}>
        <StatCard label="Outstanding dues" value={money(data.outstanding)} sub={`${data.defaulters} units owe money`} color="#d32f2f" icon={<AccountBalanceWalletRoundedIcon />} onClick={() => nav('/admin/reports')} />
        <StatCard label="Billed this year" value={money(data.billed)} sub={`${data.properties} active units`} icon={<ReceiptLongRoundedIcon />} onClick={() => nav('/admin/bills')} />
        <StatCard label="Collected this year" value={money(data.collected)} sub={`${collectionPct}% of billed`} color="#2e7d32" icon={<SavingsRoundedIcon />} onClick={() => nav('/admin/payments')} />
        <StatCard label="Expenses this year" value={money(data.expenses)} color="#ed6c02" icon={<ShoppingCartRoundedIcon />} onClick={() => nav('/admin/expenses')} />
        <StatCard label="Cash and bank" value={money(data.cash_and_bank)} icon={<AccountBalanceRoundedIcon />} color="#00897b" />
        <StatCard label="Advances held" value={money(data.advances)} sub="paid ahead by members" icon={<ForwardRoundedIcon />} color="#5e35b1" />
        <StatCard label="UPI claims to verify" value={String(data.pending_claims)} icon={<QrCode2RoundedIcon />} color={Number(data.pending_claims) > 0 ? '#ed6c02' : undefined} onClick={() => nav('/admin/payments')} />
        <StatCard label="Open complaints" value={String(Number(t.open ?? 0) + Number(t.in_progress ?? 0) + Number(t.on_hold ?? 0))}
          sub={Number(t.urgent ?? 0) > 0 ? `${t.urgent} urgent` : `${t.resolved_30d ?? 0} resolved in 30 days`} icon={<SupportAgentRoundedIcon />}
          color={Number(t.urgent ?? 0) > 0 ? '#d32f2f' : '#1565c0'} onClick={() => nav('/admin/tickets')} />
      </Box>

      {due.data && (() => {
        const items = due.data.items;
        const overdue = items.filter((i) => Number(i.days_left) < 0).length;
        return (
          <Card sx={{ mt: 2, borderLeft: '4px solid', borderLeftColor: overdue ? 'error.main' : items.length ? 'warning.main' : 'success.main' }}>
            <CardContent>
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <EventRepeatRoundedIcon color={overdue ? 'error' : items.length ? 'warning' : 'success'} />
                  <Box>
                    <Typography variant="h6" lineHeight={1.2}>Renewals & maturities — next {Math.round(due.data.days / 30) === 2 ? '2 months' : `${due.data.days} days`}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {items.length ? `${items.length} item${items.length === 1 ? '' : 's'}${overdue ? `, ${overdue} overdue` : ''} · shown until renewed, withdrawn or cancelled` : 'No AMC renewal or investment maturity coming up'}
                    </Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1}>
                  <Button size="small" onClick={() => nav('/admin/amc')}>AMC contracts</Button>
                  <Button size="small" onClick={() => nav('/admin/investments')}>Investments & FDs</Button>
                </Stack>
              </Stack>
              {items.length > 0 && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: items.length > 3 ? '1fr 1fr' : '1fr' }, columnGap: 2 }}>
                <DueList items={items.slice(0, Math.ceil(Math.min(items.length, 10) / (items.length > 3 ? 2 : 1)))} />
                {items.length > 3 && <DueList items={items.slice(Math.ceil(Math.min(items.length, 10) / 2), 10)} />}
              </Box>}
              {items.length > 10 && <Typography variant="caption" color="text.secondary">+ {items.length - 10} more — see the bell icon at the top.</Typography>}
            </CardContent>
          </Card>
        );
      })()}

      <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' } }}>
        <Card>
          <CardContent>
            <Typography variant="h6" gutterBottom>Month by month</Typography>
            <BarChart
              data={(data.trend ?? []) as Row[]}
              series={[
                { key: 'billed', label: 'Billed', color: '#3949ab' },
                { key: 'collected', label: 'Collected', color: '#2e7d32' },
                { key: 'spent', label: 'Spent', color: '#ef6c00' },
              ]}
            />
          </CardContent>
        </Card>
        <Stack spacing={2}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6">Help desk</Typography>
                <Button size="small" onClick={() => nav('/admin/tickets')}>View all</Button>
              </Stack>
              {(recent.data ?? []).slice(0, 4).map((x) => (
                <Box key={x.id} onClick={() => nav(`/admin/tickets?open=${x.id}`)} sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider', cursor: 'pointer' }}>
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2" fontWeight={600} noWrap>{x.subject}</Typography>
                    <StatusChip status={x.priority} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">{x.ticket_no} · {x.category}{x.unit ? ` · ${x.unit}` : ''}</Typography>
                </Box>
              ))}
              {recent.data?.length === 0 && <Typography variant="body2" color="text.secondary">No open complaints 🎉</Typography>}
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6">Notice board</Typography>
                <Button size="small" onClick={() => nav('/admin/notices')}>Manage</Button>
              </Stack>
              {live.map((n) => (
                <Box key={n.id} sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="body2" fontWeight={600} noWrap>{n.is_pinned ? '📌 ' : ''}{n.title}</Typography>
                  <Typography variant="caption" color="text.secondary">{dateStr(n.published_at)} · <Chip component="span" size="small" label={n.category} sx={{ height: 18, fontSize: 10 }} /></Typography>
                </Box>
              ))}
              {live.length === 0 && <Typography variant="body2" color="text.secondary">Nothing published yet.</Typography>}
            </CardContent>
          </Card>
        </Stack>
      </Box>
    </>
  );
}
