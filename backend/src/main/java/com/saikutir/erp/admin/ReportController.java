package com.saikutir.erp.admin;

import com.saikutir.erp.security.TenantContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class ReportController {

    private final JdbcClient jdbc;

    public ReportController(JdbcClient jdbc) { this.jdbc = jdbc; }

    @GetMapping("/reports/dashboard")
    public Map<String, Object> dashboard() {
        long sid = TenantContext.require();
        var fy = jdbc.sql("""
                select id, label, start_date, end_date from financial_years where society_id = :sid
                order by (current_date between start_date and end_date) desc, start_date desc limit 1
                """).param("sid", sid).query().listOfRows().stream().findFirst();
        Map<String, Object> out = new LinkedHashMap<>();
        if (fy.isEmpty()) return out;
        LocalDate from = LocalDate.parse(String.valueOf(fy.get().get("start_date")));
        LocalDate to = LocalDate.parse(String.valueOf(fy.get().get("end_date")));
        out.put("financialYear", fy.get().get("label"));
        out.putAll(jdbc.sql("""
                select
                  (select coalesce(sum(balance) filter (where balance > 0), 0) from v_property_balance where society_id = :sid) as outstanding,
                  (select coalesce(-sum(balance) filter (where balance < 0), 0) from v_property_balance where society_id = :sid) as advances,
                  (select count(*) from v_property_balance where society_id = :sid and balance > 0) as defaulters,
                  (select count(*) from properties where society_id = :sid and status = 'ACTIVE') as properties,
                  (select coalesce(sum(total), 0) from bills where society_id = :sid and status <> 'CANCELLED' and bill_date between :from and :to) as billed,
                  (select coalesce(sum(amount), 0) from payments where society_id = :sid and status <> 'CANCELLED' and payment_date between :from and :to) as collected,
                  (select coalesce(sum(total), 0) from expenses where society_id = :sid and status in ('APPROVED','PAID') and expense_date between :from and :to) as expenses,
                  (select coalesce(sum(l.debit - l.credit), 0) from journal_lines l
                     join accounts a on a.society_id = l.society_id and a.id = l.account_id
                    where l.society_id = :sid and (a.code = '1000' or a.code like '1100%')) as cash_and_bank,
                  (select count(*) from payment_claims where society_id = :sid and status = 'PENDING') as pending_claims
                """).param("sid", sid).param("from", from).param("to", to).query().singleRow());
        out.put("trend", jdbc.sql("""
                select m.month, coalesce(b.billed, 0) as billed, coalesce(c.collected, 0) as collected, coalesce(x.spent, 0) as spent
                from (select to_char(d, 'YYYY-MM') as month from generate_series(date_trunc('month', cast(:from as date)), date_trunc('month', cast(:to as date)), interval '1 month') d) m
                left join (select to_char(bill_date, 'YYYY-MM') mth, sum(total) billed from bills where society_id = :sid and status <> 'CANCELLED' group by 1) b on b.mth = m.month
                left join (select to_char(payment_date, 'YYYY-MM') mth, sum(amount) collected from payments where society_id = :sid and status <> 'CANCELLED' group by 1) c on c.mth = m.month
                left join (select to_char(expense_date, 'YYYY-MM') mth, sum(total) spent from expenses where society_id = :sid and status in ('APPROVED','PAID') group by 1) x on x.mth = m.month
                order by m.month
                """).param("sid", sid).param("from", from).param("to", to).query().listOfRows());
        return out;
    }

    @GetMapping("/reports/defaulters")
    public List<Map<String, Object>> defaulters() {
        return jdbc.sql("""
                select p.id as property_id, coalesce(p.wing || '-', '') || p.unit_no as unit, p.property_type, b.balance,
                       (select min(bl.due_date) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as oldest_due,
                       (select count(*) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as open_bills,
                       (select m.full_name from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.to_date is null
                         order by pm.is_primary desc, pm.id limit 1) as contact,
                       (select m.phone from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.to_date is null
                         order by pm.is_primary desc, pm.id limit 1) as phone
                from v_property_balance b join properties p on p.society_id = b.society_id and p.id = b.property_id
                where b.society_id = :sid and b.balance > 0 order by b.balance desc
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @GetMapping("/reports/trial-balance")
    public List<Map<String, Object>> trialBalance(@RequestParam LocalDate from, @RequestParam LocalDate to) {
        return jdbc.sql("select * from trial_balance(:sid, :from, :to)")
                .param("sid", TenantContext.require()).param("from", from).param("to", to).query().listOfRows();
    }

    @GetMapping("/properties/{id}/ledger")
    public List<Map<String, Object>> ledger(@PathVariable long id) {
        return ledger(jdbc, TenantContext.require(), id);
    }

    /** Unit statement with running balance (positive = member owes; negative = advance). Shared with the member portal. */
    static List<Map<String, Object>> ledger(JdbcClient jdbc, long sid, long propertyId) {
        return jdbc.sql("""
                select e.entry_date, e.voucher_type, coalesce(b.bill_no, pay.receipt_no) as reference, e.narration,
                       l.debit, l.credit,
                       sum(l.debit - l.credit) over (order by e.entry_date, e.id, l.id) as balance
                from journal_lines l
                join journal_entries e on e.society_id = l.society_id and e.id = l.entry_id
                left join bills b on b.society_id = e.society_id and e.source_type = 'BILL' and b.id = e.source_id
                left join payments pay on pay.society_id = e.society_id and e.source_type = 'PAYMENT' and pay.id = e.source_id
                where l.society_id = :sid and l.property_id = :p
                order by e.entry_date, e.id, l.id
                """).param("sid", sid).param("p", propertyId).query().listOfRows();
    }
}
