import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography, alpha } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { GrihaSetuLogo } from '../components/Brand';
import { api, errMsg } from '../api';
import { homeFor, useAuth } from '../auth';

const FEATURES = [
  { icon: <ReceiptLongRoundedIcon />, title: 'GST-ready maintenance bills', text: 'Per sq ft, fixed, parking per vehicle, interest — generated for every unit in one click.' },
  { icon: <QrCode2RoundedIcon />, title: 'Pay by UPI', text: 'Members pay from their phone and submit the UTR; the treasurer confirms in seconds.' },
  { icon: <SupportAgentRoundedIcon />, title: 'Help desk', text: 'Leakage, lift, security — raise a ticket and follow it to closure.' },
  { icon: <CampaignRoundedIcon />, title: 'Notice board', text: 'Publish notices to everyone, a wing or shop owners — with optional email.' },
];

interface LoginOptions { emailOtp: boolean; smsOtp: boolean; passwordReset: boolean; selfRegistration: boolean }

export default function Login() {
  const { login, loginOtp, selectSociety } = useAuth();
  const nav = useNavigate();
  // Which methods exist is decided per society by the platform admin; the server reports the platform-wide union.
  const opts = useQuery({ queryKey: ['login-options'], queryFn: () => api.get<LoginOptions>('/auth/options').then((r) => r.data) });
  const otpAvailable = !!opts.data && (opts.data.emailOtp || opts.data.smsOtp);
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [channel, setChannel] = useState<'EMAIL' | 'SMS'>('EMAIL');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const ch: 'EMAIL' | 'SMS' = opts.data && !opts.data.emailOtp ? 'SMS' : opts.data && !opts.data.smsOtp ? 'EMAIL' : channel;

  async function enter(s: Awaited<ReturnType<typeof login>>) {
    if (s.societies.length === 1 && !s.user.platformAdmin) {
      const s2 = await selectSociety(s.societies[0].id);
      nav(homeFor(s2), { replace: true });
    } else {
      nav(s.societies.length === 0 && s.user.platformAdmin ? '/platform' : '/select-society', { replace: true });
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'password') await enter(await login(email, password));
      else if (!codeSent) {
        const { data } = await api.post('/auth/otp/request', { login: email, channel: ch });
        setCodeSent(data.message);
      } else await enter(await loginOtp(email, ch, code));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true); setError('');
    try { const { data } = await api.post('/auth/otp/request', { login: email, channel: ch }); setCodeSent(data.message); setCode(''); }
    catch (err) { setError(errMsg(err)); }
    finally { setBusy(false); }
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.1fr 1fr' }, bgcolor: 'background.default' }}>
      <Box sx={{
        display: { xs: 'none', md: 'flex' }, flexDirection: 'column', justifyContent: 'space-between', p: 6, color: '#fff',
        background: 'radial-gradient(1200px 600px at 10% 10%, #5c6bc0 0%, transparent 60%), linear-gradient(135deg, #283593 0%, #1a1f3a 100%)',
      }}>
        <GrihaSetuLogo size={44} light tagline />
        <Box sx={{ maxWidth: 520 }}>
          <Typography variant="h4" sx={{ fontSize: 38, lineHeight: 1.15, mb: 2 }}>Run your housing society like a well-kept home.</Typography>
          <Typography sx={{ color: alpha('#fff', 0.75), mb: 4 }}>Maintenance billing, accounts, notices and complaints — for the committee and every resident, in one place.</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            {FEATURES.map((f) => (
              <Box key={f.title} sx={{ p: 2, borderRadius: 3, bgcolor: alpha('#fff', 0.07), border: `1px solid ${alpha('#fff', 0.1)}` }}>
                <Box sx={{ color: '#c5cae9', mb: 1 }}>{f.icon}</Box>
                <Typography fontWeight={700} fontSize={14}>{f.title}</Typography>
                <Typography fontSize={12.5} sx={{ color: alpha('#fff', 0.65), mt: 0.5 }}>{f.text}</Typography>
              </Box>
            ))}
          </Box>
        </Box>
        <Typography variant="caption" sx={{ color: alpha('#fff', 0.5) }}>GrihaSetu · built for co-operative housing societies in India</Typography>
      </Box>

      <Box sx={{ display: 'grid', placeItems: 'center', p: 3 }}>
        <Box sx={{ width: '100%', maxWidth: 380 }}>
          <Box sx={{ display: { xs: 'block', md: 'none' }, mb: 3 }}><GrihaSetuLogo size={40} tagline /></Box>
          <Typography variant="h4" sx={{ mb: 0.5 }}>Welcome back</Typography>
          <Typography color="text.secondary" sx={{ mb: 4 }}>Sign in to your society account.</Typography>
          {otpAvailable && (
            <Tabs value={mode} onChange={(_, v) => { setMode(v); setError(''); setCodeSent(''); setCode(''); }} sx={{ mb: 2 }} variant="fullWidth">
              <Tab value="password" label="Password" />
              <Tab value="otp" label="One-time code (OTP)" />
            </Tabs>
          )}
          <form onSubmit={submit}>
            <Stack spacing={2.25}>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField size="medium" label="Email or mobile number" value={email} onChange={(e) => { setEmail(e.target.value); setCodeSent(''); }}
                autoComplete="username" required autoFocus disabled={mode === 'otp' && !!codeSent} />
              {mode === 'password' ? (
                <TextField size="medium" label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              ) : (
                <>
                  {opts.data?.emailOtp && opts.data?.smsOtp && !codeSent && (
                    <ToggleButtonGroup exclusive size="small" color="primary" value={ch} onChange={(_, v) => v && setChannel(v)}>
                      <ToggleButton value="EMAIL">Send code by e-mail</ToggleButton>
                      <ToggleButton value="SMS">Send code by SMS</ToggleButton>
                    </ToggleButtonGroup>
                  )}
                  {codeSent && <Alert severity="info">{codeSent}</Alert>}
                  {codeSent && (
                    <TextField size="medium" label="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      required autoFocus inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }} />
                  )}
                </>
              )}
              <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ py: 1.4 }}>
                {busy ? 'Please wait…' : mode === 'password' ? 'Sign in' : codeSent ? 'Verify and sign in' : 'Send code'}
              </Button>
              {mode === 'otp' && codeSent && (
                <Stack direction="row" justifyContent="space-between">
                  <Button size="small" onClick={() => { setCodeSent(''); setCode(''); }}>Change number / e-mail</Button>
                  <Button size="small" onClick={resend} disabled={busy}>Send a new code</Button>
                </Stack>
              )}
              {mode === 'password' && (
                <Typography variant="body2" sx={{ textAlign: 'right', mt: -1 }}>
                  {opts.data?.passwordReset
                    ? <Link component="button" type="button" onClick={() => setForgot(true)}>Forgot password?</Link>
                    : <Typography component="span" variant="caption" color="text.secondary">Forgot your password? Ask your society secretary to reset it.</Typography>}
                </Typography>
              )}
            </Stack>
          </form>
          <Box sx={{ mt: 4, p: 2, borderRadius: 3, bgcolor: alpha('#3949ab', 0.06) }}>
            <Typography fontWeight={700}>Owner or family member, new here?</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Request access with your mobile number and e-mail. Your society committee approves it.</Typography>
            <Button component={RouterLink} to="/register" variant="outlined" fullWidth>Request access</Button>
          </Box>
          <ForgotPassword open={forgot} initial={email} onClose={() => setForgot(false)} />
        </Box>
      </Box>
    </Box>
  );
}

