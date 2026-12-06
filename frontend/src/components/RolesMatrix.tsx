import { alpha, Box, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import { APPROVER_ROLES, COMMITTEE_ROLES, MANAGER_ROLES, ROLE_HELP, ROLE_LABEL, VIEW_ROLES, WRITE_ROLES } from '../auth';

const ROLES = ['SUPER_ADMIN', 'ADMIN', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'ACCOUNTANT', 'AUDITOR', 'COMMITTEE', 'MEMBER'];
const STAFF_VIEW = [...VIEW_ROLES, 'ACCOUNTANT', 'AUDITOR'];

/** What each access role can do. Built from the same role lists the app uses to allow actions, so it stays in step. */
const AREAS: { area: string; edit: string[]; view: string[]; note?: string }[] = [
  { area: 'Dashboard & reports', edit: [], view: STAFF_VIEW },
  { area: 'Units, members & ownership changes', edit: COMMITTEE_ROLES, view: [...VIEW_ROLES, 'ACCOUNTANT'] },
  { area: 'Approve resident sign-ups & family access', edit: APPROVER_ROLES, view: [] },
  { area: 'Managing committee list', edit: COMMITTEE_ROLES, view: STAFF_VIEW },
  { area: 'Notices & help desk', edit: COMMITTEE_ROLES, view: VIEW_ROLES },
  { area: 'Billing setup (schemes, charge heads, interest, notes)', edit: WRITE_ROLES, view: STAFF_VIEW },
  { area: 'Generate / post / cancel bills', edit: WRITE_ROLES, view: STAFF_VIEW },
  { area: 'Receipts, adjustments & reminders', edit: WRITE_ROLES, view: STAFF_VIEW },
  { area: 'Approve vouchers (adjustments, expenses)', edit: APPROVER_ROLES, view: STAFF_VIEW },
  { area: 'Accounting vouchers, cash book, opening balances', edit: WRITE_ROLES, view: STAFF_VIEW },
  { area: 'Expenses', edit: WRITE_ROLES, view: STAFF_VIEW },
  { area: 'Society settings, bank accounts, branding', edit: COMMITTEE_ROLES, view: [] },
  { area: 'Add logins & change access roles', edit: MANAGER_ROLES, view: [], note: 'Only a Super admin can grant or remove Super admin' },
  { area: 'Audit log', edit: [], view: [...VIEW_ROLES, 'AUDITOR'] },
  { area: 'Own flat: bills, ledger, profile, family, vehicles', edit: ['MEMBER'], view: [], note: 'Committee members who own a flat also get this' },
];

export default function RolesMatrix() {
  const cell = (a: (typeof AREAS)[number], r: string) => {
    if (a.edit.includes(r)) return <Tooltip title="Can view and change"><CheckCircleRoundedIcon sx={{ fontSize: 18, color: 'success.main' }} /></Tooltip>;
    if (a.view.includes(r)) return <Tooltip title="View only"><VisibilityRoundedIcon sx={{ fontSize: 17, color: alpha('#1565c0', 0.7) }} /></Tooltip>;
    return <Typography variant="caption" color="text.disabled">—</Typography>;
  };
  return (
    <Box>
      <Box sx={{ overflowX: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Table size="small" sx={{ minWidth: 900 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ minWidth: 260 }}>Area</TableCell>
              {ROLES.map((r) => (
                <TableCell key={r} align="center" sx={{ textTransform: 'none', fontSize: 12, lineHeight: 1.2, px: 0.75 }}>
                  <Tooltip title={ROLE_HELP[r]}><span>{ROLE_LABEL[r].replace(' (view)', '')}</span></Tooltip>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {AREAS.map((a) => (
              <TableRow key={a.area} hover>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{a.area}</Typography>
                  {a.note && <Typography variant="caption" color="text.secondary">{a.note}</Typography>}
                </TableCell>
                {ROLES.map((r) => <TableCell key={r} align="center" sx={{ px: 0.75 }}>{cell(a, r)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
        <CheckCircleRoundedIcon sx={{ fontSize: 13, color: 'success.main', verticalAlign: 'middle' }} /> view and change ·{' '}
        <VisibilityRoundedIcon sx={{ fontSize: 13, color: '#1565c0', verticalAlign: 'middle' }} /> view only · — no access.
        Roles are fixed; the <b>designation</b> (Chairman, Joint Secretary …) is a free label shown next to the role.
      </Typography>
    </Box>
  );
}
