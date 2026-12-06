import { Alert, Box, Button, Chip, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errMsg, dateStr, Row } from '../../api';
import { FormDialog, PageHeader, Section, StatusChip, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { useAuth } from '../../auth';

const REL: Record<string, string> = { OWNER: 'Owner', CO_OWNER: 'Co-owner', FAMILY: 'Family member', TENANT: 'Tenant' };

/** Resident's own details, their units, and family members they have given view access to. */
export default function MemberProfile() {
  const qc = useQueryClient();
  const { replaceToken, logout } = useAuth();
  const toast = useToast();
  const prof = useQuery({ queryKey: ['member-profile'], queryFn: () => api.get<Row>('/member/profile').then((r) => r.data) });
  const [me, setMe] = useState({ fullName: '', phone: '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [fam, setFam] = useState<{ propertyId: string; fullName: string; phone: string; email: string } | null>(null);
  useEffect(() => { if (prof.data) setMe({ fullName: prof.data.user.full_name ?? '', phone: prof.data.user.phone ?? '' }); }, [prof.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['member-profile'] });

  const save = useMutation({ mutationFn: () => api.put('/member/profile', me), onSuccess: () => { toast.ok('Profile saved'); refresh(); }, onError: (e) => toast.fail(errMsg(e)) });
  const changePw = useMutation({
    mutationFn: () => { if (pw.newPassword !== pw.confirm) throw new Error('New passwords do not match'); return api.post('/auth/change-password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword }); },
    // The server signs out every other device and returns a fresh token for this one.
    onSuccess: (r) => { replaceToken(r.data.token); toast.ok('Password changed. Other devices have been signed out.'); setPw({ currentPassword: '', newPassword: '', confirm: '' }); },
    onError: (e) => toast.fail(e instanceof Error && !('isAxiosError' in e) ? e.message : errMsg(e)),
  });
  const addFam = useMutation({
    mutationFn: () => api.post('/member/family', { ...fam, propertyId: Number(fam!.propertyId) }),
    onSuccess: () => { toast.ok('Sent to the society for approval'); setFam(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const removeFam = useMutation({ mutationFn: (id: number) => api.delete(`/member/family/${id}`), onSuccess: () => { toast.ok('Access removed'); refresh(); }, onError: (e) => toast.fail(errMsg(e)) });
  const cancelReq = useMutation({ mutationFn: (id: number) => api.delete(`/member/family-requests/${id}`), onSuccess: refresh, onError: (e) => toast.fail(errMsg(e)) });

  if (!prof.data) return <Typography>Loading…</Typography>;
  const d = prof.data;
  const owned = (d.units as Row[]).filter((u) => u.relation === 'OWNER' || u.relation === 'CO_OWNER');

  return (
    <>
      <PageHeader title="My profile & family" subtitle="Your contact details, your units, and who in your family can view them" />
      <Section title="My details" subtitle="You can sign in with your email or this mobile number.">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ maxWidth: 720 }}>
          <TextField label="Full name" value={me.fullName} onChange={(e) => setMe({ ...me, fullName: e.target.value })} sx={{ flex: 1 }} />
          <TextField label="Mobile number" value={me.phone} onChange={(e) => setMe({ ...me, phone: e.target.value })} sx={{ flex: 1 }} />
          <TextField label="Email" value={d.user.email} disabled sx={{ flex: 1 }} helperText="Ask the society office to change" />
        </Stack>
        <Button variant="contained" sx={{ mt: 2 }} onClick={() => save.mutate()} disabled={save.isPending}>Save details</Button>
      </Section>

      <Section title="My units">
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {(d.units as Row[]).map((u) => <Chip key={u.id} label={`${u.unit} · ${REL[u.relation] ?? u.relation}${u.unit_type_name ? ` · ${u.unit_type_name}` : ''}`} />)}
          {d.units.length === 0 && <Typography color="text.secondary">No unit linked to your login yet.</Typography>}
        </Stack>
      </Section>

      <Section title="Family members with access" subtitle={owned.length ? 'Family members can view bills, ledger and notices of your unit. The society approves each request.' : 'Only owners and co-owners can add family members.'}>
        {owned.length > 0 && <Button variant="outlined" sx={{ mb: 2 }} onClick={() => setFam({ propertyId: String(owned[0].id), fullName: '', phone: '', email: '' })}>Add family member</Button>}
        <DataTable rows={d.family} dense empty="No family members added."
          columns={[
            { key: 'full_name', label: 'Name' },
            { key: 'unit', label: 'Unit' },
            { key: 'phone', label: 'Mobile' },
            { key: 'email', label: 'Email' },
            { key: 'from_date', label: 'Since', render: (r) => dateStr(r.from_date) },
            { key: 'x', label: '', align: 'right', render: (r) => owned.length ? <Tooltip title="Remove access"><IconButton size="small" onClick={() => removeFam.mutate(r.link_id)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></Tooltip> : null },
          ]} />
        {(d.familyRequests as Row[]).length > 0 && (
          <Stack spacing={1} sx={{ mt: 2 }}>
            {(d.familyRequests as Row[]).map((r) => (
              <Alert key={r.id} severity={r.status === 'PENDING' ? 'info' : 'warning'} action={<Button size="small" color="inherit" onClick={() => cancelReq.mutate(r.id)}>{r.status === 'PENDING' ? 'Cancel' : 'Dismiss'}</Button>}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <span><b>{r.full_name}</b> for {r.unit}</span><StatusChip status={r.status} />
                  {r.note && <span>— {r.note}</span>}
                </Stack>
              </Alert>
            ))}
          </Stack>
        )}
      </Section>

      <Section title="Change password">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ maxWidth: 720 }}>
          <TextField type="password" label="Current password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} sx={{ flex: 1 }} />
          <TextField type="password" label="New password (8+)" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} sx={{ flex: 1 }} />
          <TextField type="password" label="Confirm" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} sx={{ flex: 1 }} />
        </Stack>
        <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
          <Button variant="outlined" onClick={() => changePw.mutate()} disabled={changePw.isPending || !pw.newPassword}>Change password</Button>
          <Button color="inherit" onClick={() => api.post('/auth/logout-all').then(logout).catch((e) => toast.fail(errMsg(e)))}>Sign out on all devices</Button>
        </Stack>
      </Section>

      {fam && (
        <FormDialog open title="Add family member" onClose={() => setFam(null)} onSubmit={() => addFam.mutate()} busy={addFam.isPending} submitLabel="Send for approval">
          <Typography variant="body2" color="text.secondary">They get their own login (view only) once the society approves.</Typography>
          {owned.length > 1 && (
            <TextField select label="Unit" value={fam.propertyId} onChange={(e) => setFam({ ...fam, propertyId: e.target.value })}>
              {owned.map((u) => <MenuItem key={u.id} value={String(u.id)}>{u.unit}</MenuItem>)}
            </TextField>
          )}
          <TextField label="Full name" value={fam.fullName} onChange={(e) => setFam({ ...fam, fullName: e.target.value })} required />
          <TextField label="Mobile number" value={fam.phone} onChange={(e) => setFam({ ...fam, phone: e.target.value })} required />
          <TextField label="Email" type="email" value={fam.email} onChange={(e) => setFam({ ...fam, email: e.target.value })} required />
        </FormDialog>
      )}
    </>
  );
}
