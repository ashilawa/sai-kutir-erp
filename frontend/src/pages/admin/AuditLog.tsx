import { useQuery } from '@tanstack/react-query';
import { api, Row } from '../../api';
import { PageHeader } from '../../components/common';
import DataTable from '../../components/DataTable';

export default function AuditLog() {
  const { data } = useQuery({ queryKey: ['audit'], queryFn: () => api.get<Row[]>('/admin/audit-logs').then((r) => r.data) });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Who did what — the latest 300 actions" />
      <DataTable rows={data} dense empty="Nothing recorded yet."
        columns={[
          { key: 'created_at', label: 'When', render: (r) => new Date(r.created_at).toLocaleString('en-IN') },
          { key: 'user_name', label: 'User' },
          { key: 'action', label: 'Action' },
          { key: 'details', label: 'Details' },
        ]} />
    </>
  );
}
