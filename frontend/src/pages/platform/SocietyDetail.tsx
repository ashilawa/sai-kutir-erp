import { Alert, Avatar, Box, Button, Checkbox, Chip, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errMsg, Row } from '../../api';
import { PageHeader, Section, StatusChip, pretty, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { BrandPicker, UnitTypesEditor, WingsEditor } from '../../components/StructureEditors';
import { initials } from '../../components/Layout';
import { BRAND_COLORS } from '../../theme';
import { SocietyLogo, readImage } from '../../components/Brand';
import { ROLE_LABEL } from '../../auth';

const CALC_LABEL: Record<string, string> = {
  FIXED: 'Fixed', PER_SQFT: 'Per sq ft', PERCENT_OF_HEAD: '% of another charge', PARKING: 'Per vehicle', INTEREST: 'Interest', MANUAL: 'Manual',
};

export default function SocietyDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState(0);
  const base = `/platform/societies/${id}`;
  const { data } = useQuery({ queryKey: ['platform-society', id], queryFn: () => api.get<Row>(base).then((r) => r.data) });
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get<Row[]>('/platform/plans').then((r) => r.data) });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Row[]>('/platform/templates').then((r) => r.data) });
  const [f, setF] = useState<Row>({});
  const [template, setTemplate] = useState('MH_CHS');
  const logo = useMutation({
    mutationFn: (dataUrl: string | null) => api.put(`${base}/logo`, { dataUrl }),
    onSuccess: () => { toast.ok('Logo saved'); qc.invalidateQueries({ queryKey: ['platform-society', id] }); qc.invalidateQueries({ queryKey: ['platform-societies'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const pickLogo = async (file?: File) => { if (!file) return; try { logo.mutate(await readImage(file, 500)); } catch (e) { toast.fail((e as Error).message); } };

  useEffect(() => {
    if (!data) return;
    const s = data.society, st = data.settings;
    setF({
      name: s.name, societyType: s.society_type, registrationNo: s.registration_no ?? '', address: s.address ?? '', city: s.city ?? '',
      state: s.state ?? '', pincode: s.pincode ?? '', email: s.email ?? '', phone: s.phone ?? '', brandColor: s.brand_color,
      gstRegistered: st.gst_registered, gstin: st.gstin ?? '', pan: st.pan ?? '', billingFrequency: st.billing_frequency,
      dueDays: st.due_days, interestRatePct: st.interest_rate_pct, planCode: data.plan?.code ?? 'TRIAL',
    });
  }, [data]);

  const save = useMutation({
    mutationFn: () => api.put(base, { ...f, dueDays: Number(f.dueDays), interestRatePct: Number(f.interestRatePct) }),
    onSuccess: () => { toast.ok('Saved'); qc.invalidateQueries({ queryKey: ['platform-society', id] }); qc.invalidateQueries({ queryKey: ['platform-societies'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const apply = useMutation({
    mutationFn: () => api.post(`${base}/apply-template`, { template }),
    onSuccess: () => { toast.ok('Charge heads updated from template'); qc.invalidateQueries({ queryKey: ['platform-society', id] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const setStatus = useMutation({
    mutationFn: (status: string) => api.put(`${base}/status`, { status }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform-society', id] }); qc.invalidateQueries({ queryKey: ['platform-societies'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  if (!data) return <Typography>Loading…</Typography>;
  const s = data.society;
  const field = (k: string, label: string, extra: object = {}) => (
    <TextField label={label} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
  );

  return (
    <>
      <Button startIcon={<ArrowBackRoundedIcon />} onClick={() => nav('/platform')} sx={{ mb: 1 }}>All societies</Button>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3 }}>
        {s.logo_version ? <SocietyLogo societyId={s.id} version={s.logo_version} size={56} name={s.name} />
          : <Avatar sx={{ width: 56, height: 56, bgcolor: s.brand_color, fontWeight: 800, fontSize: 20 }}>{initials(s.name)}</Avatar>}
        <Box sx={{ flex: 1 }}>
          <Typography variant="h5">{s.name}</Typography>
          <Typography color="text.secondary">{s.society_type}{s.city ? ` · ${s.city}` : ''} · {data.counts.units} units · {data.counts.users} users · {data.counts.bills} bills</Typography>
        </Box>
        <Button size="small" component="label" disabled={logo.isPending}>
          {s.logo_version ? 'Replace logo' : 'Upload logo'}
          <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
        </Button>
        {s.logo_version && <Button size="small" color="error" onClick={() => logo.mutate(null)}>Remove logo</Button>}
        <StatusChip status={s.status} />
        {s.status === 'ACTIVE'
          ? <Button color="warning" variant="outlined" onClick={() => { if (window.confirm(`Suspend ${s.name}? Their users will be locked out immediately.`)) setStatus.mutate('SUSPENDED'); }}>Suspend</Button>
          : <Button variant="outlined" onClick={() => setStatus.mutate('ACTIVE')}>Activate</Button>}
      </Stack>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 3 }} variant="scrollable">
        <Tab label="Profile & billing" /><Tab label="Structure" /><Tab label="Charge heads" /><Tab label="Administrators" /><Tab label="Sign-in & notifications" />
      </Tabs>

      {tab === 0 && (
        <>
          <Section title="Society profile">
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
              {field('name', 'Name')}
              {field('societyType', 'Type (any name, e.g. Residential, Mixed, IT park)')}
              {field('registrationNo', 'Registration no')}
              {field('phone', 'Phone')}
              {field('address', 'Address', { sx: { gridColumn: '1 / -1' } })}
              {field('city', 'City')}
              {field('state', 'State')}
              {field('pincode', 'PIN code')}
              {field('email', 'Email')}
            </Box>
          </Section>
          <Section title="Billing & tax">
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' } }}>
              <TextField select label="Billing frequency" value={f.billingFrequency ?? 'QUARTERLY'} onChange={(e) => setF({ ...f, billingFrequency: e.target.value })}>
                <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
              </TextField>
              {field('dueDays', 'Pay within (days)', { type: 'number' })}
              {field('interestRatePct', 'Interest on arrears % p.a.', { type: 'number' })}
              <FormControlLabel control={<Checkbox checked={!!f.gstRegistered} onChange={(e) => setF({ ...f, gstRegistered: e.target.checked })} />} label="GST registered" />
              {field('gstin', 'GSTIN')}
              {field('pan', 'PAN')}
              <TextField select label="Plan" value={f.planCode ?? 'TRIAL'} onChange={(e) => setF({ ...f, planCode: e.target.value })}>
                {(plans.data ?? []).map((p) => <MenuItem key={p.code} value={p.code}>{p.name}</MenuItem>)}
              </TextField>
            </Box>
          </Section>
          <Section title="Brand colour" subtitle="Used across this society's app — sidebar, buttons and the printed bill.">
            <BrandPicker value={f.brandColor ?? ''} onChange={(v) => setF({ ...f, brandColor: v })} colors={BRAND_COLORS} />
          </Section>
          <Button variant="contained" size="large" onClick={() => save.mutate()} disabled={save.isPending}>Save changes</Button>
        </>
      )}

      {tab === 1 && (
        <>
          <Section title="Unit types" subtitle="Residential, commercial or anything else — named the way this society names them.">
            <UnitTypesEditor base={base} />
          </Section>
          <Section title="Wings / buildings"><WingsEditor base={base} /></Section>
        </>
      )}

      {tab === 2 && (
        <>
          <Section title="Apply a charge template" subtitle="Adds or updates heads with the template's codes. Existing bills are never changed.">
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField select value={template} onChange={(e) => setTemplate(e.target.value)} sx={{ flex: 1 }}>
                {(templates.data ?? []).map((t) => <MenuItem key={t.code} value={t.code}>{t.description}</MenuItem>)}
              </TextField>
              <Button variant="contained" onClick={() => { if (window.confirm('Apply this template? Matching heads and their default rates will be overwritten.')) apply.mutate(); }}>Apply</Button>
            </Stack>
          </Section>
          <Section title="Current charge heads" subtitle="Rates and rules are edited by the society under Billing setup.">
            <DataTable dense rows={data.chargeHeads}
              columns={[
                { key: 'name', label: 'Charge' },
                { key: 'code', label: 'Code' },
                { key: 'calc_type', label: 'Calculated', render: (x) => CALC_LABEL[x.calc_type] ?? x.calc_type },
                { key: 'rate_basis', label: 'Rate is', render: (x) => (x.rate_basis === 'PER_BILL' ? 'Per bill' : 'Per month') },
                { key: 'is_active', label: '', render: (x) => <Chip size="small" label={x.is_active ? 'Active' : 'Inactive'} /> },
              ]} />
          </Section>
        </>
      )}

      {tab === 3 && (
        <Section title="Committee logins">
          <Alert severity="info" sx={{ mb: 2 }}>The society's Super admin (the first login created at onboarding) approves residents and assigns roles to other committee members from Settings → Users & access.</Alert>
          <DataTable dense rows={data.admins} columns={[
            { key: 'full_name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Mobile' },
            { key: 'role', label: 'Access', render: (x) => ROLE_LABEL[x.role] ?? pretty(x.role) }, { key: 'designation', label: 'Designation' },
          ]} />
        </Section>
      )}

      {tab === 4 && <AccessSettings base={base} s={s} />}
    </>
  );
}

/** Platform control: which sign-in methods, online registration and SMS alerts this society may use. */
function AccessSettings({ base, s }: { base: string; s: Row }) {
  const qc = useQueryClient();
  const toast = useToast();
  const prov = useQuery({ queryKey: ['platform-notify'], queryFn: () => api.get<Row>('/platform/notifications').then((r) => r.data) });
  const [f, setF] = useState({ loginPassword: !!s.login_password, loginEmailOtp: !!s.login_email_otp, loginSmsOtp: !!s.login_sms_otp, selfRegistration: !!s.self_registration, smsEnabled: !!s.sms_enabled });
  const save = useMutation({
    mutationFn: () => api.put(`${base}/access`, f),
    onSuccess: () => { toast.ok('Sign-in settings saved'); qc.invalidateQueries({ queryKey: ['platform-society'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const p = prov.data;
  const box = (k: keyof typeof f, label: string, help: string, disabled = false) => (
    <Box>
      <FormControlLabel disabled={disabled} control={<Checkbox checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />} label={<Typography fontWeight={600}>{label}</Typography>} />
      <Typography variant="body2" color="text.secondary" sx={{ ml: 4, mt: -0.5 }}>{help}</Typography>
    </Box>
  );
  return (
    <>
      <Section title="Platform providers" subtitle="Shared by every society. Configured on the server (SMTP and SMS gateway environment variables).">
        {p && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Alert severity={p.emailReady ? 'success' : 'warning'} sx={{ flex: 1 }}>E-mail: {p.emailReady ? (p.devLog ? 'development log only' : 'SMTP ready') : 'not configured'}</Alert>
            <Alert severity={p.smsReady ? 'success' : 'warning'} sx={{ flex: 1 }}>SMS: {p.smsReady ? p.smsProvider : 'no gateway configured'}</Alert>
          </Stack>
        )}
      </Section>
      <Section title="Sign-in methods" subtitle="Residents may use any method switched on in at least one of their societies. Keep at least one on.">
        <Stack spacing={1.5}>
          {box('loginPassword', 'E-mail / mobile + password (default)', 'The standard method. Platform administrators can always use a password.')}
          {box('loginEmailOtp', 'One-time code by e-mail', 'A 6-digit code valid for 10 minutes, 5 tries, resend after 60 seconds.', !p?.emailReady && !f.loginEmailOtp)}
          {box('loginSmsOtp', 'One-time code by SMS', 'Same rules, sent to the mobile number on the account. Each SMS costs money.', !p?.smsReady && !f.loginSmsOtp)}
        </Stack>
      </Section>
      <Section title="Onboarding & alerts">
        <Stack spacing={1.5}>
          {box('selfRegistration', 'Residents may request access online', 'Shows this society on the public “Request access” page. The committee still approves every request.')}
          {box('smsEnabled', 'SMS alerts for bills and reminders', 'In addition to e-mail. Uses DLT-registered templates.', !p?.smsReady && !f.smsEnabled)}
        </Stack>
        <Box sx={{ mt: 2 }}><Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button></Box>
      </Section>
      {p && p.counts?.length > 0 && (
        <Section title="Deliveries in the last 7 days" subtitle="Counts only; message content stays inside each society.">
          <DataTable dense rows={p.counts} columns={[{ key: 'society', label: 'Society' }, { key: 'channel', label: 'Channel' }, { key: 'status', label: 'Status' }, { key: 'n', label: 'Messages', align: 'right' }]} />
        </Section>
      )}
    </>
  );
}
