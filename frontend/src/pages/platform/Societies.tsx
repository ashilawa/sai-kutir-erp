import {
  Alert, Avatar, Box, Button, Card, CardActionArea, CardContent, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, IconButton, InputAdornment, MenuItem, Radio, RadioGroup, Stack, Step, StepLabel, Stepper, TextField, Typography,
} from '@mui/material';
import DomainAddRoundedIcon from '@mui/icons-material/DomainAddRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, errMsg, Row } from '../../api';
import { PageHeader, StatCard, StatusChip, useToast } from '../../components/common';
import { BrandPicker, CATEGORY_LABEL, UNIT_PRESETS } from '../../components/StructureEditors';
import { initials } from '../../components/Layout';
import { BRAND_COLORS } from '../../theme';
import { SocietyLogo } from '../../components/Brand';

const SOCIETY_TYPES = ['Residential', 'Mixed (residential + commercial)', 'Commercial', 'Row houses / bungalows'];
const STEPS = ['Society details', 'Structure', 'Billing', 'Admin & branding'];

const blank = () => ({
  name: '', societyType: 'Residential', customType: '', registrationNo: '', address: '', city: '', state: 'Maharashtra', pincode: '',
  email: '', phone: '', gstRegistered: false, gstin: '', pan: '',
  unitTypes: UNIT_PRESETS.Residential.map((u) => ({ ...u })), newType: '', newCategory: 'RESIDENTIAL',
  wings: [] as string[], newWing: '',
  billingFrequency: 'QUARTERLY', dueDays: '15', interestRatePct: '21', chargeTemplate: 'MH_CHS',
  planCode: 'TRIAL', brandColor: BRAND_COLORS[0].value, adminName: '', adminEmail: '', adminPassword: '',
});

