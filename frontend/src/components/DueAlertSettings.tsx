import { Alert, Box, Button, FormControlLabel, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errMsg, Row } from '../api';
import { COMMITTEE_ROLES, hasRole, useAuth } from '../auth';
import { useToast } from './common';

/** Settings → Notifications: reminder window and channels for AMC renewals and investment maturities. */
export default function DueAlertSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = hasRole(useAuth().session, COMMITTEE_ROLES);
  const q = useQuery({ queryKey: ['due-alert-settings'], queryFn: () => api.get<Row>('/admin/due-alerts/settings').then((r) => r.data) });
  const [f, setF] = useState({ days: '60', email: false });
  useEffect(() => { if (q.data) setF({ days: String(q.data.days), email: !!q.data.email }); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<Row>('/admin/due-alerts/settings', { days: Number(f.days), email: f.email }).then((r) => r.data),
    onSuccess: () => { toast.ok('Reminder settings saved'); qc.invalidateQueries({ queryKey: ['due-alert-settings'] }); qc.invalidateQueries({ queryKey: ['due-alerts'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  if (!q.data) return null;
  return (
    <Box sx={{ p: 2, borderRadius: 3, border: '1px solid', borderColor: 'divider', bgcolor: '#fff' }}>
      <Typography fontWeight={700}>AMC & investment reminders</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Committee members see due items on the dashboard and in a pop-up when they sign in. Reminders continue until each item is renewed, withdrawn or cancelled.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <TextField type="number" size="small" label="Remind from (days before)" value={f.days} disabled={!canEdit}
          onChange={(e) => setF({ ...f, days: e.target.value })} inputProps={{ min: 7, max: 180 }} sx={{ width: 210 }} />
        <FormControlLabel disabled={!canEdit} control={<Switch checked={f.email} onChange={(e) => setF({ ...f, email: e.target.checked })} />}
          label="Daily e-mail digest to committee members" />
        <Tooltip title="Needs a WhatsApp Business API provider; this switch becomes available once it is integrated.">
          <span><FormControlLabel disabled control={<Switch checked={false} />} label="WhatsApp (coming soon)" /></span>
        </Tooltip>
        {canEdit && <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>}
      </Stack>
      {f.email && !q.data.emailReady && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>E-mail is not configured on the server yet, so digests will wait in the outbox as “not configured”.</Alert>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        E-mails go out at 7:30 am when an item first enters the window, then 45, 30, 15, 7, 3 and 1 days before, on the day, and weekly while overdue.
      </Typography>
    </Box>
  );
}
