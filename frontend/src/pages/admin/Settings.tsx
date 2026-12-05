import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errMsg, money, Row } from '../../api';
import { useAuth } from '../../auth';
import { FormDialog, PageHeader, Section, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { BrandPicker, UnitTypesEditor, WingsEditor } from '../../components/StructureEditors';
import { BRAND_COLORS } from '../../theme';

export default function Settings() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHeader title="Settings" subtitle="Society profile, structure, billing rules, bank accounts and logins" />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 3 }}>
        <Tab label="Society profile" /><Tab label="Structure" /><Tab label="Billing & GST" /><Tab label="Notices & branding" /><Tab label="Bank accounts" /><Tab label="Users" />
      </Tabs>
      {tab === 0 && <Profile />}
      {tab === 1 && <Structure />}
      {tab === 2 && <BillingPrefs />}
      {tab === 3 && <Branding />}
      {tab === 4 && <Banks />}
      {tab === 5 && <Users />}
    </>
  );
}

const useCanEdit = () => ['CHAIRMAN', 'SECRETARY', 'TREASURER'].includes(useAuth().session?.role ?? '');
const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api.get<Row>('/admin/settings').then((r) => r.data) });

function Profile() {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCanEdit();
  const { patchSociety } = useAuth();
  const { data } = useSettings();
  const [f, setF] = useState<Row>({});
  useEffect(() => {
    const s = data?.society;
    if (s) setF({ name: s.name, societyType: s.society_type ?? '', registrationNo: s.registration_no ?? '', address: s.address ?? '', city: s.city ?? '',
      state: s.state ?? '', pincode: s.pincode ?? '', email: s.email ?? '', phone: s.phone ?? '' });
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/settings/profile', f),
    onSuccess: () => { toast.ok('Profile saved'); patchSociety({ societyName: f.name, societyType: f.societyType }); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  if (!data) return <Typography>Loading…</Typography>;
  const field = (k: string, label: string, extra: object = {}) => (
    <TextField label={label} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} disabled={!canEdit} {...extra} />
  );
  return (
    <Section title="Society profile" subtitle={`Financial years: ${(data.financialYears as Row[]).map((y) => y.label).join(', ')}`}>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, maxWidth: 900 }}>
        {field('name', 'Society name', { sx: { gridColumn: '1 / -1' } })}
        {field('societyType', 'Type of society (e.g. Residential, Mixed, Commercial)')}
        {field('registrationNo', 'Registration no')}
        {field('address', 'Address', { sx: { gridColumn: '1 / -1' }, multiline: true })}
        {field('city', 'City')}
        {field('state', 'State')}
        {field('pincode', 'PIN code')}
        {field('phone', 'Office phone')}
        {field('email', 'Office email', { sx: { gridColumn: '1 / -1' } })}
      </Box>
      {canEdit && <Button variant="contained" sx={{ mt: 2 }} onClick={() => save.mutate()} disabled={save.isPending}>Save profile</Button>}
    </Section>
  );
}

function Structure() {
  const canEdit = useCanEdit();
  return (
    <>
      <Section title="Unit types" subtitle="Name them the way your society does — Flat, Shop, Office, Duplex, Godown… Rates can differ per type.">
        <UnitTypesEditor base="/admin" canEdit={canEdit} />
      </Section>
      <Section title="Wings / buildings" subtitle="Group units wing-wise for reports, filters and wing-specific notices.">
        <WingsEditor base="/admin" canEdit={canEdit} />
      </Section>
    </>
  );
}

