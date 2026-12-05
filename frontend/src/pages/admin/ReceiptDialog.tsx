import { MenuItem, TextField } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errMsg, Row, today } from '../../api';
import { FormDialog, useToast } from '../../components/common';

/** Records a receipt. Money is applied to the unit's oldest unpaid bills; anything extra is kept as an advance. */
export default function ReceiptDialog({ open, onClose, fixedPropertyId }: { open: boolean; onClose: () => void; fixedPropertyId?: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const blank = { propertyId: fixedPropertyId ? String(fixedPropertyId) : '', amount: '', paymentDate: today(), mode: 'UPI', referenceNo: '', bankAccountId: '', remarks: '' };
  const [f, setF] = useState(blank);
  useEffect(() => { if (open) setF({ ...blank, propertyId: fixedPropertyId ? String(fixedPropertyId) : '' }); /* eslint-disable-next-line */ }, [open]);

  const props = useQuery({ queryKey: ['properties'], queryFn: () => api.get<Row[]>('/admin/properties').then((r) => r.data), enabled: open && !fixedPropertyId });
  const banks = useQuery({ queryKey: ['bank-accounts'], queryFn: () => api.get<Row[]>('/admin/bank-accounts').then((r) => r.data), enabled: open });

  const save = useMutation({
    mutationFn: () => api.post('/admin/payments', {
      propertyId: Number(f.propertyId), amount: Number(f.amount), paymentDate: f.paymentDate, mode: f.mode,
      referenceNo: f.referenceNo || null, bankAccountId: f.bankAccountId ? Number(f.bankAccountId) : null, remarks: f.remarks || null,
    }),
    onSuccess: () => {
      toast.ok('Receipt recorded');
      onClose();
      ['payments', 'properties', 'ledger', 'bills', 'dashboard', 'payment-claims'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => toast.fail(errMsg(e)),
  });

  return (
    <FormDialog open={open} title="Record receipt" onClose={onClose} onSubmit={() => save.mutate()} busy={save.isPending} submitLabel="Record">
      {!fixedPropertyId && (
        <TextField select label="Unit" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })} required>
          {(props.data ?? []).map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.wing ? `${p.wing}-` : ''}{p.unit_no} — {p.owners ?? 'no owner'}</MenuItem>)}
        </TextField>
      )}
      <TextField label="Amount (₹)" type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
      <TextField label="Date" type="date" value={f.paymentDate} onChange={(e) => setF({ ...f, paymentDate: e.target.value })} InputLabelProps={{ shrink: true }} required />
      <TextField select label="Mode" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
        {['UPI', 'CASH', 'NEFT', 'CHEQUE', 'OTHER'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
      </TextField>
      {f.mode !== 'CASH' && (
        <>
          <TextField label="UTR / cheque / reference no" value={f.referenceNo} onChange={(e) => setF({ ...f, referenceNo: e.target.value })} />
          <TextField select label="Bank account" value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })} helperText="Leave blank for the default account">
            <MenuItem value="">Default account</MenuItem>
            {(banks.data ?? []).map((b) => <MenuItem key={b.id} value={String(b.id)}>{b.display_name}</MenuItem>)}
          </TextField>
        </>
      )}
      <TextField label="Remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
    </FormDialog>
  );
}
