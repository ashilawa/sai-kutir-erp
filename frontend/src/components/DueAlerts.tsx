import {
  Badge, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItemButton, ListItemIcon,
  ListItemText, Popover, Stack, Tooltip, Typography,
} from '@mui/material';
import NotificationsRoundedIcon from '@mui/icons-material/NotificationsRounded';
import HandymanRoundedIcon from '@mui/icons-material/HandymanRounded';
import SavingsRoundedIcon from '@mui/icons-material/SavingsRounded';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, money, Row } from '../api';
import { ADMIN_ROLES, hasRole, useAuth } from '../auth';

export interface DueData { days: number; items: Row[] }

/** AMC renewals and investment maturities due within the alert window (or overdue) — committee roles only. */
export function useDueAlerts() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['due-alerts'], enabled: hasRole(session, ADMIN_ROLES), refetchInterval: 10 * 60_000,
    queryFn: () => api.get<DueData>('/admin/due-alerts').then((r) => r.data),
  });
}

export function dueLabel(days: number) {
  if (days < 0) return { text: `Overdue ${-days} day${days === -1 ? '' : 's'}`, color: 'error' as const };
  if (days === 0) return { text: 'Due today', color: 'error' as const };
  if (days <= 15) return { text: `${days} day${days === 1 ? '' : 's'} left`, color: 'warning' as const };
  return { text: `${days} days left`, color: 'info' as const };
}

const linkOf = (it: Row) => (it.kind === 'AMC' ? `/admin/amc?focus=${it.id}` : `/admin/investments?focus=${it.id}`);

/** The list used by the bell, the sign-in reminder and the dashboard card. */
export function DueList({ items, onPick, dense }: { items: Row[]; onPick?: () => void; dense?: boolean }) {
  const nav = useNavigate();
  return (
    <List dense disablePadding>
      {items.map((it) => {
        const d = dueLabel(Number(it.days_left));
        const amc = it.kind === 'AMC';
        return (
          <ListItemButton key={`${it.kind}-${it.id}`} onClick={() => { onPick?.(); nav(linkOf(it)); }} sx={{ borderRadius: 2, py: dense ? 0.5 : 0.9 }}>
            <ListItemIcon sx={{ minWidth: 38 }}>
              <Box sx={{ width: 30, height: 30, borderRadius: 2, display: 'grid', placeItems: 'center', color: '#fff', bgcolor: amc ? '#6a1b9a' : '#2e7d32' }}>
                {amc ? <HandymanRoundedIcon sx={{ fontSize: 17 }} /> : <SavingsRoundedIcon sx={{ fontSize: 17 }} />}
              </Box>
            </ListItemIcon>
            <ListItemText
              primary={<>{amc ? 'AMC: ' : ''}{it.title}{amc && it.party ? <Typography component="span" variant="body2" color="text.secondary"> · {it.party}</Typography> : null}</>}
              secondary={`${amc ? 'Ends' : 'Matures'} ${dateStr(it.due_date)}${Number(it.amount) ? ` · ${money(it.amount)}` : ''}`}
              primaryTypographyProps={{ fontSize: 14, fontWeight: 600, noWrap: true }} secondaryTypographyProps={{ fontSize: 12.5 }} />
            <Chip size="small" color={d.color} label={d.text} sx={{ ml: 1, fontWeight: 600 }} />
          </ListItemButton>
        );
      })}
    </List>
  );
}

const SHOWN_KEY = 'gs.dueAlertsShownFor';

/**
 * Bell in the top bar plus a reminder pop-up shown once after each sign-in to committee members while anything is due.
 * If the browser allows notifications, a desktop notification is shown as well.
 */
export default function DueAlerts() {
  const { session } = useAuth();
  const due = useDueAlerts();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [popup, setPopup] = useState(false);
  const items = due.data?.items ?? [];
  const urgent = items.filter((i) => Number(i.days_left) <= 15).length;
  const canNotify = typeof Notification !== 'undefined';
  const [perm, setPerm] = useState(canNotify ? Notification.permission : 'denied');

  useEffect(() => {
    if (!session?.token || !items.length) return;
    const mark = `${session.societyId}:${session.token.slice(-24)}`;
    if (sessionStorage.getItem(SHOWN_KEY) === mark) return;
    sessionStorage.setItem(SHOWN_KEY, mark);
    setPopup(true);
    if (canNotify && Notification.permission === 'granted') {
      const overdue = items.filter((i) => Number(i.days_left) < 0).length;
      try {
        new Notification(`${session.societyName ?? 'GrihaSetu'}: ${items.length} renewal / maturity reminder${items.length === 1 ? '' : 's'}`, {
          body: `${overdue ? `${overdue} overdue. ` : ''}${items.slice(0, 3).map((i) => i.title).join(', ')}${items.length > 3 ? '…' : ''}`,
          tag: 'gs-due-alerts',
        });
      } catch { /* some browsers only allow notifications from a service worker */ }
    }
  }, [session?.token, session?.societyId, items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!due.data) return null;
  return (
    <>
      <Tooltip title={items.length ? `${items.length} AMC / investment reminder(s)` : 'No renewals due'}>
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label="reminders">
          <Badge badgeContent={items.length} color={urgent ? 'error' : 'warning'} max={99}><NotificationsRoundedIcon /></Badge>
        </IconButton>
      </Tooltip>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }} slotProps={{ paper: { sx: { width: 420, maxWidth: '95vw', borderRadius: 3, p: 1 } } }}>
        <Typography fontWeight={700} sx={{ px: 1.5, pt: 1 }}>Renewals & maturities</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ px: 1.5, display: 'block', mb: 0.5 }}>
          Due in the next {due.data.days} days or overdue — stays here until renewed, withdrawn or cancelled.
        </Typography>
        {items.length ? <DueList items={items} onPick={() => setAnchor(null)} /> : <Typography sx={{ p: 2 }} color="text.secondary">Nothing due. 🎉</Typography>}
      </Popover>
      <Dialog open={popup} onClose={() => setPopup(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><NotificationsRoundedIcon color="warning" /> Reminder: {items.length} item{items.length === 1 ? '' : 's'} need attention</DialogTitle>
        <DialogContent dividers sx={{ p: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pb: 1 }}>
            These AMC contracts and investments end or mature within {due.data.days} days (or already have). Open one to renew, withdraw or cancel it.
          </Typography>
          <DueList items={items} onPick={() => setPopup(false)} />
        </DialogContent>
        <DialogActions>
          <Stack direction="row" spacing={1} sx={{ flex: 1 }}>
            {canNotify && perm === 'default' && (
              <Button size="small" onClick={() => Notification.requestPermission().then(setPerm)}>Also show as desktop notification</Button>
            )}
          </Stack>
          <Button variant="contained" onClick={() => setPopup(false)}>OK</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
