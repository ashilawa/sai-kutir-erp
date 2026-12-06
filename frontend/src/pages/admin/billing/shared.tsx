import { alpha, Box, Paper, Stack, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode } from 'react';
import { api, Row } from '../../../api';
import { COMMITTEE_ROLES, hasRole, useAuth, WRITE_ROLES, APPROVER_ROLES } from '../../../auth';
import { useApprovalRules } from '../../../components/approvalRules';

export function usePerms() {
  const { session } = useAuth();
  const rules = useApprovalRules();
  // approver = may decide bill adjustments; canExpense = may approve expense vouchers (per the society's approval rules).
  return { canWrite: hasRole(session, WRITE_ROLES), committee: hasRole(session, COMMITTEE_ROLES), approver: rules.can('ADJUSTMENT'), canExpense: rules.can('EXPENSE') };
}

const KEYS = ['billing-summary', 'cycles', 'bills', 'properties', 'dashboard', 'ledger', 'payments', 'billing-outstanding', 'proforma', 'billing-adjustments',
  'billing-vouchers', 'billing-deferments', 'billing-reminders', 'nm-bills', 'nm-parties', 'nm-items', 'billing-schemes', 'charge-heads'];
export function useRefresh() {
  const qc = useQueryClient();
  return () => KEYS.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

const get = <T,>(url: string, params?: Row) => api.get<T>(url, { params }).then((r) => r.data);
export const useSchemes = () => useQuery({ queryKey: ['billing-schemes'], queryFn: () => get<Row[]>('/admin/billing/schemes') });
export const useCycles = () => useQuery({ queryKey: ['cycles'], queryFn: () => get<Row[]>('/admin/billing/cycles') });
export const useUnits = (enabled = true) => useQuery({ queryKey: ['properties'], queryFn: () => get<Row[]>('/admin/properties'), enabled });
export const useUnitTypes = () => useQuery({ queryKey: ['unit-types', '/admin'], queryFn: () => get<Row[]>('/admin/unit-types') });
export const useHeads = () => useQuery({ queryKey: ['charge-heads'], queryFn: () => get<Row[]>('/admin/billing/charge-heads') });
export const useIncomeAccounts = () => useQuery({ queryKey: ['accounts', 'INCOME'], queryFn: () => get<Row[]>('/admin/accounts', { type: 'INCOME' }) });
export const useBanks = () => useQuery({ queryKey: ['bank-accounts'], queryFn: () => get<Row[]>('/admin/bank-accounts') });

export const unitLabel = (p: Row) => `${p.wing ? `${p.wing}-` : ''}${p.unit_no}`;
export const parseItems = (v: unknown): Row[] => { try { return v ? JSON.parse(String(v)) : []; } catch { return []; } };

/** Small explainer box shown at the top of a billing section. */
export function Hint({ children, color = '#1565c0', icon }: { children: ReactNode; color?: string; icon?: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.75, mb: 2, borderRadius: 3, borderColor: alpha(color, 0.25), bgcolor: alpha(color, 0.05) }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        {icon && <Box sx={{ color, mt: 0.25 }}>{icon}</Box>}
        <Typography variant="body2" sx={{ color: 'text.secondary', '& b': { color: 'text.primary' } }}>{children}</Typography>
      </Stack>
    </Paper>
  );
}

/** White card with a title row used to frame each section's content. */
export function Panel({ title, subtitle, actions, children }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, mb: 2.5 }}>
      {(title || actions) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
          <Box>
            {title && <Typography component="div" sx={{ fontWeight: 750, fontSize: 16 }}>{title}</Typography>}
            {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{actions}</Stack>
        </Stack>
      )}
      {children}
    </Paper>
  );
}
