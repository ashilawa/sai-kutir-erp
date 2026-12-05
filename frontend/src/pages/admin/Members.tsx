import { Alert, Box, Button, Chip, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import PersonAddAlt1RoundedIcon from '@mui/icons-material/PersonAddAlt1Rounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import VpnKeyRoundedIcon from '@mui/icons-material/VpnKeyRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import HomeWorkRoundedIcon from '@mui/icons-material/HomeWorkRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateStr, errMsg, Row } from '../../api';
import { ROLE_LABEL, useAuth, WRITE_ROLES, COMMITTEE_ROLES } from '../../auth';
import { FormDialog, PageHeader, useToast } from '../../components/common';
import DataTable from '../../components/DataTable';
import { DetailDrawer, DrawerSection, FilterChips, KV, MiniStat, NameAvatar, SearchField, StatGrid, StatusPill, downloadCsv } from '../../components/ui';

const REL: Record<string, { label: string; color: string }> = {
  OWNER: { label: 'Owner', color: '#1565c0' }, CO_OWNER: { label: 'Co-owner', color: '#00897b' }, FAMILY: { label: 'Family', color: '#7b1fa2' }, TENANT: { label: 'Tenant', color: '#ef6c00' },
};
const links = (m: Row): Row[] => { try { return m.links_json ? JSON.parse(m.links_json) : []; } catch { return []; } };
const mainRel = (m: Row) => (['OWNER', 'CO_OWNER', 'FAMILY', 'TENANT'][Number(m.rel_rank ?? 5) - 1] ?? 'NONE');
const OCC: Record<string, string> = { SELF: 'Owner-occupied', OWNER_OCCUPIED: 'Owner-occupied', TENANTED: 'Let out', VACANT: 'Vacant' };

export default function Members() {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const { session } = useAuth();
  const canWrite = WRITE_ROLES.includes(session?.role ?? '');
  const canImport = COMMITTEE_ROLES.includes(session?.role ?? '');
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [f, setF] = useState({ fullName: '', phone: '', email: '', propertyId: '', relation: 'OWNER' });
  const [edit, setEdit] = useState<Row | null>(null);
  const [selId, setSelId] = useState<number | null>(null);
  const [creds, setCreds] = useState<{ email: string; password: string | null } | null>(null);
  const [rel, setRel] = useState('ALL');
  const [wing, setWing] = useState('');
  const [quick, setQuick] = useState('');
  const [search, setSearch] = useState('');

  const members = useQuery({ queryKey: ['members'], queryFn: () => api.get<Row[]>('/admin/members').then((r) => r.data) });
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: open });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['members'] }); qc.invalidateQueries({ queryKey: ['properties'] }); };

  const create = useMutation({
    mutationFn: () => api.post('/admin/members', { ...f, propertyId: f.propertyId ? Number(f.propertyId) : null, primary: true }),
    onSuccess: () => { toast.ok('Member added'); setOpen(false); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: () => api.put(`/admin/members/${edit!.id}`, { fullName: edit!.full_name, phone: edit!.phone, email: edit!.email }),
    onSuccess: () => { toast.ok('Member updated'); setEdit(null); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const login = useMutation({
    mutationFn: (id: number) => api.post<Row>(`/admin/members/${id}/login`).then((r) => r.data),
    onSuccess: (d) => { setCreds({ email: d.email, password: d.temporaryPassword }); refresh(); },
    onError: (e) => toast.fail(errMsg(e)),
  });

  const all = members.data ?? [];
  const wings = useMemo(() => [...new Set(all.map((m) => m.wing).filter(Boolean))].sort() as string[], [all]);
  const quickFilters: Record<string, (m: Row) => boolean> = {
    '': () => true, MISSING: (m) => !!m.missing_contact, LOGIN: (m) => !!m.has_login, NOLOGIN: (m) => !m.has_login && !m.missing_contact,
  };
  const rows = all.filter((m) => (rel === 'ALL' || mainRel(m) === rel) && (!wing || links(m).some((l) => l.wing === wing)) && quickFilters[quick](m)
    && (!search || `${m.full_name} ${m.units ?? ''} ${m.phone ?? ''} ${m.email ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const sel = all.find((m) => m.id === selId) ?? null;
  const count = (r: string) => all.filter((m) => mainRel(m) === r).length;

  return (
    <>
      <PageHeader title="Members/ownership" subtitle="Owners, co-owners, family and tenants — who owns or lives in each unit"
        actions={<>
          {canImport && <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => setImporting(true)}>Onboard residents (CSV)</Button>}
          {canWrite && <Button variant="contained" startIcon={<PersonAddAlt1RoundedIcon />} onClick={() => setOpen(true)}>Add member</Button>}
        </>} />
      <StatGrid>
        <MiniStat label="Members" value={all.length} sub={`${count('OWNER') + count('CO_OWNER')} owners & co-owners`} color="#1565c0" icon={<PeopleAltRoundedIcon />} onClick={() => { setQuick(''); setRel('ALL'); }} active={!quick && rel === 'ALL'} />
        <MiniStat label="Portal access" value={all.filter((m) => m.has_login).length} sub="Can sign in" color="#2e7d32" icon={<VpnKeyRoundedIcon />} onClick={() => setQuick('LOGIN')} active={quick === 'LOGIN'} />
        <MiniStat label="Ready for login" value={all.filter(quickFilters.NOLOGIN).length} sub="Contact complete, no login" color="#7b1fa2" icon={<HomeWorkRoundedIcon />} onClick={() => setQuick('NOLOGIN')} active={quick === 'NOLOGIN'} />
        <MiniStat label="Contact missing" value={all.filter((m) => m.missing_contact).length} sub="Mobile or e-mail needed" color="#ef6c00" icon={<WarningAmberRoundedIcon />} onClick={() => setQuick('MISSING')} active={quick === 'MISSING'} />
      </StatGrid>

      <Box sx={{ p: { xs: 1.5, md: 2 }, borderRadius: 3, bgcolor: '#fff', border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} justifyContent="space-between" spacing={1.5} sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <FilterChips value={rel} onChange={setRel} options={[
              { value: 'ALL', label: 'All', count: all.length }, { value: 'OWNER', label: 'Owners', count: count('OWNER') }, { value: 'CO_OWNER', label: 'Co-owners', count: count('CO_OWNER') },
              { value: 'FAMILY', label: 'Family', count: count('FAMILY') }, { value: 'TENANT', label: 'Tenants', count: count('TENANT') }]} />
            {wings.length > 1 && (
              <TextField select size="small" label="Wing" value={wing} onChange={(e) => setWing(e.target.value)} sx={{ minWidth: 140 }}>
                <MenuItem value="">All wings</MenuItem>
                {wings.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
              </TextField>
            )}
          </Stack>
          <Stack direction="row" spacing={1}>
            <SearchField value={search} onChange={setSearch} placeholder="Name, unit, mobile or e-mail" />
            <Button startIcon={<DownloadRoundedIcon />} onClick={() => downloadCsv('members.csv', [
              { key: 'full_name', label: 'Name' }, { key: 'units', label: 'Units' }, { key: 'phone', label: 'Mobile' }, { key: 'email', label: 'Email' },
              { key: 'has_login', label: 'Portal access', value: (m) => (m.has_login ? 'Yes' : 'No') }], rows)}>Export</Button>
          </Stack>
        </Stack>
        <DataTable rows={members.isLoading ? undefined : rows} onRowClick={(m) => setSelId(m.id)} selectedId={selId ?? undefined} pageSize={25} empty="No members match."
          accent={(m) => REL[mainRel(m)]?.color}
          columns={[
            { key: 'full_name', label: 'Member', render: (m) => (
              <Stack direction="row" spacing={1.25} alignItems="center">
                <NameAvatar name={m.full_name} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700} noWrap sx={{ maxWidth: 260 }}>{m.full_name}</Typography>
                  {m.committee_title && <Typography variant="caption" sx={{ color: '#c2185b', fontWeight: 700 }}>{m.committee_title}</Typography>}
                </Box>
              </Stack>) },
            { key: 'units', label: 'Unit(s)', render: (m) => {
              const ls = links(m);
              if (!ls.length) return <Typography variant="caption" color="text.secondary">No unit</Typography>;
              return <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>{ls.slice(0, 3).map((l) => {
                const c = REL[l.relation]?.color ?? '#607d8b';
                return <Chip key={l.link_id} size="small" label={<span><b>{l.unit}</b> · {REL[l.relation]?.label ?? l.relation}</span>} sx={{ bgcolor: `${c}14`, color: c, border: `1px solid ${c}33` }} />;
              })}{ls.length > 3 && <Chip size="small" label={`+${ls.length - 3}`} />}</Stack>;
            } },
            { key: 'contact', label: 'Contact', hide: 'md', render: (m) => (m.missing_contact
              ? <Tooltip title="Mobile and e-mail are required for portal access"><span><StatusPill status="PENDING" label={!m.phone ? 'Mobile missing' : 'E-mail missing'} /></span></Tooltip>
              : <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: 'text.secondary' }}><PhoneRoundedIcon sx={{ fontSize: 16 }} /><Typography variant="body2">{m.phone}</Typography></Stack>) },
            { key: 'has_login', label: 'Portal', render: (m) => (m.has_login
              ? <StatusPill status="PAID" label={m.login_role && m.login_role !== 'MEMBER' ? ROLE_LABEL[m.login_role] ?? 'Active' : 'Active'} />
              : <StatusPill status="DRAFT" label="No login" />) },
          ]} />
      </Box>

      <DetailDrawer open={!!sel} onClose={() => setSelId(null)} width={480} title={sel?.full_name}
        subtitle={sel?.committee_title ? `Managing committee · ${sel.committee_title}` : sel?.units ? `${links(sel).length} unit link(s)` : 'Not linked to a unit'}
        avatar={sel && <NameAvatar name={sel.full_name} size={48} />}
        chips={sel && <>
          {sel.has_login ? <StatusPill status="PAID" label={`Portal: ${ROLE_LABEL[sel.login_role] ?? 'Active'}`} /> : <StatusPill status="DRAFT" label="No portal login" />}
          {sel.missing_contact && <StatusPill status="PENDING" label="Contact missing" />}
        </>}
        actions={sel && canWrite && <>
          <Button variant="contained" onClick={() => setEdit({ ...sel, phone: sel.phone ?? '', email: sel.email ?? '' })}>Edit contact</Button>
          {!sel.has_login && !sel.missing_contact && <Button variant="outlined" startIcon={<VpnKeyRoundedIcon />} onClick={() => login.mutate(sel.id)} disabled={login.isPending}>Create login</Button>}
        </>}>
        {sel && <>
          <DrawerSection title="Contact">
            <KV label="Mobile" value={sel.phone ? <a href={`tel:${sel.phone}`}>{sel.phone}</a> : <Typography component="span" color="warning.main" variant="body2">Missing</Typography>} />
            <KV label="E-mail" value={sel.email ? <a href={`mailto:${sel.email}`}>{sel.email}</a> : <Typography component="span" color="warning.main" variant="body2">Missing</Typography>} />
            <KV label="Last sign-in" value={sel.last_login_at ? dateStr(sel.last_login_at) : sel.has_login ? 'Never' : '—'} />
          </DrawerSection>
          <DrawerSection title="Units & ownership">
            {links(sel).length === 0 && <Typography variant="body2" color="text.secondary">Not linked to any unit. Link them from the unit's page.</Typography>}
            {links(sel).map((l) => {
              const c = REL[l.relation]?.color ?? '#607d8b';
              return (
                <Box key={l.link_id} onClick={() => nav(`/admin/properties/${l.property_id}`)} sx={{
                  p: 1.5, mb: 1, borderRadius: 2, cursor: 'pointer', border: `1px solid ${c}40`, background: `linear-gradient(135deg, ${c}10, #fff 70%)`, '&:hover': { boxShadow: 2 },
                }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography fontWeight={800}>{l.unit}</Typography>
                    <Chip size="small" label={REL[l.relation]?.label ?? l.relation} sx={{ bgcolor: c, color: '#fff', fontWeight: 700 }} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {[l.type, OCC[l.occupancy], l.from && `since ${dateStr(l.from)}`, l.primary && 'primary contact'].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
              );
            })}
            <Typography variant="caption" color="text.secondary">Ownership transfers and move-outs are done from the unit's page.</Typography>
          </DrawerSection>
        </>}
      </DetailDrawer>

      <FormDialog open={open} title="Add member" onClose={() => setOpen(false)} onSubmit={() => create.mutate()} busy={create.isPending}>
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        <TextField label="Mobile number" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
        <TextField label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        <TextField select label="Unit (optional)" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
          <MenuItem value="">None</MenuItem>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no}</MenuItem>)}
        </TextField>
        <TextField select label="Relation" value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })}>
          {[['OWNER', 'Owner'], ['CO_OWNER', 'Co-owner'], ['FAMILY', 'Family member']].map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </FormDialog>
      {edit && (
        <FormDialog open title="Edit member" onClose={() => setEdit(null)} onSubmit={() => update.mutate()} busy={update.isPending}>
          <TextField label="Full name" value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} required />
          <TextField label="Mobile number" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
          <TextField label="Email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
        </FormDialog>
      )}
      <FormDialog open={!!creds} title="Login created" onClose={() => setCreds(null)} onSubmit={() => setCreds(null)} submitLabel="Done">
        <div>Email: <b>{creds?.email}</b></div>
        {creds?.password
          ? <div>Temporary password (shown once — share it securely): <b>{creds.password}</b></div>
          : <div>This person already had an account; they can sign in with their existing password.</div>}
      </FormDialog>
      <OnboardDialog open={importing} onClose={() => setImporting(false)} onDone={refresh} />
    </>
  );
}

