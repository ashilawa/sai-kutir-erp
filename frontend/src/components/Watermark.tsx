import { Box, useTheme } from '@mui/material';
import type { SvgIconComponent } from '@mui/icons-material';
import SpaceDashboardRoundedIcon from '@mui/icons-material/SpaceDashboardRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import CurrencyRupeeRoundedIcon from '@mui/icons-material/CurrencyRupeeRounded';
import ShoppingCartRoundedIcon from '@mui/icons-material/ShoppingCartRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import AccountBalanceRoundedIcon from '@mui/icons-material/AccountBalanceRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import DomainAddRoundedIcon from '@mui/icons-material/DomainAddRounded';

/** Longest matching prefix wins. */
const MAP: [string, SvgIconComponent][] = [
  ['/admin/billing/receipts', PaymentsRoundedIcon],
  ['/admin/billing/register', ReceiptLongRoundedIcon],
  ['/admin/billing', CurrencyRupeeRoundedIcon],
  ['/admin/bills', ReceiptLongRoundedIcon],
  ['/admin/accounting', AccountBalanceRoundedIcon],
  ['/admin/properties', ApartmentRoundedIcon],
  ['/admin/members', PeopleAltRoundedIcon],
  ['/admin/committee', GroupsRoundedIcon],
  ['/admin/approvals', HowToRegRoundedIcon],
  ['/admin/vehicles', DirectionsCarRoundedIcon],
  ['/admin/notices', CampaignRoundedIcon],
  ['/admin/tickets', SupportAgentRoundedIcon],
  ['/admin/expenses', ShoppingCartRoundedIcon],
  ['/admin/reports', InsightsRoundedIcon],
  ['/admin/settings', SettingsRoundedIcon],
  ['/admin/audit', HistoryRoundedIcon],
  ['/admin', SpaceDashboardRoundedIcon],
  ['/member/notices', CampaignRoundedIcon],
  ['/member/tickets', SupportAgentRoundedIcon],
  ['/member/profile', PersonRoundedIcon],
  ['/member', HomeRoundedIcon],
  ['/platform', DomainAddRoundedIcon],
];

/** A large, very faint icon for the current section, fixed to the bottom-right of the page behind the content. Hidden when printing. */
export default function Watermark({ path }: { path: string }) {
  const theme = useTheme();
  const hit = MAP.filter(([p]) => path === p || path.startsWith(`${p}/`)).sort((a, b) => b[0].length - a[0].length)[0];
  if (!hit || /^\/(admin|member)\/(bills|units)\/\d+/.test(path)) return null;
  const Icon = hit[1];
  return (
    <Box className="no-print" aria-hidden sx={{ position: 'fixed', right: { xs: -60, md: -40 }, bottom: { xs: -60, md: -50 }, zIndex: -1, pointerEvents: 'none',
      color: theme.palette.primary.main, opacity: 0.045, transform: 'rotate(-12deg)', display: { xs: 'none', sm: 'block' } }}>
      <Icon sx={{ fontSize: { sm: 300, lg: 420 } }} />
    </Box>
  );
}
