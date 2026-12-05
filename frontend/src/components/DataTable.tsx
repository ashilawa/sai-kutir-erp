import { Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import { ReactNode } from 'react';
import { Row } from '../api';
import { Empty } from './common';

export interface Column {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render?: (row: Row) => ReactNode;
}

export default function DataTable({ columns, rows, onRowClick, empty = 'Nothing to show yet.', dense }: {
  columns: Column[]; rows: Row[] | undefined; onRowClick?: (row: Row) => void; empty?: string; dense?: boolean;
}) {
  if (!rows) return <Empty text="Loading…" />;
  if (rows.length === 0) return <Paper variant="outlined"><Empty text={empty} /></Paper>;
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size={dense ? 'small' : 'medium'}>
        <TableHead>
          <TableRow>
            {columns.map((c) => (
              <TableCell key={c.key} align={c.align} sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{c.label}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={r.id ?? i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
              {columns.map((c) => (
                <TableCell key={c.key} align={c.align} sx={{ whiteSpace: 'nowrap' }}>{c.render ? c.render(r) : String(r[c.key] ?? '')}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
