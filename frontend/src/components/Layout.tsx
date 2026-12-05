import {
  AppBar, Avatar, Box, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Menu,
  MenuItem, Stack, Toolbar, Typography, useMediaQuery, useTheme, alpha,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import SpaceDashboardRoundedIcon from '@mui/icons-material/SpaceDashboardRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import ShoppingCartRoundedIcon from '@mui/icons-material/ShoppingCartRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import DomainAddRoundedIcon from '@mui/icons-material/DomainAddRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import AdminPanelSettingsRoundedIcon from '@mui/icons-material/AdminPanelSettingsRounded';
import { ReactNode, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { APPROVER_ROLES, COMMITTEE_ROLES, ROLE_LABEL, hasRole, useAuth } from '../auth';
import { GrihaSetuMark, SocietyLogo } from './Brand';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

const WIDTH = 256;

interface NavItem { label: string; to: string; icon: ReactNode; roles?: string[]; badge?: number }
interface NavGroup { title?: string; items: NavItem[] }

const ADMIN_NAV: NavGroup[] = [
  { items: [{ label: 'Dashboard', to: '/admin', icon: <SpaceDashboardRoundedIcon /> }] },
  { title: 'Community', items: [
    { label: 'Units', to: '/admin/properties', icon: <ApartmentRoundedIcon /> },
    { label: 'Members', to: '/admin/members', icon: <PeopleAltRoundedIcon />, roles: [...COMMITTEE_ROLES, 'ACCOUNTANT'] },
    { label: 'Approvals', to: '/admin/approvals', icon: <HowToRegRoundedIcon />, roles: APPROVER_ROLES },
    { label: 'Vehicles', to: '/admin/vehicles', icon: <DirectionsCarRoundedIcon />, roles: [...COMMITTEE_ROLES, 'ACCOUNTANT'] },
    { label: 'Notices', to: '/admin/notices', icon: <CampaignRoundedIcon />, roles: COMMITTEE_ROLES },
    { label: 'Help desk', to: '/admin/tickets', icon: <SupportAgentRoundedIcon />, roles: COMMITTEE_ROLES },
  ] },
  { title: 'Finance', items: [
    { label: 'Billing setup', to: '/admin/billing', icon: <TuneRoundedIcon />, roles: [...COMMITTEE_ROLES, 'ACCOUNTANT', 'AUDITOR'] },
    { label: 'Bills', to: '/admin/bills', icon: <ReceiptLongRoundedIcon /> },
    { label: 'Receipts', to: '/admin/payments', icon: <PaymentsRoundedIcon /> },
    { label: 'Expenses', to: '/admin/expenses', icon: <ShoppingCartRoundedIcon /> },
    { label: 'Reports', to: '/admin/reports', icon: <InsightsRoundedIcon /> },
  ] },
  { title: 'Administration', items: [
    { label: 'Settings', to: '/admin/settings', icon: <SettingsRoundedIcon />, roles: COMMITTEE_ROLES },
    { label: 'Audit log', to: '/admin/audit', icon: <HistoryRoundedIcon />, roles: [...COMMITTEE_ROLES, 'AUDITOR'] },
  ] },
];
const MEMBER_NAV: NavGroup[] = [{ items: [
  { label: 'My home', to: '/member', icon: <HomeRoundedIcon /> },
  { label: 'Notices', to: '/member/notices', icon: <CampaignRoundedIcon /> },
  { label: 'Help desk', to: '/member/tickets', icon: <SupportAgentRoundedIcon /> },
  { label: 'My profile & family', to: '/member/profile', icon: <PersonRoundedIcon /> },
] }];
const PLATFORM_NAV: NavGroup[] = [{ items: [{ label: 'Societies', to: '/platform', icon: <DomainAddRoundedIcon /> }] }];

const ROOTS = ['/admin', '/member', '/platform'];

export function initials(name?: string) {
  return (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

export default function Layout({ portal }: { portal: 'admin' | 'member' | 'platform' }) {
  const { session, logout, enterPlatform } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const canApprove = portal === 'admin' && hasRole(session, APPROVER_ROLES);
  const pending = useQuery({ queryKey: ['access-pending'], enabled: canApprove, refetchInterval: 60000,
    queryFn: () => api.get('/admin/access-requests/count').then((r) => Number(r.data.pending)) });
  const base = portal === 'admin' ? ADMIN_NAV : portal === 'member' ? MEMBER_NAV : PLATFORM_NAV;
  let groups: NavGroup[] = base
    .map((g) => ({ ...g, items: g.items.filter((it) => !it.roles || hasRole(session, it.roles))
      .map((it) => (it.to === '/admin/approvals' ? { ...it, badge: pending.data } : it)) }))
    .filter((g) => g.items.length > 0);
  // Committee members who also own a flat get a link to their own bills; residents of the admin portal get a way back.
  if (portal === 'admin' && session?.hasUnits) groups = [...groups, { title: 'Personal', items: [{ label: 'My flat & bills', to: '/member', icon: <HomeRoundedIcon /> }] }];
  if (portal === 'member' && session?.role && session.role !== 'MEMBER') groups = [...groups, { title: 'Committee', items: [{ label: 'Society admin', to: '/admin', icon: <SpaceDashboardRoundedIcon /> }] }];
  const title = portal === 'platform' ? 'Platform console' : session?.societyName ?? '';
  const subtitle = portal === 'platform' ? 'Platform' : session?.societyType ?? 'Society';
  const isActive = (to: string) => (ROOTS.includes(to) ? loc.pathname === to : loc.pathname.startsWith(to));
  const p = theme.palette.primary;

  const drawer = (
    <Box sx={{
      width: WIDTH, height: '100%', display: 'flex', flexDirection: 'column', color: '#e8eaf6',
      background: `linear-gradient(180deg, ${p.dark} 0%, #161b2e 100%)`,
    }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 2.5, py: 2.25 }}>
        {portal === 'platform' ? <GrihaSetuMark size={38} /> : <SocietyLogo societyId={session?.societyId} version={session?.logoVersion} size={38} name={session?.societyName} />}
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={750} noWrap sx={{ color: '#fff', lineHeight: 1.2 }}>{portal === 'platform' ? 'GrihaSetu' : session?.societyName}</Typography>
          <Typography variant="caption" noWrap sx={{ color: alpha('#fff', 0.6), display: 'block' }}>{subtitle}</Typography>
        </Box>
      </Stack>
      <Divider sx={{ borderColor: alpha('#fff', 0.08) }} />
      <Box sx={{ flex: 1, overflowY: 'auto', py: 1 }}>
        {groups.map((g, gi) => (
          <List key={gi} dense subheader={g.title ? (
            <ListSubheader disableSticky sx={{ bgcolor: 'transparent', color: alpha('#fff', 0.45), fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', lineHeight: '32px', mt: 1 }}>
              {g.title}
            </ListSubheader>) : undefined}>
            {g.items.map((it) => {
              const active = isActive(it.to);
              return (
                <ListItemButton key={it.to} onClick={() => { nav(it.to); setOpen(false); }}
                  sx={{
                    mx: 1.25, my: 0.25, borderRadius: 2, py: 0.9, color: active ? '#fff' : alpha('#fff', 0.72),
                    bgcolor: active ? alpha('#fff', 0.14) : 'transparent',
                    '&:hover': { bgcolor: alpha('#fff', active ? 0.18 : 0.07) },
                  }}>
                  <ListItemIcon sx={{ minWidth: 36, color: 'inherit', '& svg': { fontSize: 20 } }}>{it.icon}</ListItemIcon>
                  <ListItemText primary={it.label} primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 650 : 500 }} />
                  {!!it.badge && <Box sx={{ minWidth: 22, height: 22, px: 0.75, borderRadius: 11, bgcolor: '#ff7043', color: '#fff', fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{it.badge}</Box>}
                </ListItemButton>
              );
            })}
          </List>
        ))}
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 2, color: alpha('#fff', 0.55), fontSize: 11 }}>
        <GrihaSetuMark size={20} />
        <span>Powered by <b style={{ color: '#fff' }}>GrihaSetu</b></span>
      </Stack>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh' }}>
      <Drawer
        variant={desktop ? 'permanent' : 'temporary'}
        open={desktop || open}
        onClose={() => setOpen(false)}
        ModalProps={{ keepMounted: true }}
        className="no-print"
        sx={{ width: desktop ? WIDTH : 0, flexShrink: 0, '& .MuiDrawer-paper': { width: WIDTH, boxSizing: 'border-box', border: 0 } }}
      >
        {drawer}
      </Drawer>

      <Box sx={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <AppBar position="sticky" color="inherit" className="no-print"
          sx={{ bgcolor: alpha('#ffffff', 0.85), backdropFilter: 'blur(8px)', borderBottom: '1px solid', borderColor: 'divider' }}>
          <Toolbar sx={{ gap: 1 }}>
            {!desktop && <IconButton edge="start" onClick={() => setOpen(true)} aria-label="menu"><MenuIcon /></IconButton>}
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography fontWeight={700} noWrap>{title}</Typography>
            </Box>
            <Box onClick={(e) => setAnchor(e.currentTarget)} sx={{ display: 'flex', alignItems: 'center', gap: 1, cursor: 'pointer', borderRadius: 3, px: 1, py: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
              <Box sx={{ textAlign: 'right', display: { xs: 'none', sm: 'block' } }}>
                <Typography variant="body2" fontWeight={650} lineHeight={1.2}>{session?.user.name}</Typography>
                <Typography variant="caption" color="text.secondary">{session?.role ? [ROLE_LABEL[session.role] ?? session.role, session.designation].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ') : 'Platform admin'}</Typography>
              </Box>
              <Avatar sx={{ width: 36, height: 36, bgcolor: 'primary.main', fontSize: 14, fontWeight: 700 }}>{initials(session?.user.name)}</Avatar>
            </Box>
            <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
              {(session?.societies.length ?? 0) > 1 || session?.user.platformAdmin ? (
                <MenuItem onClick={() => { setAnchor(null); nav('/select-society'); }}><ListItemIcon><SwapHorizRoundedIcon fontSize="small" /></ListItemIcon>Switch society</MenuItem>
              ) : null}
              {session?.user.platformAdmin && session.societyId ? (
                <MenuItem onClick={() => { setAnchor(null); enterPlatform(); nav('/platform'); }}><ListItemIcon><AdminPanelSettingsRoundedIcon fontSize="small" /></ListItemIcon>Platform console</MenuItem>
              ) : null}
              {session?.societyId && (
                <MenuItem onClick={() => { setAnchor(null); nav('/member/profile'); }}><ListItemIcon><PersonRoundedIcon fontSize="small" /></ListItemIcon>My profile & password</MenuItem>
              )}
              <MenuItem onClick={() => { setAnchor(null); logout(); nav('/login'); }}><ListItemIcon><LogoutRoundedIcon fontSize="small" /></ListItemIcon>Sign out</MenuItem>
            </Menu>
          </Toolbar>
        </AppBar>

        <Box component="main" sx={{ flexGrow: 1, p: { xs: 2, md: 3.5 }, maxWidth: 1440, width: '100%', mx: 'auto' }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}
