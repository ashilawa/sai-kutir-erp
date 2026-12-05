import { Alert, Avatar, Box, Button, Card, CardActionArea, CardContent, Stack, Typography } from '@mui/material';
import AdminPanelSettingsRoundedIcon from '@mui/icons-material/AdminPanelSettingsRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errMsg } from '../api';
import { homeFor, useAuth } from '../auth';
import { initials } from '../components/Layout';
import { pretty } from '../components/common';

export default function SelectSociety() {
  const { session, selectSociety, enterPlatform, logout } = useAuth();
  const nav = useNavigate();
  const [error, setError] = useState('');

  async function pick(id: number) {
    try {
      const s = await selectSociety(id);
      nav(homeFor(s), { replace: true });
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const row = (key: string | number, avatar: React.ReactNode, title: string, sub: string, onClick: () => void) => (
    <Card key={key}>
      <CardActionArea onClick={onClick}>
        <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {avatar}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={700} noWrap>{title}</Typography>
            <Typography variant="body2" color="text.secondary">{sub}</Typography>
          </Box>
          <ChevronRightRoundedIcon color="action" />
        </CardContent>
      </CardActionArea>
    </Card>
  );

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2, bgcolor: 'background.default' }}>
      <Stack spacing={1.5} sx={{ width: '100%', maxWidth: 460 }}>
        <Typography variant="h5">Choose where to go</Typography>
        <Typography color="text.secondary" sx={{ mb: 1 }}>Hello {session?.user.name}. You have access to:</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {session?.societies.map((s) => row(s.id,
          <Avatar sx={{ bgcolor: 'primary.main', fontWeight: 700 }}>{initials(s.name)}</Avatar>, s.name, pretty(s.role), () => pick(s.id)))}
        {session?.user.platformAdmin && row('platform',
          <Avatar sx={{ bgcolor: '#1a1f3a' }}><AdminPanelSettingsRoundedIcon /></Avatar>, 'Platform console', 'Onboard and configure societies',
          () => { enterPlatform(); nav('/platform'); })}
        {(session?.requests ?? []).filter((r) => r.status !== 'APPROVED' || !session?.societies.some((s) => s.id === r.society_id)).map((r) => (
          <Alert key={r.id} severity={r.status === 'PENDING' ? 'info' : r.status === 'REJECTED' ? 'warning' : 'success'}>
            <b>{r.society_name}</b> · {r.unit_text}: {r.status === 'PENDING' ? 'your registration is waiting for the committee to approve it.'
              : r.status === 'REJECTED' ? `registration was not approved${r.note ? ` — ${r.note}` : ''}. Contact the society office.` : 'approved — sign out and sign in again.'}
          </Alert>
        ))}
        {session && session.societies.length === 0 && !session.user.platformAdmin && (session.requests ?? []).length === 0 && (
          <Alert severity="info">Your account is not linked to any active society. Register your flat or contact your society office.</Alert>
        )}
        <Button onClick={() => { logout(); nav('/login'); }} sx={{ alignSelf: 'flex-start' }}>Sign out</Button>
      </Stack>
    </Box>
  );
}
