import { alpha, Badge, Box, Chip, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, MenuItem, Paper, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import BoltRoundedIcon from '@mui/icons-material/BoltRounded';
import AddCardRoundedIcon from '@mui/icons-material/AddCardRounded';
import ForwardToInboxRoundedIcon from '@mui/icons-material/ForwardToInboxRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import StickyNote2RoundedIcon from '@mui/icons-material/StickyNote2Rounded';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import LocalParkingRoundedIcon from '@mui/icons-material/LocalParkingRounded';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import CategoryRoundedIcon from '@mui/icons-material/CategoryRounded';
import ListAltRoundedIcon from '@mui/icons-material/ListAltRounded';
import SavingsRoundedIcon from '@mui/icons-material/SavingsRounded';
import PreviewRoundedIcon from '@mui/icons-material/PreviewRounded';
import SpaceDashboardRoundedIcon from '@mui/icons-material/SpaceDashboardRounded';
import { useQuery } from '@tanstack/react-query';
import { ReactNode } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { api, money, Row } from '../../../api';
import { Heads, Preview } from '../Billing';
import { FundRules, Notes, Numbering, Schemes } from './SetupSections';
import PinRoundedIcon from '@mui/icons-material/PinRounded';
import { AdhocBills, GenerateBills, PostBills, ProformaBills, Scheduler } from './GenerateSections';
import { Adjustments, ImportReceipts, Reminders, ReceiptsEntry, SendEmails, Vouchers } from './CollectSections';
import { BillRegister, Deferments, Outstanding, ParkingData } from './ReviewSections';
import { NonMemberBilling, NonMemberItems } from './NonMemberSections';

interface Sec { key: string; label: string; icon: ReactNode; color: string; desc: string; badge?: (s: Row) => number | string | undefined; alert?: boolean; el: () => ReactNode }
interface Group { title: string; color: string; items: Sec[] }

const C = { setup: '#5e35b1', gen: '#1565c0', col: '#00897b', rev: '#ef6c00', nm: '#c2185b' };

export const GROUPS: Group[] = [
  { title: 'Setup', color: C.setup, items: [
    { key: 'schemes', label: 'Billing schemes', icon: <CategoryRoundedIcon />, color: C.setup, desc: 'Separate setups for residential, commercial …', badge: (s) => s.schemes, el: () => <Schemes /> },
    { key: 'heads', label: 'Charge heads & rates', icon: <ListAltRoundedIcon />, color: C.setup, desc: 'What is billed and how it is calculated', el: () => <Heads /> },
    { key: 'fund-rules', label: 'Sinking & repair fund', icon: <SavingsRoundedIcon />, color: C.setup, desc: '0.25% / 0.75% p.a. of construction cost', el: () => <FundRules /> },
    { key: 'notes', label: 'Billing notes', icon: <StickyNote2RoundedIcon />, color: C.setup, desc: 'Notes printed on every bill', el: () => <Notes /> },
    { key: 'numbering', label: 'Invoice numbering', icon: <PinRoundedIcon />, color: C.setup, desc: 'Prefix and starting bill / receipt number', el: () => <Numbering /> },
    { key: 'preview', label: 'Preview a bill', icon: <PreviewRoundedIcon />, color: C.setup, desc: 'Check charges for one unit', el: () => <Preview /> },
  ] },
  { title: 'Generate', color: C.gen, items: [
    { key: 'scheduler', label: 'Bill scheduler', icon: <ScheduleRoundedIcon />, color: C.gen, desc: 'Plan cycles and auto-generate on a date', badge: (s) => s.scheduled, el: () => <Scheduler /> },
    { key: 'generate', label: 'Generate bills', icon: <BoltRoundedIcon />, color: C.gen, desc: 'Create cycle bills for every unit', el: () => <GenerateBills /> },
    { key: 'proforma', alert: true, label: 'Proforma bills', icon: <DescriptionRoundedIcon />, color: C.gen, desc: 'Draft bills to review before posting', badge: (s) => s.proforma_cycles, el: () => <ProformaBills /> },
    { key: 'post', alert: true, label: 'Post bills', icon: <PublishRoundedIcon />, color: C.gen, desc: 'Post reviewed proformas to the ledger', badge: (s) => s.proforma_cycles, el: () => <PostBills /> },
    { key: 'adhoc', label: 'Generate ad hoc bills', icon: <AddCardRoundedIcon />, color: C.gen, desc: 'One-off charges for one or many units', el: () => <AdhocBills /> },
  ] },
  { title: 'Collect', color: C.col, items: [
    { key: 'receipts', alert: true, label: 'Receipts entry', icon: <PaymentsRoundedIcon />, color: C.col, desc: 'Record cheque / NEFT / UPI receipts', badge: (s) => s.upi_claims, el: () => <ReceiptsEntry /> },
    { key: 'import', label: 'Import receipts', icon: <UploadFileRoundedIcon />, color: C.col, desc: 'Bulk upload from a bank CSV', el: () => <ImportReceipts /> },
    { key: 'emails', label: 'Send bill emails', icon: <ForwardToInboxRoundedIcon />, color: C.col, desc: 'E-mail bills to owners', badge: (s) => s.not_emailed, el: () => <SendEmails /> },
    { key: 'reminders', label: 'Payment reminders', icon: <NotificationsActiveRoundedIcon />, color: C.col, desc: 'Remind units with dues', el: () => <Reminders /> },
    { key: 'adjustment', label: 'Bill adjustment', icon: <TuneRoundedIcon />, color: C.col, desc: 'Credit / debit notes against a unit', el: () => <Adjustments /> },
    { key: 'vouchers', alert: true, label: 'Approve vouchers', icon: <FactCheckRoundedIcon />, color: C.col, desc: 'Pending adjustments and expenses', badge: (s) => s.pending_vouchers, el: () => <Vouchers /> },
  ] },
  { title: 'Review', color: C.rev, items: [
    { key: 'register', label: 'Bill register', icon: <MenuBookRoundedIcon />, color: C.rev, desc: 'Every bill, with filters and export', badge: (s) => s.all_bills, el: () => <BillRegister mode="ALL" /> },
    { key: 'outstanding', label: 'Current outstanding', icon: <AccountBalanceWalletRoundedIcon />, color: C.rev, desc: 'Dues by unit with ageing', badge: (s) => s.unpaid_bills, el: () => <Outstanding /> },
    { key: 'paid', label: 'Already paid bills', icon: <TaskAltRoundedIcon />, color: C.rev, desc: 'Fully settled bills', badge: (s) => s.paid_bills, el: () => <BillRegister mode="PAID" /> },
    { key: 'cancelled', label: 'Cancelled bills', icon: <BlockRoundedIcon />, color: C.rev, desc: 'Cancelled bills and reasons', badge: (s) => s.cancelled_bills, el: () => <BillRegister mode="CANCELLED" /> },
    { key: 'deferment', label: 'Deferment list', icon: <EventRepeatRoundedIcon />, color: C.rev, desc: 'Payment extensions granted', badge: (s) => s.deferments, el: () => <Deferments /> },
    { key: 'parking', label: 'Parking data', icon: <LocalParkingRoundedIcon />, color: C.rev, desc: 'Vehicles and parking charges', badge: (s) => s.vehicles, el: () => <ParkingData /> },
  ] },
  { title: 'Non-members', color: C.nm, items: [
    { key: 'nm-items', label: 'Non-member items', icon: <Inventory2RoundedIcon />, color: C.nm, desc: 'Hall hire, hoardings, towers …', badge: (s) => s.nm_items, el: () => <NonMemberItems /> },
    { key: 'nm-billing', label: 'Non-member billing', icon: <StorefrontRoundedIcon />, color: C.nm, desc: 'Bills and receipts for outsiders', badge: (s) => s.nm_open, el: () => <NonMemberBilling /> },
  ] },
];
const ALL = GROUPS.flatMap((g) => g.items);

export function useBillingSummary() {
  return useQuery({ queryKey: ['billing-summary'], queryFn: () => api.get<Row>('/admin/billing/summary').then((r) => r.data) });
}

export default function BillingHub() {
  const { section = 'overview' } = useParams();
  const nav = useNavigate();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const summary = useBillingSummary();
  const s = summary.data ?? {};
  const current = ALL.find((x) => x.key === section);
  if (section !== 'overview' && !current) return <Navigate to="/admin/billing" replace />;
  const go = (k: string) => nav(k === 'overview' ? '/admin/billing' : `/admin/billing/${k}`);

  const navList = (
    <Paper variant="outlined" sx={{ position: 'sticky', top: 80, maxHeight: 'calc(100vh - 100px)', overflowY: 'auto', borderRadius: 3, py: 1 }}>
      <List dense disablePadding>
        <ListItemButton selected={section === 'overview'} onClick={() => go('overview')} sx={{ mx: 1, borderRadius: 2 }}>
          <ListItemIcon sx={{ minWidth: 34 }}><SpaceDashboardRoundedIcon fontSize="small" /></ListItemIcon>
          <ListItemText primary="Overview" primaryTypographyProps={{ fontWeight: 700, fontSize: 13.5 }} />
        </ListItemButton>
        {GROUPS.map((g) => (
          <Box key={g.title}>
            <ListSubheader disableSticky sx={{ lineHeight: '30px', mt: 1, fontSize: 11, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase', color: g.color, bgcolor: 'transparent' }}>{g.title}</ListSubheader>
            {g.items.map((it) => {
              const b = it.badge?.(s);
              const on = it.key === section;
              return (
                <ListItemButton key={it.key} onClick={() => go(it.key)} sx={{
                  mx: 1, borderRadius: 2, py: 0.5,
                  ...(on ? { bgcolor: alpha(it.color, 0.12), '&:hover': { bgcolor: alpha(it.color, 0.16) }, '& .MuiListItemIcon-root, & .MuiListItemText-primary': { color: it.color } } : {}),
                }}>
                  <ListItemIcon sx={{ minWidth: 34, color: alpha(it.color, 0.85), '& svg': { fontSize: 19 } }}>{it.icon}</ListItemIcon>
                  <ListItemText primary={it.label} primaryTypographyProps={{ fontSize: 13.5, fontWeight: on ? 700 : 500 }} />
                  {!!Number(b) && <Chip size="small" label={b} sx={{ height: 20, fontSize: 11, fontWeight: 700, bgcolor: alpha(it.color, 0.12), color: it.color }} />}
                </ListItemButton>
              );
            })}
          </Box>
        ))}
      </List>
    </Paper>
  );

  return (
    <Box>
      <Box sx={{
        mb: 3, p: { xs: 2.5, md: 3 }, borderRadius: 4, color: '#fff', position: 'relative', overflow: 'hidden',
        background: `linear-gradient(120deg, ${theme.palette.primary.dark} 0%, ${theme.palette.primary.main} 55%, ${alpha(theme.palette.secondary.main, 0.9)} 130%)`,
      }}>
        <Box sx={{ position: 'absolute', right: -40, top: -40, width: 220, height: 220, borderRadius: '50%', bgcolor: alpha('#fff', 0.08) }} />
        <Box sx={{ position: 'absolute', right: 120, bottom: -70, width: 160, height: 160, borderRadius: '50%', bgcolor: alpha('#fff', 0.06) }} />
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={2} sx={{ position: 'relative' }}>
          <Box>
            <Typography variant="overline" sx={{ opacity: 0.85, letterSpacing: '.12em' }}>Billing</Typography>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>{current ? current.label : 'Billing & collections'}</Typography>
            <Typography variant="body2" sx={{ opacity: 0.85 }}>{current ? current.desc : 'Set up, generate, collect and review maintenance bills'}</Typography>
          </Box>
          <Stack direction="row" spacing={3} alignItems="center">
            {[['Outstanding', money(s.outstanding)], ['Unpaid bills', s.unpaid_bills ?? '—'], ['Schemes', s.schemes ?? '—']].map(([l, v]) => (
              <Box key={String(l)}>
                <Typography variant="caption" sx={{ opacity: 0.8 }}>{l}</Typography>
                <Typography sx={{ fontWeight: 800, fontSize: 20 }}>{v}</Typography>
              </Box>
            ))}
          </Stack>
        </Stack>
      </Box>

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: wide ? '220px minmax(0, 1fr)' : '1fr' }}>
        {wide ? navList : (
          <TextField select size="small" label="Billing option" value={section} onChange={(e) => go(e.target.value)} sx={{ bgcolor: '#fff' }}>
            <MenuItem value="overview">Overview</MenuItem>
            {GROUPS.flatMap((g) => [<ListSubheader key={g.title}>{g.title}</ListSubheader>, ...g.items.map((it) => <MenuItem key={it.key} value={it.key}>{it.label}</MenuItem>)])}
          </TextField>
        )}
        <Box sx={{ minWidth: 0 }}>{current ? current.el() : <Overview s={s} go={go} />}</Box>
      </Box>
    </Box>
  );
}

function Overview({ s, go }: { s: Row; go: (k: string) => void }) {
  return (
    <Stack spacing={3}>
      {GROUPS.map((g) => (
        <Box key={g.title}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.25 }}>
            <Box sx={{ width: 4, height: 18, borderRadius: 2, bgcolor: g.color }} />
            <Typography sx={{ fontWeight: 800, color: g.color, textTransform: 'uppercase', fontSize: 12.5, letterSpacing: '.08em' }}>{g.title}</Typography>
          </Stack>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', xl: 'repeat(3, 1fr)' } }}>
            {g.items.map((it) => {
              const b = it.badge?.(s);
              return (
                <Paper key={it.key} variant="outlined" onClick={() => go(it.key)} sx={{
                  p: 2, borderRadius: 3, cursor: 'pointer', display: 'flex', gap: 1.5, alignItems: 'center',
                  background: `linear-gradient(135deg, ${alpha(it.color, 0.07)}, #fff 60%)`, borderColor: alpha(it.color, 0.18),
                  transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 8px 22px ${alpha(it.color, 0.18)}` },
                }}>
                  <Badge color={it.alert ? 'error' : 'default'} badgeContent={Number(b) || 0} max={9999} invisible={!Number(b)}
                    sx={it.alert ? undefined : { '& .MuiBadge-badge': { bgcolor: alpha(it.color, 0.9), color: '#fff' } }}>
                    <Box sx={{ width: 42, height: 42, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: alpha(it.color, 0.13), color: it.color }}>{it.icon}</Box>
                  </Badge>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{it.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{it.desc}</Typography>
                  </Box>
                </Paper>
              );
            })}
          </Box>
        </Box>
      ))}
    </Stack>
  );
}