/** Reset by a 6-digit code sent to the account's e-mail; resetting signs the user out on every device. */
function ForgotPassword({ open, initial, onClose }: { open: boolean; initial: string; onClose: () => void }) {
  const [login, setLogin] = useState(initial);
  const [sent, setSent] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);
  const close = () => { setSent(''); setCode(''); setPw(''); setPw2(''); setMsg({}); onClose(); };

  async function go() {
    setBusy(true); setMsg({});
    try {
      if (!sent) { const { data } = await api.post('/auth/password/forgot', { login: login || initial }); setSent(data.message); }
      else {
        if (pw !== pw2) throw new Error('Passwords do not match');
        await api.post('/auth/password/reset', { login: login || initial, code, newPassword: pw });
        setMsg({ ok: 'Password changed. Sign in with your new password.' });
      }
    } catch (err) { setMsg({ err: errMsg(err) }); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
      <DialogTitle>Reset password</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {msg.err && <Alert severity="error">{msg.err}</Alert>}
          {msg.ok ? <Alert severity="success">{msg.ok}</Alert> : (
            <>
              <TextField label="Email or mobile number" value={login || initial} onChange={(e) => setLogin(e.target.value)} disabled={!!sent} autoFocus />
              {sent && <Alert severity="info">{sent}</Alert>}
              {sent && <TextField label="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }} />}
              {sent && <TextField label="New password (8+, letter & number)" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />}
              {sent && <TextField label="Confirm new password" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{msg.ok ? 'Done' : 'Cancel'}</Button>
        {!msg.ok && <Button variant="contained" onClick={go} disabled={busy || !(login || initial) || (!!sent && (code.length !== 6 || !pw))}>{sent ? 'Set new password' : 'Send code'}</Button>}
      </DialogActions>
    </Dialog>
  );
}
