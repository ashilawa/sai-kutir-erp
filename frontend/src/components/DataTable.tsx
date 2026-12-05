import { alpha, Box, Paper, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TablePagination, TableRow, useTheme } from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { ReactNode, useEffect, useState } from 'react';
import { Row } from '../api';
import { Empty } from './common';

export interface Column {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render?: (row: Row) => ReactNode;
  /** Hide on small screens ('sm' = below 600px, 'md' = below 900px). */
  hide?: 'sm' | 'md' | 'lg' | 'xl';
  width?: number | string;
}

/**
 * Shared table: striped rows, sticky header, coloured accent per row, optional totals row and client-side paging.
 * Keep the visible columns to the essentials and open a detail drawer on row click for the rest.
 */
export default function DataTable({ columns, rows, onRowClick, empty = 'Nothing to show yet.', dense, accent, footer, pageSize, maxHeight, selectedId }: {
  columns: Column[]; rows: Row[] | undefined; onRowClick?: (row: Row) => void; empty?: string; dense?: boolean;
  accent?: (row: Row) => string | undefined; footer?: Record<string, ReactNode>; pageSize?: number; maxHeight?: number | string; selectedId?: unknown;
}) {
  const theme = useTheme();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(pageSize ?? 0);
  useEffect(() => { setPage(0); }, [rows?.length]);
  if (!rows) return <Paper variant="outlined"><Empty text="Loading…" /></Paper>;
  if (rows.length === 0) return <Paper variant="outlined"><Empty text={empty} /></Paper>;
  const paged = size && rows.length > size ? rows.slice(page * size, page * size + size) : rows;
  const display = (c: Column) => (c.hide ? { display: { xs: 'none', [c.hide]: 'table-cell' } } : {});
  return (
    <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
      <TableContainer sx={{ maxHeight }}>
        <Table size={dense ? 'small' : 'medium'} stickyHeader={!!maxHeight}>
          <TableHead>
            <TableRow>
              {accent && <TableCell sx={{ width: 4, p: 0 }} />}
              {columns.map((c) => (
                <TableCell key={c.key} align={c.align} sx={{ whiteSpace: 'nowrap', width: c.width, ...display(c) }}>{c.label}</TableCell>
              ))}
              {onRowClick && <TableCell sx={{ width: 32, p: 0 }} />}
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.map((r, i) => {
              const a = accent?.(r);
              const selected = selectedId !== undefined && r.id === selectedId;
              return (
                <TableRow key={r.id ?? i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined}
                  sx={{
                    cursor: onRowClick ? 'pointer' : undefined,
                    '&:nth-of-type(even)': { bgcolor: alpha(theme.palette.primary.main, 0.018) },
                    ...(selected ? { bgcolor: `${alpha(theme.palette.primary.main, 0.08)} !important` } : {}),
                    '&:last-child td': { borderBottom: 0 },
                    '& .row-chevron': { opacity: 0.25, transition: 'opacity .15s, transform .15s' },
                    '&:hover .row-chevron': { opacity: 1, transform: 'translateX(2px)' },
                  }}>
                  {accent && <TableCell sx={{ p: 0, width: 4, bgcolor: a ?? 'transparent' }} />}
                  {columns.map((c) => (
                    <TableCell key={c.key} align={c.align} sx={{ whiteSpace: 'nowrap', ...display(c) }}>{c.render ? c.render(r) : String(r[c.key] ?? '')}</TableCell>
                  ))}
                  {onRowClick && <TableCell sx={{ p: 0, pr: 1, width: 32 }}><ChevronRightRoundedIcon className="row-chevron" fontSize="small" color="action" /></TableCell>}
                </TableRow>
              );
            })}
          </TableBody>
          {footer && (
            <TableFooter>
              <TableRow sx={{ '& td': { fontWeight: 750, color: 'text.primary', fontSize: 13.5, bgcolor: alpha(theme.palette.primary.main, 0.05), borderTop: `2px solid ${alpha(theme.palette.primary.main, 0.25)}` } }}>
                {accent && <TableCell sx={{ p: 0 }} />}
                {columns.map((c) => <TableCell key={c.key} align={c.align} sx={{ whiteSpace: 'nowrap', ...display(c) }}>{footer[c.key] ?? ''}</TableCell>)}
                {onRowClick && <TableCell sx={{ p: 0 }} />}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableContainer>
      {!!size && rows.length > size && (
        <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
          <TablePagination component="div" count={rows.length} page={page} rowsPerPage={size} onPageChange={(_, p) => setPage(p)}
            rowsPerPageOptions={[15, 25, 50, 100]} onRowsPerPageChange={(e) => { setSize(Number(e.target.value)); setPage(0); }} />
        </Box>
      )}
    </Paper>
  );
}
