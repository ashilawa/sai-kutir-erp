import { Alert, Box, Card, CardContent, Stack, Typography } from '@mui/material';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import { useQuery } from '@tanstack/react-query';
import { api, dateStr, Row } from '../../api';
import { PageHeader } from '../../components/common';
import { CATEGORY_COLORS, CategoryChip } from '../admin/Notices';

export function NoticeCard({ n, compact }: { n: Row; compact?: boolean }) {
  return (
    <Card sx={{ borderLeft: `4px solid ${CATEGORY_COLORS[n.category] ?? '#546e7a'}` }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          {n.is_pinned && <PushPinRoundedIcon fontSize="small" color="primary" />}
          <Typography fontWeight={700} sx={{ flex: 1 }}>{n.title}</Typography>
          <CategoryChip c={n.category} />
        </Stack>
        <Typography variant="caption" color="text.secondary">{dateStr(n.published_at)}</Typography>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 1, ...(compact ? { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}) }}>
          {n.body}
        </Typography>
      </CardContent>
    </Card>
  );
}

export default function MemberNotices() {
  const { data } = useQuery({ queryKey: ['member-notices'], queryFn: () => api.get<Row[]>('/member/notices').then((r) => r.data) });
  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      <PageHeader title="Notice board" subtitle="Circulars and announcements from your society" />
      {data?.length === 0 && <Alert severity="info">No notices right now.</Alert>}
      <Stack spacing={2}>{data?.map((n) => <NoticeCard key={n.id} n={n} />)}</Stack>
    </Box>
  );
}