/** Bulk onboarding from the Resident_Data_Upload.csv format: preview, then import. */
function OnboardDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<Row | null>(null);
  const tpl = useQuery({ queryKey: ['resident-template'], enabled: open, queryFn: () => api.get<Row>('/admin/onboarding/residents/template').then((r) => r.data) });
  const run = useMutation({
    mutationFn: (commit: boolean) => api.post<Row>('/admin/onboarding/residents', { csv, commit }).then((r) => r.data),
    onSuccess: (d) => { setResult(d); if (d.committed) { toast.ok(`Imported ${d.units} units, ${d.owners} owners, ${d.tenants} tenants, ${d.vehicles} vehicles`); onDone(); } },
    onError: (e) => toast.fail(errMsg(e)),
  });
  const close = () => { setCsv(''); setResult(null); onClose(); };
  const rows: Row[] = (result?.rows ?? []).map((r: Row, i: number) => ({ ...r, id: i }));
  const submit = () => {
    if (result?.committed) return close();
    if (!csv.trim()) return toast.fail('Choose a CSV file first');
    run.mutate(!!result && !result.errors);
  };
  return (
    <FormDialog open={open} title="Onboard residents from CSV" onClose={close} maxWidth="md" busy={run.isPending} onSubmit={submit}
      submitLabel={result?.committed ? 'Done' : result && !result.errors ? `Import ${result.units} units` : 'Preview'}>
      <Alert severity="info">
        Use the <b>Resident_Data_Upload.csv</b> format: BLOCK, Flat, BHK, Area, owner name(s) (join co-owners with “&amp;”), parking, mobile, e-mail, accommodation (SELF / LETOUT / VACANT) and tenant details.
        Existing units are updated and new ones created. Preview first — nothing is saved until you import.
      </Alert>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button variant="outlined" component="label" startIcon={<UploadFileRoundedIcon />}>Choose CSV
          <input hidden type="file" accept=".csv,text/csv" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) fl.text().then((t) => { setCsv(t); setResult(null); }); }} />
        </Button>
        <Button startIcon={<DownloadRoundedIcon />} disabled={!tpl.data} onClick={() => {
          const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`${tpl.data!.header}\n${tpl.data!.sample}\n`], { type: 'text/csv' })); a.download = 'Resident_Data_Upload.csv'; a.click();
        }}>Download template</Button>
        {csv && <Typography variant="body2" color="text.secondary">{csv.split('\n').filter((l) => l.trim()).length - 1} data rows loaded</Typography>}
      </Stack>
      {result && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip color="primary" label={`${result.units} units`} /><Chip label={`${result.owners} owners`} /><Chip label={`${result.tenants} tenants`} /><Chip label={`${result.vehicles} vehicles`} />
            {result.errors > 0 && <Chip color="error" label={`${result.errors} error(s) — fix the file and preview again`} />}
            {result.committed && <Chip color="success" label="Imported" />}
          </Stack>
          <DataTable rows={rows} dense maxHeight={340} accent={(r) => (r.status === 'ERROR' ? '#c62828' : r.status === 'WARN' ? '#ef6c00' : '#2e7d32')}
            columns={[
              { key: 'line', label: 'Line' },
              { key: 'unit', label: 'Unit', render: (r) => <b>{r.unit}</b> },
              { key: 'action', label: 'Action' },
              { key: 'owner', label: 'Owner(s)', render: (r) => <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>{r.owner}</Typography> },
              { key: 'occupancy', label: 'Occupancy', hide: 'sm' },
              { key: 'status', label: 'Check', render: (r) => (r.status === 'ERROR' ? <Typography variant="body2" color="error">{r.error}</Typography>
                : r.warnings?.length ? <Tooltip title={r.warnings.join('; ')}><span><StatusPill status="PENDING" label={`${r.warnings.length} warning(s)`} /></span></Tooltip> : <StatusPill status="PAID" label="OK" />) },
            ]} />
        </>
      )}
    </FormDialog>
  );
}