function BillingPrefs() {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCanEdit();
  const { data } = useSettings();
  const [f, setF] = useState<Row>({});
  useEffect(() => {
    const s = data?.settings;
    if (s) setF({
      gstRegistered: s.gst_registered, gstin: s.gstin ?? '', pan: s.pan ?? '', sacCode: s.sac_code ?? '', stateCode: s.state_code ?? '',
      gstMonthlyThreshold: s.gst_monthly_threshold, billPrefix: s.bill_prefix, receiptPrefix: s.receipt_prefix, dueDays: s.due_days,
      graceDays: s.grace_days ?? 0, interestRatePct: s.interest_rate_pct, interestGstRate: s.interest_gst_rate ?? 0, billingFrequency: s.billing_frequency,
      roundToRupee: !!s.round_to_rupee, upiVpa: s.upi_vpa ?? '', billNotes: s.bill_notes ?? '',
    });
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/settings', {
      ...f, gstMonthlyThreshold: Number(f.gstMonthlyThreshold), dueDays: Number(f.dueDays), graceDays: Number(f.graceDays),
      interestRatePct: Number(f.interestRatePct), interestGstRate: Number(f.interestGstRate),
    }),
    onSuccess: () => { toast.ok('Billing settings saved'); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  if (!data) return <Typography>Loading…</Typography>;
  const field = (k: string, label: string, extra: object = {}) => (
    <TextField label={label} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} disabled={!canEdit} {...extra} />
  );
  const grid = { display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' } };
  return (
    <>
      <Section title="Bills">
        <Box sx={grid}>
          <TextField select label="Billing frequency" value={f.billingFrequency ?? 'MONTHLY'} onChange={(e) => setF({ ...f, billingFrequency: e.target.value })} disabled={!canEdit}>
            <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
          </TextField>
          {field('dueDays', 'Pay within (days of bill date)', { type: 'number' })}
          {field('billPrefix', 'Bill number prefix')}
          {field('receiptPrefix', 'Receipt number prefix')}
          {field('upiVpa', 'Society UPI ID (if no bank account has one)')}
          <FormControlLabel control={<Checkbox checked={!!f.roundToRupee} disabled={!canEdit} onChange={(e) => setF({ ...f, roundToRupee: e.target.checked })} />} label="Round every line to the rupee" />
        </Box>
        <TextField label="Notes printed on every bill" value={f.billNotes ?? ''} onChange={(e) => setF({ ...f, billNotes: e.target.value })} disabled={!canEdit}
          multiline minRows={3} fullWidth sx={{ mt: 2 }} placeholder={'1. Please pay by the due date to avoid interest.\n2. Cheques in favour of "<Society name>".'} />
      </Section>
      <Section title="Interest on late payment">
        <Box sx={grid}>
          {field('interestRatePct', 'Interest % per year', { type: 'number' })}
          {field('graceDays', 'Grace days after due date', { type: 'number' })}
          {field('interestGstRate', 'GST on interest %', { type: 'number' })}
        </Box>
        <Typography variant="caption" color="text.secondary">Interest is billed on the next bill through the “Interest on arrears” charge head.</Typography>
      </Section>
      <Section title="GST">
        <Alert severity="info" sx={{ mb: 2 }}>
          GST on maintenance usually applies only when a member's charges exceed ₹7,500 per month. Heads marked “always charge GST” (e.g. parking, non-occupancy) are taxed regardless. Confirm with your CA.
        </Alert>
        <FormControlLabel control={<Checkbox checked={!!f.gstRegistered} disabled={!canEdit} onChange={(e) => setF({ ...f, gstRegistered: e.target.checked })} />} label="Society is GST registered" />
        <Box sx={{ ...grid, mt: 1 }}>
          {field('gstin', 'GSTIN')}
          {field('pan', 'PAN')}
          {field('sacCode', 'SAC code (shown on bill)')}
          {field('stateCode', 'State code (e.g. 27)')}
          {field('gstMonthlyThreshold', 'Exemption limit per month (₹)', { type: 'number' })}
        </Box>
      </Section>
      {canEdit && <Button variant="contained" size="large" onClick={() => save.mutate()} disabled={save.isPending}>Save billing settings</Button>}
    </>
  );
}

function Branding() {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCanEdit();
  const { patchSociety } = useAuth();
  const { data } = useSettings();
  const notices = useQuery({ queryKey: ['notices'], queryFn: () => api.get<Row>('/admin/notices').then((r) => r.data) });
  const [color, setColor] = useState('');
  const [mail, setMail] = useState(false);
  useEffect(() => { if (data) { setColor(data.society.brand_color ?? BRAND_COLORS[0].value); setMail(!!data.settings.email_notices); } }, [data]);
  const save = useMutation({
    mutationFn: () => api.put('/admin/settings', { brandColor: color, emailNotices: mail }),
    onSuccess: () => { toast.ok('Saved'); if (/^#[0-9a-fA-F]{6}$/.test(color)) patchSociety({ brandColor: color }); qc.invalidateQueries({ queryKey: ['settings'] }); qc.invalidateQueries({ queryKey: ['notices'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  if (!data) return <Typography>Loading…</Typography>;
  const configured = !!notices.data?.emailConfigured;
  return (
    <>
      <Section title="Brand colour" subtitle="Used for the sidebar, buttons and the header of printed bills.">
        <BrandPicker value={color} onChange={setColor} colors={BRAND_COLORS} />
        <Box sx={{ mt: 2, p: 2, borderRadius: 3, color: '#fff', maxWidth: 420, background: `linear-gradient(135deg, ${color}, #1a1f3a)` }}>
          <Typography fontWeight={750}>{data.society.name}</Typography>
          <Typography variant="body2" sx={{ opacity: 0.8 }}>{data.society.society_type}</Typography>
        </Box>
      </Section>
      <Section title="Email notices" subtitle="Optional. When on, publishing a notice can also email it to residents who have an email address.">
        <FormControlLabel control={<Checkbox checked={mail} disabled={!canEdit} onChange={(e) => setMail(e.target.checked)} />} label="Allow sending notices by email" />
        <Box sx={{ mt: 1 }}>
          {configured ? <Chip color="success" label="Mail server configured" />
            : <Alert severity="warning">No mail server is configured on this installation yet, so emails will not go out. Ask the platform administrator to set SPRING_MAIL_HOST / username / password.</Alert>}
        </Box>
      </Section>
      {canEdit && <Button variant="contained" size="large" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>}
    </>
  );
}

function Banks() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canEdit = ['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT'].includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ displayName: '', bankName: '', accountNumber: '', ifsc: '', upiVpa: '' });
  const banks = useQuery({ queryKey: ['bank-accounts'], queryFn: () => api.get<Row[]>('/admin/bank-accounts').then((r) => r.data) });
  const add = useMutation({
    mutationFn: () => api.post('/admin/bank-accounts', f),
    onSuccess: () => { toast.ok('Bank account added'); setOpen(false); qc.invalidateQueries({ queryKey: ['bank-accounts'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      {canEdit && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>Add bank account</Button>}
      <DataTable rows={banks.data} empty="Add the society's bank account so receipts and payments can be booked."
        columns={[
          { key: 'display_name', label: 'Account' },
          { key: 'bank_name', label: 'Bank' },
          { key: 'upi_vpa', label: 'UPI ID' },
          { key: 'is_default', label: '', render: (r) => (r.is_default ? <Chip size="small" label="Default" /> : '') },
          { key: 'balance', label: 'Book balance', align: 'right', render: (r) => money(r.balance) },
        ]} />
      <FormDialog open={open} title="Add bank account" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending}>
        <TextField label="Display name (e.g. SBI Current A/c)" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required />
        <TextField label="Bank" value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />
        <TextField label="Account number" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value })} />
        <TextField label="IFSC" value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value })} />
        <TextField label="UPI ID (VPA) members pay to" value={f.upiVpa} onChange={(e) => setF({ ...f, upiVpa: e.target.value })} />
      </FormDialog>
    </>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session } = useAuth();
  const canEdit = ['CHAIRMAN', 'SECRETARY'].includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', role: 'ACCOUNTANT', password: '' });
  const [creds, setCreds] = useState<Row | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<Row[]>('/admin/users').then((r) => r.data) });
  const add = useMutation({
    mutationFn: () => api.post<Row>('/admin/users', f).then((r) => r.data),
    onSuccess: (d) => { setOpen(false); setCreds({ email: f.email, ...d }); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const toggle = useMutation({
    mutationFn: (u: Row) => api.put(`/admin/users/${u.id}/active`, null, { params: { value: !u.is_active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (e) => toast.fail(errMsg(e)),
  });
  return (
    <>
      {canEdit && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setOpen(true)}>Add user</Button>}
      <DataTable rows={users.data} dense
        columns={[
          { key: 'full_name', label: 'Name' },
          { key: 'email', label: 'Email' },
          { key: 'role', label: 'Role' },
          { key: 'is_active', label: 'Status', render: (r) => <Chip size="small" label={r.is_active ? 'Active' : 'Disabled'} color={r.is_active ? 'success' : 'default'} /> },
          { key: 'act', label: '', render: (r) => (canEdit ? <Button size="small" onClick={() => toggle.mutate(r)}>{r.is_active ? 'Disable' : 'Enable'}</Button> : null) },
        ]} />
      <FormDialog open={open} title="Add user" onClose={() => setOpen(false)} onSubmit={() => add.mutate()} busy={add.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <TextField select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          {['CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT', 'AUDITOR'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
        <TextField label="Initial password (optional, 8+ chars)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </FormDialog>
      <FormDialog open={!!creds} title="User added" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <Box>Email: <b>{creds?.email}</b></Box>
        {creds?.temporaryPassword
          ? <Box>Temporary password (shown once): <b>{creds.temporaryPassword}</b></Box>
          : <Box>This person already had an account and can use their existing password.</Box>}
      </FormDialog>
    </>
  );
}
