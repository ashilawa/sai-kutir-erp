import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errMsg, money } from '../api';
import { MANAGER_ROLES, ROLE_LABEL, hasRole, useAuth } from '../auth';
import { ACTION_LABEL, ApprovalPolicy, useApprovalRules } from './approvalRules';
import { useToast } from './common';

const HELP: Record<string, string> = {
  ACCESS_OWNER: 'A resident who registered as owner / co-owner gets to see the unit’s bills, ledger and payments.',
  ACCESS_FAMILY: 'A family member gets view-only access to the unit (requested by the owner or by themselves).',
  EXPENSE: 'A draft expense voucher is posted to the books only after approval.',
  ADJUSTMENT: 'A credit / debit note changes what a member owes; it is posted only after approval.',
};

/** Settings → Approval rules: approver roles, maker / checker and multi-level approval per item type. */
export default function ApprovalRulesEditor() {
  const rules = useApprovalRules();
  const canEdit = hasRole(useAuth().session, MANAGER_ROLES);
  if (!rules.data) return <Typography>Loading…</Typography>;
  const holders = Object.fromEntries(rules.data.holders.map((h) => [h.role, Number(h.n)]));
  return (
    <Stack spacing={2}>
      <Alert severity="info">
        Accounting control: choose who may approve each kind of request, whether the person who created an item may also approve it
        (maker / checker), and whether larger amounts need a second or third approver. Every approval is recorded with the approver’s name.
        {!canEdit && ' Only a Super admin or Admin can change these rules.'}
      </Alert>
      {rules.data.policies.map((p) => <PolicyCard key={p.action} p={p} roles={rules.data!.approverRoles} holders={holders} canEdit={canEdit} />)}
    </Stack>
  );
}

function PolicyCard({ p, roles, holders, canEdit }: { p: ApprovalPolicy; roles: string[]; holders: Record<string, number>; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ approverRoles: p.approverRoles, makerChecker: p.makerChecker, approvalsRequired: p.approvalsRequired, thresholdAmount: p.thresholdAmount == null ? '' : String(p.thresholdAmount) });
  const money_ = p.action === 'EXPENSE' || p.action === 'ADJUSTMENT';
  const save = useMutation({
    mutationFn: () => api.put(`/admin/approval-policies/${p.action}`, { ...f, thresholdAmount: f.thresholdAmount === '' ? null : Number(f.thresholdAmount) }),
    onSuccess: () => { toast.ok('Approval rule saved'); qc.invalidateQueries({ queryKey: ['approval-policies'] }); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const toggle = (r: string) => setF({ ...f, approverRoles: f.approverRoles.includes(r) ? f.approverRoles.filter((x) => x !== r) : [...f.approverRoles, r] });
  const summary = `${f.approvalsRequired > 1 ? `${f.approvalsRequired} different approvers` : 'One approver'}${money_ && f.approvalsRequired > 1 && f.thresholdAmount ? ` above ${money(Number(f.thresholdAmount))} (one below)` : ''}${f.makerChecker ? ' · maker cannot approve own entry' : ''}`;
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <Box sx={{ flex: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography fontWeight={700}>{ACTION_LABEL[p.action]}</Typography>
            <Chip size="small" label={p.custom ? 'Custom' : 'Default'} variant="outlined" />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{HELP[p.action]}</Typography>
          <Typography variant="caption" color="text.secondary">Who can approve or reject</Typography>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.75} sx={{ mt: 0.5 }}>
            {roles.map((r) => (
              <Chip key={r} size="small" disabled={!canEdit} onClick={() => toggle(r)}
                color={f.approverRoles.includes(r) ? 'primary' : 'default'} variant={f.approverRoles.includes(r) ? 'filled' : 'outlined'}
                label={`${ROLE_LABEL[r] ?? r} (${holders[r] ?? 0})`} />
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{summary}</Typography>
        </Box>
        <Stack spacing={1.5} sx={{ width: { md: 280 } }}>
          <TextField select size="small" label="Approvals required" value={f.approvalsRequired} disabled={!canEdit}
            onChange={(e) => setF({ ...f, approvalsRequired: Number(e.target.value) })}>
            {[1, 2, 3].map((n) => <MenuItem key={n} value={n}>{n === 1 ? '1 (single approval)' : `${n} different people`}</MenuItem>)}
          </TextField>
          {money_ && f.approvalsRequired > 1 && (
            <TextField size="small" label="Only above amount (₹, optional)" value={f.thresholdAmount} disabled={!canEdit}
              onChange={(e) => setF({ ...f, thresholdAmount: e.target.value.replace(/[^\d.]/g, '') })} helperText="Below this, one approval is enough" />
          )}
          <FormControlLabel disabled={!canEdit} control={<Checkbox checked={f.makerChecker} onChange={(e) => setF({ ...f, makerChecker: e.target.checked })} />}
            label={<Typography variant="body2">Maker / checker — creator cannot approve</Typography>} />
          {canEdit && <Button variant="outlined" onClick={() => save.mutate()} disabled={save.isPending || f.approverRoles.length === 0}>Save rule</Button>}
        </Stack>
      </Stack>
    </Paper>
  );
}
