import { Alert, Box, Button, Card, CardContent, Chip, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, Row } from '../../api';
import { approvalMessage, useApprovalRules } from '../../components/approvalRules';
import { FormDialog, PageHeader, StatusChip, useToast } from '../../components/common';
import { when } from '../../components/TicketThread';

const REL: Record<string, string> = { OWNER: 'Owner', CO_OWNER: 'Co-owner', FAMILY: 'Family member' };

/** Owner sign-ups from the portal and family-access requests raised by owners, waiting for the committee. */
export default function Approvals() {
  const qc = useQueryClient();
  const toast = useToast();
  const rules = useApprovalRules();
  const canApprove = (r: Row) => rules.can(r.relation === 'FAMILY' ? 'ACCESS_FAMILY' : 'ACCESS_OWNER');
  const [status, setStatus] = useState('PENDING');
  const [approve, setApprove] = useState<Row | null>(null);
  const [form, setForm] = useState({ propertyId: '', relation: 'OWNER' });
  const [reject, setReject] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const [creds, setCreds] = useState<Row | null>(null);

  const list = useQuery({ queryKey: ['access-requests', status], queryFn: () => api.get<Row[]>('/admin/access-requests', { params: { status } }).then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: !!approve });
  const refresh = () => { ['access-requests', 'access-pending', 'members', 'users', 'properties'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); };

  const doApprove = useMutation({
    mutationFn: () => api.post<Row>(`/admin/access-requests/${approve!.id}/approve`, { propertyId: form.propertyId ? Number(form.propertyId) : null, relation: form.relation }).then((r) => r.data),
    onSuccess: (d) => { setApprove(null); refresh(); if (d.temporaryPassword) setCreds(d); else toast.ok(approvalMessage(d, 'Approved — they can sign in now')); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const doReject = useMutation({
    mutationFn: () => api.post(`/admin/access-requests/${reject!.id}/reject`, { note }),
    onSuccess: () => { toast.ok('Request rejected'); setReject(null); setNote(''); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const open = (r: Row) => { setForm({ propertyId: r.property_id ? String(r.property_id) : '', relation: r.relation }); setApprove(r); };

  return (
    <>
      <PageHeader title="Approvals" subtitle="Residents who requested access on the portal, and family members owners want to give access to. Who can approve is set in Settings → Approval rules." />
      <Tabs value={status} onChange={(_, v) => setStatus(v)} sx={{ mb: 2 }}>
        <Tab value="PENDING" label="Waiting" /><Tab value="APPROVED" label="Approved" /><Tab value="REJECTED" label="Rejected" />
      </Tabs>
      {list.data?.length === 0 && <Alert severity="success">Nothing waiting for approval.</Alert>}
      <Stack spacing={1.5}>
        {(list.data ?? []).map((r) => (
          <Card key={r.id}>
            <CardContent>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700}>{r.full_name}</Typography>
                    <Chip size="small" color={r.kind === 'FAMILY' ? 'secondary' : 'primary'} variant="outlined"
                      label={r.kind === 'FAMILY' ? `Family of ${r.requested_by_name ?? 'owner'}` : `${REL[r.relation]} sign-up`} />
                    {r.status !== 'PENDING' && <StatusChip status={r.status} />}
                    {r.email_verified && <Chip size="small" color="success" variant="outlined" label="E-mail verified" />}
                    {Number(r.other_societies) > 0 && <Chip size="small" variant="outlined" label={`Already in ${r.other_societies} other society`} />}
                    {r.status === 'PENDING' && Number(r.approvals) > 0 && <Chip size="small" color="warning" label={`${r.approvals} approval(s) so far: ${r.approved_by_names}`} />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    Unit <b>{r.unit ?? r.unit_text ?? '—'}</b>{!r.property_id && r.unit_text ? ' (no matching unit — pick one when approving)' : ''} · {r.phone} · {r.email}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {r.current_owners ? `Current owners on record: ${r.current_owners} · ` : r.property_id ? 'No owner on record yet · ' : ''}
                    Requested {when(r.created_at)}{r.decided_by_name ? ` · ${r.status === 'APPROVED' ? 'approved' : 'rejected'} by ${r.decided_by_name} ${when(r.decided_at)}` : ''}
                    {r.note ? ` · “${r.note}”` : ''}
                  </Typography>
                </Box>
                {canApprove(r) && r.status === 'PENDING' && (
                  <Stack direction="row" spacing={1}>
                    <Button color="error" onClick={() => setReject(r)}>Reject</Button>
                    <Button variant="contained" onClick={() => open(r)}>Approve</Button>
                  </Stack>
                )}
              </Stack>
            </CardContent>
          </Card>
        ))}
      </Stack>

      {approve && (
        <FormDialog open title={`Approve ${approve.full_name}`} onClose={() => setApprove(null)} onSubmit={() => doApprove.mutate()} busy={doApprove.isPending} submitLabel="Approve access">
          <Typography variant="body2" color="text.secondary">
            Check the name against the society register before approving. {approve.kind === 'FAMILY'
              ? 'A login is created for the family member; they can view the unit\'s bills and ledger but not change anything.'
              : 'They will see this unit\'s bills, ledger and payments, and can add vehicles and family members.'}
          </Typography>
          <TextField select label="Unit" value={form.propertyId} onChange={(e) => setForm({ ...form, propertyId: e.target.value })} required>
            {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}{p.owners ? ` · ${p.owners}` : ''}</MenuItem>)}
          </TextField>
          <TextField select label="As" value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })}>
            {Object.entries(REL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
        </FormDialog>
      )}
      <FormDialog open={!!reject} title="Reject request" onClose={() => setReject(null)} onSubmit={() => doReject.mutate()} busy={doReject.isPending} submitLabel="Reject">
        <TextField label="Reason (shown to the person)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
      </FormDialog>
      <FormDialog open={!!creds} title="Access approved" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <Typography>A login was created for <b>{creds?.email}</b>.</Typography>
        <Typography>Temporary password (shown once): <b>{creds?.temporaryPassword}</b></Typography>
        <Typography variant="body2" color="text.secondary">Share it with them privately; they can change it from My profile after signing in.</Typography>
      </FormDialog>
    </>
  );
}
