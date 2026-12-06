import { useQuery } from '@tanstack/react-query';
import { api, Row } from '../api';
import { useAuth } from '../auth';

export type ApprovalAction = 'ACCESS_OWNER' | 'ACCESS_FAMILY' | 'EXPENSE' | 'ADJUSTMENT';
export interface ApprovalPolicy { action: ApprovalAction; approverRoles: string[]; makerChecker: boolean; approvalsRequired: number; thresholdAmount: number | null; custom: boolean }

export const ACTION_LABEL: Record<ApprovalAction, string> = {
  ACCESS_OWNER: 'Owner / co-owner access',
  ACCESS_FAMILY: 'Family member access',
  EXPENSE: 'Expense vouchers',
  ADJUSTMENT: 'Bill adjustments (credit / debit notes)',
};

/** The society's approval rules; `can(action)` says whether the signed-in role may approve or reject. */
export function useApprovalRules() {
  const { session } = useAuth();
  const q = useQuery({
    queryKey: ['approval-policies'],
    queryFn: () => api.get<{ policies: ApprovalPolicy[]; approverRoles: string[]; holders: Row[] }>('/admin/approval-policies').then((r) => r.data),
    enabled: !!session?.societyId && session.role !== 'MEMBER',
    staleTime: 60_000,
  });
  const can = (a: ApprovalAction) => !!session?.role && !!q.data?.policies.find((p) => p.action === a)?.approverRoles.includes(session.role);
  return { ...q, can };
}

/** Toast text for an approve call: a partial approval (more approvers needed) says so instead of "approved". */
export function approvalMessage(d: Row | undefined, done: string) {
  return d?.status === 'PENDING' && d?.required ? String(d.message ?? `Approval recorded (${d.approvals} of ${d.required})`) : done;
}
