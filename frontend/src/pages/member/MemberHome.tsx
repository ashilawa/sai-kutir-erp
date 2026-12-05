import { Alert, Box, Button, Card, CardContent, Chip, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, money, Row } from '../../api';
import { PageHeader } from '../../components/common';

export default function MemberHome() {
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['member-dashboard'], queryFn: () => api.get<Row>('/member/dashboard').then((r) => r.data) });
  if (!data) return <Typography>Loading…</Typography>;
  const props = data.properties as Row[];
  return (
    <Box sx={{ maxWidth: 640, mx: 'auto' }}>
      <PageHeader title="My units" subtitle={data.societyName} />
      {props.length === 0 && <Alert severity="info">No unit is linked to your account yet. Please ask the society office to link your unit.</Alert>}
      {props.map((p) => {
        const bal = Number(p.balance);
        return (
          <Card key={p.id} sx={{ mb: 2 }}>
            <CardContent>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="h6" fontWeight={700}>Unit {p.unit}</Typography>
                <Chip size="small" label={p.property_type} />
              </Box>
              <Typography variant="h4" fontWeight={700} sx={{ my: 1, color: bal > 0 ? 'error.main' : 'success.main' }}>
                {bal > 0 ? money(bal) : bal < 0 ? money(-bal) : money(0)}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {bal > 0 ? `Due${p.next_due ? ` · oldest due ${dateStr(p.next_due)}` : ''}` : bal < 0 ? 'Paid in advance' : 'No dues — thank you!'}
                {Number(p.open_bills) > 0 ? ` · ${p.open_bills} open bill${Number(p.open_bills) > 1 ? 's' : ''}` : ''}
              </Typography>
              <Box sx={{ mt: 2, display: 'flex', gap: 1 }}>
                {bal > 0 && <Button variant="contained" onClick={() => nav(`/member/units/${p.id}?pay=1`)}>Pay now</Button>}
                <Button variant="outlined" onClick={() => nav(`/member/units/${p.id}`)}>Bills & statement</Button>
              </Box>
            </CardContent>
          </Card>
        );
      })}
    </Box>
  );
}
