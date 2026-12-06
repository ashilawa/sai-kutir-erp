import {
  AppBar, Avatar, Box, Collapse, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Menu,
  MenuItem, Stack, Toolbar, Typography, useMediaQuery, useTheme, alpha,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import SpaceDashboardRoundedIcon from '@mui/icons-material/SpaceDashboardRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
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
import { ReactNode, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { APPROVER_ROLES, COMMITTEE_ROLES, ROLE_LABEL, VIEW_ROLES, WRITE_ROLES, hasRole, useAuth } from '../auth';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import { GrihaSetuLogo, SocietyLogo } from './Brand';
import AccountBalanceRoundedIcon from '@mui/icons-material/AccountBalanceRounded';
import Watermark from './Watermark';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { GROUPS as BILLING_GROUPS, useBillingSummary } from '../pages/admin/billing/BillingHub';
import ReceiptRoundedIcon from '@mui/icons-material/ReceiptRounded';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import AddHomeRoundedIcon from '@mui/icons-material/AddHomeRounded';
import BusinessRoundedIcon from '@mui/icons-material/BusinessRounded';
import HandymanRoundedIcon from '@mui/icons-material/HandymanRounded';
import SavingsRoundedIcon from '@mui/icons-material/SavingsRounded';
import DueAlerts from './DueAlerts';

const WIDTH = 256;

interface SubItem { label: string; to: string; icon?: ReactNode; group?: string; color?: string; badge?: number | string; alert?: boolean; roles?: string[] }
interface NavItem { label: string; to: string; icon: ReactNode; roles?: string[]; badge?: number; children?: SubItem[] }
interface NavGroup { title?: string; items: NavItem[] }

const ADMIN_NAV: NavGroup[] = [
  { items: [{ label: 'Dashboard', to: '/admin', icon: <SpaceDashboardRoundedIcon /> }] },
  { title: 'Community', items: [
    // "Units management" and "Society management" are menus of their own; their link is the first sub-item the user may open
    { label: 'Units management', to: '/admin/properties', icon: <ApartmentRoundedIcon />, children: [
      { label: 'Manage units', to: '/admin/properties', icon: <ApartmentRoundedIcon /> },
      { label: 'Add unit', to: '/admin/properties?action=add', icon: <AddHomeRoundedIcon />, roles: WRITE_ROLES },
      { label: 'Change ownership', to: '/admin/properties?action=transfer', icon: <SwapHorizRoundedIcon />, roles: COMMITTEE_ROLES },
      { label: 'Members/ownership', to: '/admin/members', icon: <PeopleAltRoundedIcon />, roles: [...VIEW_ROLES, 'ACCOUNTANT'] },
    ] },
    { label: 'Society management', to: '/admin/society', icon: <BusinessRoundedIcon />, children: [
      { label: 'Pending approvals', to: '/admin/approvals', icon: <HowToRegRoundedIcon />, roles: APPROVER_ROLES, alert: true },
      { label: 'Notices', to: '/admin/notices', icon: <CampaignRoundedIcon />, roles: VIEW_ROLES },
      { label: 'Managing committee', to: '/admin/committee', icon: <GroupsRoundedIcon />, roles: [...VIEW_ROLES, 'ACCOUNTANT', 'AUDITOR'] },
      { label: 'Vehicles', to: '/admin/vehicles', icon: <DirectionsCarRoundedIcon />, roles: [...VIEW_ROLES, 'ACCOUNTANT'] },
      { label: 'Help desk', to: '/admin/tickets', icon: <SupportAgentRoundedIcon />, roles: VIEW_ROLES },
      { label: 'AMC contracts', to: '/admin/amc', icon: <HandymanRoundedIcon /> },
    ] },
  ] },
  { title: 'Finance', items: [
    { label: 'Billing', to: '/admin/billing', icon: <TuneRoundedIcon />, children: [
      { label: 'Overview', to: '/admin/billing', icon: <SpaceDashboardRoundedIcon /> },
      ...BILLING_GROUPS.flatMap((g) => g.items.map((it) => ({ label: it.label, to: `/admin/billing/${it.key}`, icon: it.icon, group: g.title, color: g.color, alert: it.alert }))),
    ] },
    { label: 'Accounting', to: '/admin/accounting', icon: <AccountBalanceRoundedIcon />, roles: [...VIEW_ROLES, 'ACCOUNTANT', 'AUDITOR'], children: [
      { label: 'Vouchers', to: '/admin/accounting/vouchers', icon: <ReceiptRoundedIcon /> },
      { label: 'Cash & bank book', to: '/admin/accounting/cash-book', icon: <MenuBookRoundedIcon /> },
      { label: 'Account heads', to: '/admin/accounting/accounts', icon: <AccountTreeRoundedIcon /> },
      { label: 'Opening balances', to: '/admin/accounting/opening', icon: <FlagRoundedIcon /> },
      { label: 'Import from Tally', to: '/admin/accounting/tally', icon: <CloudUploadRoundedIcon /> },
    ] },
    { label: 'Expenses', to: '/admin/expenses', icon: <ShoppingCartRoundedIcon /> },
    { label: 'Investments & FDs', to: '/admin/investments', icon: <SavingsRoundedIcon /> },
    { label: 'Reports', to: '/admin/reports', icon: <InsightsRoundedIcon /> },
  ] },
  { title: 'Administration', items: [
    { label: 'Settings', to: '/admin/settings', icon: <SettingsRoundedIcon />, roles: COMMITTEE_ROLES },
    { label: 'Audit log', to: '/admin/audit', icon: <HistoryRoundedIcon />, roles: [...VIEW_ROLES, 'AUDITOR'] },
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
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const billing = useBillingSummary(portal === 'admin');
  // keep the selected sub-menu entry visible in the sidebar
  useEffect(() => {
    const t = setTimeout(() => document.querySelector('[data-nav-active="true"]')?.scrollIntoView({ block: 'nearest' }), 250);
    return () => clearTimeout(t);
  }, [loc.pathname]);
  // badge counts for billing sub-items, keyed by section key
  const billBadge = (to: string) => {
    const key = to.split('/')[3];
    const sec = BILLING_GROUPS.flatMap((g) => g.items).find((x) => x.key === key);
    return billing.data && sec?.badge ? sec.badge(billing.data) : undefined;
  };

  const canApprove = portal === 'admin' && hasRole(session, APPROVER_ROLES);
  const pending = useQuery({ queryKey: ['access-pending'], enabled: canApprove, refetchInterval: 60000,
    queryFn: () => api.get('/admin/access-requests/count').then((r) => Number(r.data.pending)) });
  const base = portal === 'admin' ? ADMIN_NAV : portal === 'member' ? MEMBER_NAV : PLATFORM_NAV;
  let groups: NavGroup[] = base
    .map((g) => ({ ...g, items: g.items.filter((it) => !it.roles || hasRole(session, it.roles))
      .map((it) => {
        if (!it.children) return it;
        const children = it.children.filter((c) => !c.roles || hasRole(session, c.roles))
          .map((c) => (c.to === '/admin/approvals' ? { ...c, badge: pending.data } : c));
        const badge = children.filter((c) => c.alert && c.to !== it.to).reduce((n, c) => n + (Number(c.badge) || 0), 0) || undefined;
        // a menu-only parent (no page of its own) opens its first permitted sub-item
        return it.to === '/admin/society' ? { ...it, children, badge, to: children[0]?.to ?? it.to } : { ...it, children, badge: it.badge ?? badge };
      })
      .filter((it) => !it.children || it.children.length > 0) }))
    .filter((g) => g.items.length > 0);
  const pathOf = (to: string) => to.split('?')[0];
  const under = (to: string) => loc.pathname === pathOf(to) || loc.pathname.startsWith(`${pathOf(to)}/`);
  // Committee members who also own a flat get a link to their own bills; residents of the admin portal get a way back.
  if (portal === 'admin' && session?.hasUnits) groups = [...groups, { title: 'Personal', items: [{ label: 'My flat & bills', to: '/member', icon: <HomeRoundedIcon /> }] }];
  if (portal === 'member' && session?.role && session.role !== 'MEMBER') groups = [...groups, { title: 'Committee', items: [{ label: 'Society admin', to: '/admin', icon: <SpaceDashboardRoundedIcon /> }] }];
  const title = portal === 'platform' ? 'Platform console' : session?.societyName ?? '';
  const subtitle = portal === 'platform' ? 'Platform' : session?.societyType ?? 'Society';
  const allTos = [...ADMIN_NAV, ...MEMBER_NAV, ...PLATFORM_NAV].flatMap((g) => g.items.flatMap((i) => [i.to, ...(i.children ?? []).map((c) => c.to)]))
    .filter((t) => !t.includes('?'));
  const best = allTos.filter((t) => (ROOTS.includes(t) ? loc.pathname === t : loc.pathname === t || loc.pathname.startsWith(`${t}/`))).sort((a, b) => b.length - a.length)[0];
  const isActive = (to: string) => to === best;
  const p = theme.palette.primary;

  const drawer = (
    <Box sx={{
      width: WIDTH, height: '100%', display: 'flex', flexDirection: 'column', color: '#e8eaf6',
      background: `linear-gradient(180deg, ${p.dark} 0%, #161b2e 100%)`,
    }}>
      <Box sx={{ px: 2.5, py: 2.25 }}><GrihaSetuLogo size={38} light tagline /></Box>
      <Divider sx={{ borderColor: alpha('#fff', 0.08) }} />
      <Box sx={{
        flex: 1, overflowY: 'auto', py: 1, scrollbarColor: `${alpha('#fff', 0.22)} transparent`,
        '&::-webkit-scrollbar-thumb': { background: alpha('#fff', 0.2), backgroundClip: 'padding-box' },
        '&::-webkit-scrollbar-thumb:hover': { background: alpha('#fff', 0.35), backgroundClip: 'padding-box' },
      }}>
        {groups.map((g, gi) => (
          <List key={gi} dense subheader={g.title ? (
            <ListSubheader disableSticky sx={{ bgcolor: 'transparent', color: alpha('#fff', 0.45), fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', lineHeight: '32px', mt: 1 }}>
              {g.title}
            </ListSubheader>) : undefined}>
            {g.items.map((it) => {
              const kids = it.children;
              const inside = !!kids && (under(it.to) || kids.some((c) => under(c.to)));
              const isOpen = kids ? (expanded[it.to] ?? inside) : false;
              const active = kids ? inside && !isOpen : isActive(it.to);
              // a parent with sub-items: its own path counts as its first sub-item (Billing overview / Accounting vouchers)
              const here = `${loc.pathname}${loc.search}`;
              const kidActive = (c: SubItem, i: number) => (c.to.includes('?') ? here === c.to
                : (isActive(c.to) || (i === 0 && best === it.to)) && !kids?.some((k) => k.to.includes('?') && here === k.to));
              return (
                <Box key={it.label}>
                <ListItemButton onClick={() => {
                  if (kids) { setExpanded((e) => ({ ...e, [it.to]: !isOpen })); if (!inside) nav(it.to); if (!inside) setOpen(false); }
                  else { nav(it.to); setOpen(false); }
                }}
                  sx={{
                    mx: 1.25, my: 0.25, borderRadius: 2, py: 0.9, color: active ? '#fff' : alpha('#fff', 0.72),
                    bgcolor: active ? alpha('#fff', 0.14) : 'transparent',
                    '&:hover': { bgcolor: alpha('#fff', active ? 0.18 : 0.07) },
                  }}>
                  <ListItemIcon sx={{ minWidth: 36, color: 'inherit', '& svg': { fontSize: 20 } }}>{it.icon}</ListItemIcon>
                  <ListItemText primary={it.label} primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 650 : 500 }} />
                  {!!it.badge && <Box sx={{ minWidth: 22, height: 22, px: 0.75, borderRadius: 11, bgcolor: '#ff7043', color: '#fff', fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{it.badge}</Box>}
                  {kids && <ExpandMoreRoundedIcon sx={{ fontSize: 20, opacity: 0.7, transition: 'transform .2s', transform: isOpen ? 'rotate(180deg)' : 'none' }} />}
                </ListItemButton>
                {kids && <Collapse in={isOpen} unmountOnExit>
                  <Box sx={{ ml: 3.25, mr: 1.25, pl: 1, borderLeft: `1px solid ${alpha('#fff', 0.12)}`, mb: 0.75 }}>
                    {kids.map((c, i) => {
                      const on = kidActive(c, i);
                      const b = it.to === '/admin/billing' ? billBadge(c.to) : c.badge;
                      const head = c.group && c.group !== kids[i - 1]?.group;
                      return (
                        <Box key={c.to}>
                          {head && <Typography sx={{ px: 1, pt: 1, pb: 0.25, fontSize: 10, fontWeight: 800, letterSpacing: '.09em', textTransform: 'uppercase', color: alpha('#fff', 0.42) }}>{c.group}</Typography>}
                          <ListItemButton data-nav-active={on ? 'true' : undefined} onClick={() => { nav(c.to); setOpen(false); }} sx={{
                            borderRadius: 1.5, py: 0.35, px: 1, minHeight: 0, color: on ? '#fff' : alpha('#fff', 0.66),
                            bgcolor: on ? alpha('#fff', 0.14) : 'transparent', '&:hover': { bgcolor: alpha('#fff', on ? 0.18 : 0.07) },
                          }}>
                            {c.icon && <ListItemIcon sx={{ minWidth: 26, color: 'inherit', opacity: on ? 1 : 0.8, '& svg': { fontSize: 16 } }}>{c.icon}</ListItemIcon>}
                            <ListItemText primary={c.label} primaryTypographyProps={{ fontSize: 12.75, fontWeight: on ? 650 : 450, noWrap: true }} />
                            {!!Number(b) && <Box sx={{ ml: 0.5, minWidth: 20, height: 18, px: 0.6, borderRadius: 9, fontSize: 10.5, fontWeight: 700, display: 'grid', placeItems: 'center',
                              bgcolor: c.alert ? '#ff7043' : alpha('#fff', 0.14), color: '#fff' }}>{b}</Box>}
                          </ListItemButton>
                        </Box>
                      );
                    })}
                  </Box>
                </Collapse>}
                </Box>
              );
            })}
          </List>
        ))}
      </Box>
      {portal !== 'platform' && (
        <Box sx={{ p: 2, color: alpha('#fff', 0.5), fontSize: 11 }}>
          Signed in to <b style={{ color: 'rgba(255,255,255,.85)' }}>{session?.societyName}</b>
        </Box>
      )}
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
            <Box sx={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center' }}>
              {portal === 'platform' ? <Typography fontWeight={700} noWrap>{title}</Typography> : (
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, pl: 0.5, pr: 2, py: 0.5, borderRadius: 99,
                  bgcolor: alpha(p.main, 0.06), border: '1px solid', borderColor: alpha(p.main, 0.14) }}>
                  <Box sx={{ borderRadius: '50%', bgcolor: '#fff', p: 0.25, display: 'flex', boxShadow: `0 1px 4px ${alpha(p.dark, 0.18)}` }}>
                    <SocietyLogo societyId={session?.societyId} version={session?.logoVersion} size={46} name={session?.societyName} />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight={800} noWrap sx={{ lineHeight: 1.15, color: p.dark }}>{title}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', lineHeight: 1.2 }}>{subtitle}</Typography>
                  </Box>
                </Stack>
              )}
            </Box>
            {portal === 'admin' && <DueAlerts />}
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

        <Box component="main" sx={{ flexGrow: 1, p: { xs: 2, md: 3 }, maxWidth: 1920, width: '100%', mx: 'auto', position: 'relative', isolation: 'isolate' }}>
          <Watermark path={loc.pathname} />
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}