export default function Societies() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Row | null>(null);
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['platform-societies'], queryFn: () => api.get<Row[]>('/platform/societies').then((r) => r.data) });
  const stats = useQuery({ queryKey: ['platform-stats'], queryFn: () => api.get<Row>('/platform/stats').then((r) => r.data) });
  const rows = useMemo(() => (list.data ?? []).filter((s) => `${s.name} ${s.city ?? ''}`.toLowerCase().includes(q.toLowerCase())), [list.data, q]);

  return (
    <>
      <PageHeader title="Societies" subtitle="Every housing society on GrihaSetu"
        actions={<Button variant="contained" startIcon={<DomainAddRoundedIcon />} onClick={() => setOpen(true)}>Onboard a society</Button>} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 3 }}>
        <StatCard label="Societies" value={stats.data?.societies ?? '–'} icon={<DomainAddRoundedIcon />} />
        <StatCard label="Active" value={stats.data?.active ?? '–'} icon={<CheckCircleRoundedIcon />} color="#2e7d32" />
        <StatCard label="Users" value={stats.data?.users ?? '–'} icon={<PeopleAltRoundedIcon />} color="#00897b" />
        <StatCard label="Resident logins" value={stats.data?.members ?? '–'} icon={<ApartmentRoundedIcon />} color="#5e35b1" />
      </Box>
      <TextField placeholder="Search societies" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 2, width: { xs: '100%', sm: 340 } }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' } }}>
        {rows.map((s) => (
          <Card key={s.id}>
            <CardActionArea onClick={() => nav(`/platform/societies/${s.id}`)} sx={{ height: '100%' }}>
              <Box sx={{ height: 6, bgcolor: s.brand_color ?? 'primary.main' }} />
              <CardContent>
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
                  {s.logo_version ? <SocietyLogo societyId={s.id} version={s.logo_version} size={40} name={s.name} />
                    : <Avatar sx={{ bgcolor: s.brand_color ?? 'primary.main', fontWeight: 700 }}>{initials(s.name)}</Avatar>}
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography fontWeight={700} noWrap>{s.name}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>{s.society_type}{s.city ? ` · ${s.city}` : ''}</Typography>
                  </Box>
                  <StatusChip status={s.status} />
                </Stack>
                <Stack direction="row" spacing={1}>
                  <Chip size="small" variant="outlined" label={s.plan ?? 'No plan'} />
                  <Chip size="small" variant="outlined" label={`${s.users} users`} />
                  <Chip size="small" variant="outlined" label={`Since ${dateStr(s.created_at)}`} />
                </Stack>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Box>
      {open && <OnboardWizard onClose={() => setOpen(false)} onDone={(d) => { setOpen(false); setResult(d); }} />}
      <Dialog open={!!result} onClose={() => setResult(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Society created 🎉</DialogTitle>
        <DialogContent>
          <Alert severity="success" sx={{ mb: 2 }}>Accounts, financial year, unit types, wings and charge heads are ready.</Alert>
          <Typography>Admin login: <b>{result?.adminEmail}</b></Typography>
          {result?.temporaryPassword
            ? <Typography sx={{ mt: 1 }}>Temporary password (shown once): <b>{result.temporaryPassword}</b></Typography>
            : <Typography sx={{ mt: 1 }}>This person already had a login and keeps their password.</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResult(null)}>Close</Button>
          <Button variant="contained" onClick={() => { const id = result?.societyId; setResult(null); nav(`/platform/societies/${id}`); }}>Open configuration</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function OnboardWizard({ onClose, onDone }: { onClose: () => void; onDone: (r: Row) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [f, setF] = useState(blank());
  const set = (patch: Partial<ReturnType<typeof blank>>) => setF((x) => ({ ...x, ...patch }));
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get<Row[]>('/platform/plans').then((r) => r.data) });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<Row[]>('/platform/templates').then((r) => r.data) });

  const create = useMutation({
    mutationFn: () => api.post<Row>('/platform/societies', {
      name: f.name, societyType: f.societyType === 'Other' ? f.customType : f.societyType, registrationNo: f.registrationNo,
      address: f.address, city: f.city, state: f.state, pincode: f.pincode, email: f.email, phone: f.phone,
      gstRegistered: f.gstRegistered, gstin: f.gstin, pan: f.pan,
      unitTypes: f.unitTypes.map((u) => ({ name: u.name, category: u.category })), wings: f.wings,
      billingFrequency: f.billingFrequency, dueDays: Number(f.dueDays), interestRatePct: Number(f.interestRatePct),
      chargeTemplate: f.chargeTemplate, planCode: f.planCode, brandColor: f.brandColor,
      adminName: f.adminName, adminEmail: f.adminEmail, adminPassword: f.adminPassword || null,
    }).then((r) => r.data),
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ['platform-societies'] }); qc.invalidateQueries({ queryKey: ['platform-stats'] }); onDone(d); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const valid = [
    f.name.trim().length > 1 && (f.societyType !== 'Other' || f.customType.trim().length > 0),
    f.unitTypes.length > 0,
    true,
    f.adminName.trim().length > 0 && /.+@.+\..+/.test(f.adminEmail),
  ];

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center' }}>
        <Box sx={{ flex: 1 }}>Onboard a society</Box>
        <IconButton onClick={onClose}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent>
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 3, mt: 1 }}>
          {STEPS.map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}
        </Stepper>

        {step === 0 && (
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField label="Society name" value={f.name} onChange={(e) => set({ name: e.target.value })} required sx={{ gridColumn: '1 / -1' }} autoFocus />
            <TextField select label="Type of society" value={f.societyType}
              onChange={(e) => { const t = e.target.value; set({ societyType: t, unitTypes: (UNIT_PRESETS[t] ?? f.unitTypes).map((u) => ({ ...u })) }); }}>
              {[...SOCIETY_TYPES, 'Other'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            {f.societyType === 'Other'
              ? <TextField label="Describe the type (e.g. Senior living, IT park)" value={f.customType} onChange={(e) => set({ customType: e.target.value })} required />
              : <TextField label="Registration no" value={f.registrationNo} onChange={(e) => set({ registrationNo: e.target.value })} />}
            {f.societyType === 'Other' && <TextField label="Registration no" value={f.registrationNo} onChange={(e) => set({ registrationNo: e.target.value })} />}
            <TextField label="Address" value={f.address} onChange={(e) => set({ address: e.target.value })} sx={{ gridColumn: '1 / -1' }} />
            <TextField label="City" value={f.city} onChange={(e) => set({ city: e.target.value })} />
            <TextField label="State" value={f.state} onChange={(e) => set({ state: e.target.value })} />
            <TextField label="PIN code" value={f.pincode} onChange={(e) => set({ pincode: e.target.value })} />
            <TextField label="Office phone" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
            <TextField label="Office email" value={f.email} onChange={(e) => set({ email: e.target.value })} sx={{ gridColumn: '1 / -1' }} />
          </Box>
        )}

        {step === 1 && (
          <Stack spacing={3}>
            <Box>
              <Typography variant="subtitle1">Unit types</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                What kinds of units does this society have? Give them any name — billing rates can differ per type.
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {f.unitTypes.map((u, i) => (
                  <Chip key={i} label={`${u.name} · ${CATEGORY_LABEL[u.category]}`} color={u.category === 'COMMERCIAL' ? 'secondary' : u.category === 'RESIDENTIAL' ? 'primary' : 'default'}
                    onDelete={() => set({ unitTypes: f.unitTypes.filter((_, j) => j !== i) })} />
                ))}
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }}>
                <TextField label="Add a unit type" value={f.newType} onChange={(e) => set({ newType: e.target.value })} sx={{ flex: 1 }} />
                <TextField select label="Category" value={f.newCategory} onChange={(e) => set({ newCategory: e.target.value })} sx={{ minWidth: 170 }}>
                  {Object.entries(CATEGORY_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                </TextField>
                <Button variant="outlined" disabled={!f.newType.trim()} onClick={() => set({ unitTypes: [...f.unitTypes, { name: f.newType.trim(), category: f.newCategory }], newType: '' })}>Add</Button>
              </Stack>
            </Box>
            <Box>
              <Typography variant="subtitle1">Wings / buildings</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Optional. Used to group units, filter reports and send notices wing-wise.</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {f.wings.map((w, i) => <Chip key={i} label={w} onDelete={() => set({ wings: f.wings.filter((_, j) => j !== i) })} />)}
              </Stack>
              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <TextField label="Wing name (e.g. A, Krishna, Tower 2)" value={f.newWing} onChange={(e) => set({ newWing: e.target.value })} sx={{ flex: 1 }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && f.newWing.trim()) set({ wings: [...f.wings, f.newWing.trim()], newWing: '' }); }} />
                <Button variant="outlined" disabled={!f.newWing.trim()} onClick={() => set({ wings: [...f.wings, f.newWing.trim()], newWing: '' })}>Add</Button>
              </Stack>
            </Box>
          </Stack>
        )}

        {step === 2 && (
          <Stack spacing={2.5}>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
              <TextField select label="Billing frequency" value={f.billingFrequency} onChange={(e) => set({ billingFrequency: e.target.value })}>
                <MenuItem value="MONTHLY">Monthly</MenuItem><MenuItem value="QUARTERLY">Quarterly</MenuItem>
              </TextField>
              <TextField label="Pay within (days)" type="number" value={f.dueDays} onChange={(e) => set({ dueDays: e.target.value })} />
              <TextField label="Interest on arrears % p.a." type="number" value={f.interestRatePct} onChange={(e) => set({ interestRatePct: e.target.value })} />
            </Box>
            <FormControlLabel control={<Checkbox checked={f.gstRegistered} onChange={(e) => set({ gstRegistered: e.target.checked })} />} label="Society is registered for GST" />
            {f.gstRegistered && (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <TextField label="GSTIN" value={f.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
                <TextField label="PAN" value={f.pan} onChange={(e) => set({ pan: e.target.value.toUpperCase() })} />
              </Box>
            )}
            <Box>
              <Typography variant="subtitle1" sx={{ mb: 1 }}>Starting charge heads</Typography>
              <RadioGroup value={f.chargeTemplate} onChange={(e) => set({ chargeTemplate: e.target.value })}>
                {(templates.data ?? []).map((t) => (
                  <FormControlLabel key={t.code} value={t.code} control={<Radio />} sx={{ alignItems: 'flex-start', mb: 1 }}
                    label={<Box><Typography fontWeight={650}>{t.code === 'MH_CHS' ? 'Maharashtra CHS (like Sai Kutir)' : t.code === 'BASIC' ? 'Basic residential' : 'Commercial complex'}</Typography>
                      <Typography variant="body2" color="text.secondary">{t.description}</Typography></Box>} />
                ))}
                <FormControlLabel value="NONE" control={<Radio />} label={<Typography fontWeight={650}>Start empty — I'll set charges myself</Typography>} />
              </RadioGroup>
              <Typography variant="caption" color="text.secondary">All rates can be changed later under Billing setup.</Typography>
            </Box>
          </Stack>
        )}

        {step === 3 && (
          <Stack spacing={2.5}>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label="Chairman / admin name" value={f.adminName} onChange={(e) => set({ adminName: e.target.value })} required />
              <TextField label="Admin email" type="email" value={f.adminEmail} onChange={(e) => set({ adminEmail: e.target.value })} required />
              <TextField label="Initial password (blank = generate)" value={f.adminPassword} onChange={(e) => set({ adminPassword: e.target.value })} />
              <TextField select label="Plan" value={f.planCode} onChange={(e) => set({ planCode: e.target.value })}>
                {(plans.data ?? []).map((p) => <MenuItem key={p.code} value={p.code}>{p.name}{Number(p.price_monthly) > 0 ? ` — ₹${p.price_monthly}/month` : ''}</MenuItem>)}
              </TextField>
            </Box>
            <Box>
              <Typography variant="subtitle1" sx={{ mb: 1 }}>Brand colour</Typography>
              <BrandPicker value={f.brandColor} onChange={(v) => set({ brandColor: v })} colors={BRAND_COLORS} />
              <Box sx={{ mt: 2, p: 2, borderRadius: 3, color: '#fff', background: `linear-gradient(135deg, ${f.brandColor}, #1a1f3a)` }}>
                <Typography fontWeight={750}>{f.name || 'Your society'}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.8 }}>{f.societyType === 'Other' ? f.customType : f.societyType} · {f.unitTypes.length} unit types · {f.wings.length} wings</Typography>
              </Box>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
        <Box sx={{ flex: 1 }} />
        {step < STEPS.length - 1
          ? <Button variant="contained" disabled={!valid[step]} onClick={() => setStep(step + 1)}>Continue</Button>
          : <Button variant="contained" disabled={!valid[3] || create.isPending} onClick={() => create.mutate()}>{create.isPending ? 'Creating…' : 'Create society'}</Button>}
      </DialogActions>
    </Dialog>
  );
}
