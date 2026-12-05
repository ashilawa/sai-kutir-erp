import {
  AppBar, Box, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Menu, MenuItem,
  Toolbar, Typography, useMediaQuery, useTheme, Button,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import DashboardIcon from '@mui/icons-material/Dashboard';
import ApartmentIcon from '@mui/icons-material/Apartment';
import PeopleIcon from '@mui/icons-material/People';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import RequestQuoteIcon from '@mui/icons-material/RequestQuote';
import PaymentsIcon from '@mui/icons-material/Payments';
import ShoppingCartIcon from '@mui/icons-material/ShoppingCart';
import AssessmentIcon from '@mui/icons-material/Assessment';
import SettingsIcon from '@mui/icons-material/Settings';
import HistoryIcon from '@mui/icons-material/History';
import HomeIcon from '@mui/icons-material/Home';
import BusinessIcon from '@mui/icons-material/Business';
import { ReactNode, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

const WIDTH = 232;

interface NavItem { label: string; to: string; icon: ReactNode }

const ADMIN_NAV: NavItem[] = [
  { label: 'Dashboard', to: '/admin', icon: <DashboardIcon /> },
  { label: 'Units', to: '/admin/properties', icon: <ApartmentIcon /> },
  { label: 'Members', to: '/admin/members', icon: <PeopleIcon /> },
  { label: 'Billing setup', to: '/admin/billing', icon: <RequestQuoteIcon /> },
  { label: 'Bills', to: '/admin/bills', icon: <ReceiptLongIcon /> },
  { label: 'Receipts', to: '/admin/payments', icon: <PaymentsIcon /> },
  { label: 'Expenses', to: '/admin/expenses', icon: <ShoppingCartIcon /> },
  { label: 'Reports', to: '/admin/reports', icon: <AssessmentIcon /> },
  { label: 'Settings', to: '/admin/settings', icon: <SettingsIcon /> },
  { label: 'Audit log', to: '/admin/audit', icon: <HistoryIcon /> },
];
const MEMBER_NAV: NavItem[] = [{ label: 'My units', to: '/member', icon: <HomeIcon /> }];
const PLATFORM_NAV: NavItem[] = [{ label: 'Societies', to: '/platform', icon: <BusinessIcon /> }];

export default function Layout({ portal }: { portal: 'admin' | 'member' | 'platform' }) {
  const { session, logout, enterPlatform } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const items = portal === 'admin' ? ADMIN_NAV : portal === 'member' ? MEMBER_NAV : PLATFORM_NAV;
  const title = portal === 'platform' ? 'Platform administration' : session?.societyName ?? '';
  const showDrawer = portal === 'admin' || (portal === 'platform' && false);

  const isActive = (to: string) => (to === '/admin' || to === '/member' || to === '/platform' ? loc.pathname === to : loc.pathname.startsWith(to));

  const drawer = (
    <Box sx={{ width: WIDTH }}>
      <Toolbar><Typography variant="subtitle1" fontWeight={700} noWrap>Society ERP</Typography></Toolbar>
      <Divider />
      <List>
        {items.map((it) => (
          <ListItemButton key={it.to} selected={isActive(it.to)} onClick={() => { nav(it.to); setOpen(false); }}>
            <ListItemIcon sx={{ minWidth: 40 }}>{it.icon}</ListItemIcon>
            <ListItemText primary={it.label} />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh' }}>
      <AppBar position="fixed" sx={{ zIndex: (t) => t.zIndex.drawer + 1 }}>
        <Toolbar>
          {showDrawer && !desktop && (
            <IconButton color="inherit" edge="start" onClick={() => setOpen(true)} sx={{ mr: 1 }} aria-label="menu"><MenuIcon /></IconButton>
          )}
          <Typography variant="h6" noWrap sx={{ flexGrow: 1 }}>{title}</Typography>
          <Button color="inherit" onClick={(e) => setAnchor(e.currentTarget)} sx={{ textTransform: 'none' }}>
            {session?.user.name}{session?.role ? ` · ${session.role}` : ''}
          </Button>
          <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
            {(session?.societies.length ?? 0) > 1 || session?.user.platformAdmin ? (
              <MenuItem onClick={() => { setAnchor(null); nav('/select-society'); }}>Switch society</MenuItem>
            ) : null}
            {session?.user.platformAdmin && session.societyId ? (
              <MenuItem onClick={() => { setAnchor(null); enterPlatform(); nav('/platform'); }}>Platform administration</MenuItem>
            ) : null}
            <MenuItem onClick={() => { setAnchor(null); logout(); nav('/login'); }}>Sign out</MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      {showDrawer && (
        <Drawer
          variant={desktop ? 'permanent' : 'temporary'}
          open={desktop || open}
          onClose={() => setOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{ width: desktop ? WIDTH : 0, flexShrink: 0, '& .MuiDrawer-paper': { width: WIDTH, boxSizing: 'border-box' } }}
        >
          {drawer}
        </Drawer>
      )}

      <Box component="main" sx={{ flexGrow: 1, p: { xs: 1.5, md: 3 }, minWidth: 0 }}>
        <Toolbar />
        <Outlet />
      </Box>
    </Box>
  );
}
