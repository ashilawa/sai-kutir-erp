import { Alert, Box, Button, Card, CardContent, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errMsg } from '../api';
import { homeFor, useAuth } from '../auth';

export default function Login() {
  const { login, selectSociety } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const s = await login(email, password);
      if (s.societies.length === 1 && !s.user.platformAdmin) {
        const s2 = await selectSociety(s.societies[0].id);
        nav(homeFor(s2), { replace: true });
      } else {
        nav(s.societies.length === 0 && s.user.platformAdmin ? '/platform' : '/select-society', { replace: true });
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2, bgcolor: 'background.default' }}>
      <Card sx={{ width: '100%', maxWidth: 400 }}>
        <CardContent>
          <Typography variant="h5" fontWeight={700} gutterBottom>Society ERP</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Sign in to manage maintenance, accounts and payments.</Typography>
          <form onSubmit={submit}>
            <Stack spacing={2}>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
              <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
            </Stack>
          </form>
        </CardContent>
      </Card>
    </Box>
  );
}
