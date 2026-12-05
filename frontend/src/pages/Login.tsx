import { Alert, Box, Button, Stack, TextField, Typography, alpha } from '@mui/material';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { GrihaSetuLogo } from '../components/Brand';
import { errMsg } from '../api';
import { homeFor, useAuth } from '../auth';

const FEATURES = [
  { icon: <ReceiptLongRoundedIcon />, title: 'GST-ready maintenance bills', text: 'Per sq ft, fixed, parking per vehicle, interest — generated for every unit in one click.' },
  { icon: <QrCode2RoundedIcon />, title: 'Pay by UPI', text: 'Members pay from their phone and submit the UTR; the treasurer confirms in seconds.' },
  { icon: <SupportAgentRoundedIcon />, title: 'Help desk', text: 'Leakage, lift, security — raise a ticket and follow it to closure.' },
  { icon: <CampaignRoundedIcon />, title: 'Notice board', text: 'Publish notices to everyone, a wing or shop owners — with optional email.' },
];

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
          <form onSubmit={submit}>
            <Stack spacing={2.25}>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField size="medium" label="Email or mobile number" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
              <TextField size="medium" label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ py: 1.4 }}>{busy ? 'Signing in…' : 'Sign in'}</Button>
            </Stack>
          </form>
          <Box sx={{ mt: 4, p: 2, borderRadius: 3, bgcolor: alpha('#3949ab', 0.06) }}>
            <Typography fontWeight={700}>Flat owner, new here?</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Register with your mobile number and email. Your society committee approves it.</Typography>
            <Button component={RouterLink} to="/register" variant="outlined" fullWidth>Register as owner</Button>
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: 'block' }}>Forgot your password? Ask your society secretary to reset it.</Typography>
        </Box>
      </Box>
    </Box>
  );
}
