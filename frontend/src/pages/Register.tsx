import { Alert, Box, Button, Card, CardContent, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg, Row } from '../api';
import { GrihaSetuLogo } from '../components/Brand';

/** Public sign-up for flat / shop owners. The committee approves before the login can see anything. */
export default function Register() {
  const societies = useQuery({ queryKey: ['register-societies'], queryFn: () => api.get<Row[]>('/auth/register/societies').then((r) => r.data) });
  const [f, setF] = useState({ societyId: '', wing: '', unitNo: '', fullName: '', phone: '', email: '', password: '', confirm: '', relation: 'OWNER', otp: '' });
  // E-mail verification: when the platform can send e-mail, a 6-digit code is sent before the request is created.
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (f.password !== f.confirm) { setError('Passwords do not match'); return; }
    if (!/^[6-9]\d{9}$/.test(f.phone.replace(/\D/g, '').slice(-10))) { setError('Enter a valid 10-digit mobile number'); return; }
    if (f.password.length < 8 || !/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) { setError('Password must be at least 8 characters with a letter and a number'); return; }
    setBusy(true);
    try {
      if (!codeSent) {
        const { data: o } = await api.post('/auth/register/otp', { societyId: Number(f.societyId), email: f.email });
        if (o.required) { setCodeSent(true); return; }
      }
      const { data } = await api.post('/auth/register', { ...f, societyId: Number(f.societyId) });
      setDone(data.society);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2, bgcolor: 'background.default' }}>
      <Box sx={{ width: '100%', maxWidth: 520 }}>
        <Box sx={{ mb: 3 }}><GrihaSetuLogo size={40} tagline /></Box>
        <Card>
          <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
            {done ? (
              <Stack spacing={2} alignItems="flex-start">
                <CheckCircleRoundedIcon color="success" sx={{ fontSize: 48 }} />
                <Typography variant="h5">Registration sent</Typography>
                <Typography color="text.secondary">
                  {done}'s committee will check your details and approve your access. You can sign in now with your email or mobile number
                  to see the status; your bills and ledger appear once approved.
                </Typography>
                <Button component={RouterLink} to="/login" variant="contained">Go to sign in</Button>
              </Stack>
            ) : (
              <form onSubmit={submit}>
                <Typography variant="h5" sx={{ mb: 0.5 }}>Request access to your society</Typography>
                <Typography color="text.secondary" sx={{ mb: 3 }}>For owners, co-owners and family members. The society committee checks and approves every request.
                  Already using GrihaSetu in another society? Use the same e-mail and password.</Typography>
                <Stack spacing={2}>
                  {error && <Alert severity="error">{error}</Alert>}
                  <TextField select label="Your society" value={f.societyId} onChange={set('societyId')} required>
                    {(societies.data ?? []).map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}{s.city ? ` — ${s.city}` : ''}</MenuItem>)}
                  </TextField>
                  <Stack direction="row" spacing={1.5}>
                    <TextField label="Wing / building" value={f.wing} onChange={set('wing')} placeholder="e.g. Radhe" sx={{ flex: 1 }} />
                    <TextField label="Flat / shop no" value={f.unitNo} onChange={set('unitNo')} required sx={{ flex: 1 }} />
                  </Stack>
                  <ToggleButtonGroup exclusive size="small" color="primary" value={f.relation} onChange={(_, v) => v && setF({ ...f, relation: v })}>
                    <ToggleButton value="OWNER">I am the owner</ToggleButton>
                    <ToggleButton value="CO_OWNER">I am a co-owner</ToggleButton>
                    <ToggleButton value="FAMILY">Family member</ToggleButton>
                  </ToggleButtonGroup>
                  <TextField label="Full name (as on the agreement)" value={f.fullName} onChange={set('fullName')} required />
                  <TextField label="Mobile number" value={f.phone} onChange={set('phone')} required inputProps={{ inputMode: 'tel' }} helperText="You can sign in with this number" />
                  <TextField label="Email" type="email" value={f.email} onChange={set('email')} required />
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <TextField label="Password" helperText="8+ characters, a letter and a number" type="password" value={f.password} onChange={set('password')} required sx={{ flex: 1 }} autoComplete="new-password" />
                    <TextField label="Confirm password" type="password" value={f.confirm} onChange={set('confirm')} required sx={{ flex: 1 }} autoComplete="new-password" />
                  </Stack>
                  {codeSent && (
                    <>
                      <Alert severity="info">We sent a 6-digit code to {f.email}. Enter it to confirm the e-mail is yours. It is valid for 10 minutes.</Alert>
                      <TextField label="Verification code" value={f.otp} onChange={set('otp')} required autoFocus
                        inputProps={{ inputMode: 'numeric', maxLength: 6, autoComplete: 'one-time-code' }} />
                    </>
                  )}
                  <Button type="submit" variant="contained" size="large" disabled={busy}>
                    {busy ? 'Sending…' : codeSent ? 'Verify and send for approval' : 'Continue'}
                  </Button>
                  {codeSent && <Button size="small" disabled={busy} onClick={() => { setCodeSent(false); setF({ ...f, otp: '' }); }}>Change e-mail / send a new code</Button>}
                  <Button component={RouterLink} to="/login">I already have a login</Button>
                </Stack>
              </form>
            )}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
