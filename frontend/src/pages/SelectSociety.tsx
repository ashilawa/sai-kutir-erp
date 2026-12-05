import { Alert, Box, Card, CardActionArea, CardContent, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errMsg } from '../api';
import { homeFor, useAuth } from '../auth';

export default function SelectSociety() {
  const { session, selectSociety, enterPlatform } = useAuth();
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

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Stack spacing={2} sx={{ width: '100%', maxWidth: 440 }}>
        <Typography variant="h5" fontWeight={700}>Choose a society</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {session?.societies.map((s) => (
          <Card key={s.id}>
            <CardActionArea onClick={() => pick(s.id)}>
              <CardContent>
                <Typography variant="subtitle1" fontWeight={600}>{s.name}</Typography>
                <Typography variant="body2" color="text.secondary">{s.role}</Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
        {session?.user.platformAdmin && (
          <Card>
            <CardActionArea onClick={() => { enterPlatform(); nav('/platform'); }}>
              <CardContent>
                <Typography variant="subtitle1" fontWeight={600}>Platform administration</Typography>
                <Typography variant="body2" color="text.secondary">Onboard and manage societies</Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        )}
        {session && session.societies.length === 0 && !session.user.platformAdmin && (
          <Alert severity="info">Your account is not linked to any active society. Contact your society administrator.</Alert>
        )}
      </Stack>
    </Box>
  );
}
