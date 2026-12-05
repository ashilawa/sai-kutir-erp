package com.saikutir.erp.admin;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/** Manual vouchers (journal, payment, receipt, contra), chart of accounts, cash / bank book, opening balances and document numbering. */
@RestController
@RequestMapping("/api/admin/accounting")
public class AccountingController {

    static final String FINANCE = "hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')";

    record Line(@NotNull Long accountId, Long propertyId, BigDecimal debit, BigDecimal credit, String narration) {}
    record VoucherRequest(@NotBlank String voucherType, @NotNull LocalDate date, @NotBlank String narration, String reference, String party,
                          @NotNull List<Line> lines) {}
    record ReverseRequest(@NotBlank String reason, LocalDate date) {}
    record AccountRequest(String code, @NotBlank String name, @NotBlank String accountType, String tallyGroup) {}
    record AccountUpdate(@NotBlank String name, String tallyGroup, Boolean active) {}
    record OpeningRow(@NotNull Long propertyId, BigDecimal amount) {}
    record OpeningRequest(@NotNull LocalDate date, @NotNull List<OpeningRow> rows, String note) {}
    record NumberingRequest(String billPrefix, Long billNext, String receiptPrefix, Long receiptNext) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final ObjectMapper json;

    public AccountingController(JdbcClient jdbc, AuditService audit, ObjectMapper json) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.json = json;
    }

    private static long sid() { return TenantContext.require(); }

    // ------------------------------------------------------------------ vouchers

    @GetMapping("/vouchers")
    public List<Map<String, Object>> vouchers(@RequestParam(required = false) String type, @RequestParam(required = false) LocalDate from,
                                              @RequestParam(required = false) LocalDate to, @RequestParam(defaultValue = "false") boolean all) {
        return jdbc.sql("""
                select je.id, je.entry_no, je.entry_date, je.voucher_type, je.narration, je.reference, je.party, je.source_type,
                       je.reverses_entry_id, je.created_at, u.full_name as created_by_name,
                       (select sum(debit) from journal_lines jl where jl.society_id = je.society_id and jl.entry_id = je.id) as amount,
                       (select string_agg(distinct a.name, ', ') from journal_lines jl join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                         where jl.society_id = je.society_id and jl.entry_id = je.id and jl.debit > 0) as debit_accounts,
                       (select string_agg(distinct a.name, ', ') from journal_lines jl join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                         where jl.society_id = je.society_id and jl.entry_id = je.id and jl.credit > 0) as credit_accounts,
                       exists (select 1 from journal_entries r where r.society_id = je.society_id and r.reverses_entry_id = je.id) as reversed
                from journal_entries je left join users u on u.id = je.created_by
                where je.society_id = :sid
                  and (:all or je.source_type = 'VOUCHER')
                  and (cast(:t as text) is null or je.voucher_type = :t)
                  and (cast(:f as date) is null or je.entry_date >= :f) and (cast(:to as date) is null or je.entry_date <= :to)
                order by je.entry_date desc, je.id desc limit 1000
                """).param("sid", sid()).param("all", all).param("t", blank(type)).param("f", from).param("to", to).query().listOfRows();
    }

    @GetMapping("/vouchers/{id}")
    public Map<String, Object> voucher(@PathVariable long id) {
        Map<String, Object> v = new LinkedHashMap<>(Rows.one(jdbc.sql("""
                select je.*, u.full_name as created_by_name from journal_entries je left join users u on u.id = je.created_by
                where je.society_id = :sid and je.id = :id""").param("sid", sid()).param("id", id).query().listOfRows(), "Voucher"));
        v.put("lines", jdbc.sql("""
                select jl.id, jl.account_id, a.code, a.name as account_name, jl.property_id, jl.debit, jl.credit, jl.narration
                from journal_lines jl join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                where jl.society_id = :sid and jl.entry_id = :id order by jl.debit desc, jl.id""").param("sid", sid()).param("id", id).query().listOfRows());
        return v;
    }

    @PostMapping("/vouchers")
    @PreAuthorize(FINANCE)
    @Transactional
    public Map<String, Object> postVoucher(@Valid @RequestBody VoucherRequest r) throws Exception {
        String type = r.voucherType().trim().toUpperCase();
        if (!Set.of("JOURNAL", "PAYMENT", "RECEIPT", "CONTRA").contains(type)) throw Rows.bad("Voucher type must be Journal, Payment, Receipt or Contra");
        List<Map<String, Object>> lines = new ArrayList<>();
        BigDecimal dr = BigDecimal.ZERO, cr = BigDecimal.ZERO;
        Set<Long> ids = new HashSet<>();
        for (Line l : r.lines()) {
            BigDecimal d = l.debit() == null ? BigDecimal.ZERO : l.debit(), c = l.credit() == null ? BigDecimal.ZERO : l.credit();
            if (d.signum() < 0 || c.signum() < 0) throw Rows.bad("Amounts cannot be negative");
            if (d.signum() > 0 && c.signum() > 0) throw Rows.bad("A line is either debit or credit, not both");
            if (d.signum() == 0 && c.signum() == 0) continue;
            dr = dr.add(d); cr = cr.add(c); ids.add(l.accountId());
            Map<String, Object> m = new HashMap<>();
            m.put("account_id", l.accountId()); m.put("debit", d); m.put("credit", c); m.put("narration", blank(l.narration()));
            m.put("property_id", l.propertyId());
            lines.add(m);
        }
        if (lines.size() < 2) throw Rows.bad("A voucher needs at least one debit and one credit line");
        if (dr.compareTo(cr) != 0) throw Rows.bad("Debits (" + dr + ") and credits (" + cr + ") must be equal");
        // unit receivable accounts carry their unit so that unit ledgers stay correct
        List<Map<String, Object>> accs = jdbc.sql("select id, property_id, code, account_type from accounts where society_id = :sid and id in (:ids)")
            .param("sid", sid()).param("ids", ids).query().listOfRows();
        if (accs.size() != ids.size()) throw Rows.bad("Unknown account in voucher");
        Map<Long, Map<String, Object>> byId = new HashMap<>();
        accs.forEach(a -> byId.put(((Number) a.get("id")).longValue(), a));
        for (Map<String, Object> m : lines) {
            Object p = byId.get((Long) m.get("account_id")).get("property_id");
            if (p != null) m.put("property_id", p);
        }
        if ("CONTRA".equals(type)) {
            boolean ok = accs.stream().allMatch(a -> String.valueOf(a.get("code")).startsWith("1000") || String.valueOf(a.get("code")).startsWith("1100"));
            if (!ok) throw Rows.bad("A contra voucher only moves money between cash and bank accounts");
        }
        long id = jdbc.sql("select post_voucher(:sid, :d, :t, :n, :ref, :party, :u, cast(:lines as jsonb))")
            .param("sid", sid()).param("d", r.date()).param("t", type).param("n", r.narration().trim()).param("ref", r.reference())
            .param("party", r.party()).param("u", CurrentUser.id()).param("lines", json.writeValueAsString(lines)).query(Long.class).single();
        audit.log("VOUCHER_POSTED", "journal_entry", id, Map.of("type", type, "amount", dr));
        return Map.of("id", id, "entryNo", jdbc.sql("select entry_no from journal_entries where society_id = :sid and id = :id")
            .param("sid", sid()).param("id", id).query(Long.class).single());
    }

    @PostMapping("/vouchers/{id}/reverse")
    @PreAuthorize(FINANCE)
    @Transactional
    public Map<String, Object> reverse(@PathVariable long id, @Valid @RequestBody ReverseRequest r) throws Exception {
        Map<String, Object> v = Rows.one(jdbc.sql("select * from journal_entries where society_id = :sid and id = :id")
            .param("sid", sid()).param("id", id).query().listOfRows(), "Voucher");
        if (!"VOUCHER".equals(v.get("source_type"))) throw Rows.bad("Only manual vouchers can be reversed here — cancel bills and receipts from Billing");
        if (v.get("reverses_entry_id") != null) throw Rows.bad("This entry is itself a reversal");
        Boolean done = jdbc.sql("select exists(select 1 from journal_entries where society_id = :sid and reverses_entry_id = :id)")
            .param("sid", sid()).param("id", id).query(Boolean.class).single();
        if (done) throw Rows.bad("Already reversed");
        String lines = jdbc.sql("""
                select jsonb_agg(jsonb_build_object('account_id', account_id, 'property_id', property_id, 'debit', credit, 'credit', debit, 'narration', 'Reversal'))::text
                from journal_lines where society_id = :sid and entry_id = :id""").param("sid", sid()).param("id", id).query(String.class).single();
        LocalDate d = r.date() != null ? r.date() : LocalDate.now();
        long rid = jdbc.sql("select post_voucher(:sid, :d, :t, :n, :ref, :party, :u, cast(:lines as jsonb), :rev)")
            .param("sid", sid()).param("d", d).param("t", v.get("voucher_type")).param("n", "Reversal of #" + v.get("entry_no") + ": " + r.reason().trim())
            .param("ref", v.get("reference")).param("party", v.get("party")).param("u", CurrentUser.id()).param("lines", lines).param("rev", id)
            .query(Long.class).single();
        audit.log("VOUCHER_REVERSED", "journal_entry", id, Map.of("reversal", rid, "reason", r.reason()));
        return Map.of("id", rid);
    }

    // ------------------------------------------------------------------ chart of accounts

    @GetMapping("/accounts")
    public List<Map<String, Object>> accounts(@RequestParam(defaultValue = "false") boolean units) {
        return jdbc.sql("""
                select a.id, a.code, a.name, a.account_type, a.tally_group, a.is_system, a.is_active, a.property_id,
                       coalesce(sum(jl.debit), 0) as debit, coalesce(sum(jl.credit), 0) as credit,
                       coalesce(sum(jl.debit - jl.credit), 0) as balance, count(jl.id) as entries
                from accounts a left join journal_lines jl on jl.society_id = a.society_id and jl.account_id = a.id
                where a.society_id = :sid and (:units or a.property_id is null)
                group by a.id order by a.code""").param("sid", sid()).param("units", units).query().listOfRows();
    }

    @PostMapping("/accounts")
    @PreAuthorize(FINANCE)
    @Transactional
    public Map<String, Object> addAccount(@Valid @RequestBody AccountRequest r) {
        String type = r.accountType().trim().toUpperCase();
        if (!Set.of("ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE").contains(type)) throw Rows.bad("Unknown account type");
        String code = blank(r.code());
        if (code == null) {
            String base = switch (type) { case "ASSET" -> "1"; case "LIABILITY" -> "2"; case "EQUITY" -> "3"; case "INCOME" -> "4"; default -> "5"; };
            Integer max = jdbc.sql("select max(cast(code as int)) from accounts where society_id = :sid and code ~ ('^' || :b || '[0-9]{3}$')")
                .param("sid", sid()).param("b", base).query(Integer.class).optional().orElse(null);
            int next = max == null ? Integer.parseInt(base + "900") : max + 10 - (max % 10);
            if (String.valueOf(next).charAt(0) != base.charAt(0)) next = max + 1;
            code = String.valueOf(next);
        }
        Boolean exists = jdbc.sql("select exists(select 1 from accounts where society_id = :sid and code = :c)").param("sid", sid()).param("c", code)
            .query(Boolean.class).single();
        if (exists) throw Rows.bad("Account code " + code + " is already used");
        long id = jdbc.sql("""
                insert into accounts (society_id, code, name, account_type, tally_group) values (:sid, :c, :n, :t, :g) returning id""")
            .param("sid", sid()).param("c", code).param("n", r.name().trim()).param("t", type).param("g", blank(r.tallyGroup()))
            .query(Long.class).single();
        audit.log("ACCOUNT_CREATED", "account", id, Map.of("code", code, "name", r.name()));
        return Map.of("id", id, "code", code);
    }

    @PutMapping("/accounts/{id}")
    @PreAuthorize(FINANCE)
    public Map<String, Object> updateAccount(@PathVariable long id, @Valid @RequestBody AccountUpdate r) {
        int n = jdbc.sql("""
                update accounts set name = case when is_system then name else :n end, tally_group = :g, is_active = coalesce(:act, is_active)
                where society_id = :sid and id = :id and property_id is null""")
            .param("sid", sid()).param("id", id).param("n", r.name().trim()).param("g", blank(r.tallyGroup())).param("act", r.active()).update();
        if (n == 0) throw Rows.bad("Account not found");
        audit.log("ACCOUNT_UPDATED", "account", id, Map.of());
        return Map.of("status", "ok");
    }

    // ------------------------------------------------------------------ cash / bank book

    /** Ledger of one account (default: Cash in Hand) with opening balance and running balance. */
    @GetMapping("/book")
    public Map<String, Object> book(@RequestParam(required = false) Long accountId, @RequestParam(required = false) LocalDate from,
                                    @RequestParam(required = false) LocalDate to) {
        long acc = accountId != null ? accountId : jdbc.sql("select id from accounts where society_id = :sid and code = '1000'")
            .param("sid", sid()).query(Long.class).single();
        LocalDate f = from != null ? from : jdbc.sql("select start_date from financial_years where society_id = :sid and :d between start_date and end_date")
            .param("sid", sid()).param("d", LocalDate.now()).query(LocalDate.class).optional().orElse(LocalDate.now().withDayOfYear(1));
        LocalDate t = to != null ? to : LocalDate.now();
        Map<String, Object> account = Rows.one(jdbc.sql("select id, code, name, account_type from accounts where society_id = :sid and id = :id")
            .param("sid", sid()).param("id", acc).query().listOfRows(), "Account");
        BigDecimal opening = jdbc.sql("""
                select coalesce(sum(jl.debit - jl.credit), 0) from journal_lines jl join journal_entries je on je.society_id = jl.society_id and je.id = jl.entry_id
                where jl.society_id = :sid and jl.account_id = :a and je.entry_date < :f""")
            .param("sid", sid()).param("a", acc).param("f", f).query(BigDecimal.class).single();
        List<Map<String, Object>> rows = jdbc.sql("""
                select je.id as entry_id, je.entry_no, je.entry_date, je.voucher_type, je.source_type, je.narration, je.reference, je.party,
                       jl.debit, jl.credit,
                       (select string_agg(distinct a2.name, ', ') from journal_lines o join accounts a2 on a2.society_id = o.society_id and a2.id = o.account_id
                         where o.society_id = jl.society_id and o.entry_id = jl.entry_id and o.account_id <> jl.account_id) as against
                from journal_lines jl join journal_entries je on je.society_id = jl.society_id and je.id = jl.entry_id
                where jl.society_id = :sid and jl.account_id = :a and je.entry_date between :f and :t
                order by je.entry_date, je.id, jl.id""").param("sid", sid()).param("a", acc).param("f", f).param("t", t).query().listOfRows();
        BigDecimal bal = opening, in = BigDecimal.ZERO, out = BigDecimal.ZERO;
        for (Map<String, Object> r : rows) {
            BigDecimal d = (BigDecimal) r.get("debit"), c = (BigDecimal) r.get("credit");
            bal = bal.add(d).subtract(c); in = in.add(d); out = out.add(c);
            r.put("balance", bal);
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("account", account); res.put("from", f); res.put("to", t); res.put("opening", opening);
        res.put("totalIn", in); res.put("totalOut", out); res.put("closing", bal); res.put("rows", rows);
        return res;
    }

    // ------------------------------------------------------------------ opening balances

    @GetMapping("/opening-balances")
    public List<Map<String, Object>> openingBalances() {
        return jdbc.sql("""
                select p.id as property_id, p.unit_no, p.wing, ut.name as unit_type, p.status,
                       (select string_agg(m.full_name, ' & ' order by m.full_name) from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null) as owner_names,
                       coalesce((select sum(b.total) from bills b where b.society_id = p.society_id and b.property_id = p.id and b.bill_type = 'OPENING' and b.status <> 'CANCELLED'), 0)
                     - coalesce((select sum(pa.amount) from payments pa where pa.society_id = p.society_id and pa.property_id = p.id and pa.mode = 'ADJUSTMENT'
                                   and pa.receipt_no like 'OB/%' and pa.status <> 'CANCELLED'), 0) as opening_amount,
                       (select max(b.bill_date) from bills b where b.society_id = p.society_id and b.property_id = p.id and b.bill_type = 'OPENING' and b.status <> 'CANCELLED') as opening_date,
                       coalesce((select sum(jl.debit - jl.credit) from journal_lines jl join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                                  where a.society_id = p.society_id and a.property_id = p.id), 0) as current_balance
                from properties p left join unit_types ut on ut.society_id = p.society_id and ut.code = p.property_type
                where p.society_id = :sid
                order by p.wing nulls first, length(p.unit_no), p.unit_no""").param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/opening-balances")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> setOpening(@Valid @RequestBody OpeningRequest r) {
        int n = 0;
        BigDecimal total = BigDecimal.ZERO;
        for (OpeningRow row : r.rows()) {
            BigDecimal amt = row.amount() == null ? BigDecimal.ZERO : row.amount();
            jdbc.sql("select set_opening_balance(:sid, :p, :d, :a, :u, :note)").param("sid", sid()).param("p", row.propertyId()).param("d", r.date())
                .param("a", amt).param("u", CurrentUser.id()).param("note", blank(r.note())).query().listOfRows();
            n++; total = total.add(amt);
        }
        audit.log("OPENING_BALANCES_SET", "society", sid(), Map.of("units", n, "total", total, "date", r.date().toString()));
        return Map.of("units", n, "total", total);
    }

    // ------------------------------------------------------------------ numbering

    @GetMapping("/numbering")
    public Map<String, Object> numbering() {
        long sid = sid();
        Map<String, Object> fy = Rows.one(jdbc.sql("select id, label from financial_years where society_id = :sid and :d between start_date and end_date")
            .param("sid", sid).param("d", LocalDate.now()).query().listOfRows(), "Current financial year");
        Map<String, Object> s = jdbc.sql("select bill_prefix, receipt_prefix from society_settings where society_id = :sid").param("sid", sid).query().singleRow();
        long fyId = ((Number) fy.get("id")).longValue();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("financialYear", fy.get("label"));
        out.put("billPrefix", s.get("bill_prefix"));
        out.put("receiptPrefix", s.get("receipt_prefix"));
        out.put("billNext", nextOf("BILL", fyId));
        out.put("receiptNext", nextOf("RECEIPT", fyId));
        out.put("billUsed", maxUsed("bills", "bill_no", fyId));
        out.put("receiptUsed", maxUsed("payments", "receipt_no", fyId));
        out.put("billSample", s.get("bill_prefix") + "/" + fy.get("label") + "/" + String.format("%04d", nextOf("BILL", fyId)));
        out.put("receiptSample", s.get("receipt_prefix") + "/" + fy.get("label") + "/" + String.format("%04d", nextOf("RECEIPT", fyId)));
        return out;
    }

    @PutMapping("/numbering")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> setNumbering(@RequestBody NumberingRequest r) {
        long sid = sid();
        long fyId = jdbc.sql("select id from financial_years where society_id = :sid and :d between start_date and end_date")
            .param("sid", sid).param("d", LocalDate.now()).query(Long.class).single();
        String bp = clean(r.billPrefix()), rp = clean(r.receiptPrefix());
        if (bp != null && rp != null && bp.equalsIgnoreCase(rp)) throw Rows.bad("Bill and receipt prefixes must differ");
        if (bp != null || rp != null)
            jdbc.sql("update society_settings set bill_prefix = coalesce(:bp, bill_prefix), receipt_prefix = coalesce(:rp, receipt_prefix) where society_id = :sid")
                .param("sid", sid).param("bp", bp).param("rp", rp).update();
        setNext("BILL", fyId, r.billNext(), maxUsed("bills", "bill_no", fyId));
        setNext("RECEIPT", fyId, r.receiptNext(), maxUsed("payments", "receipt_no", fyId));
        audit.log("NUMBERING_UPDATED", "society", sid, Map.of());
        return numbering();
    }

    private long nextOf(String key, long fy) {
        return jdbc.sql("select next_value from number_sequences where society_id = :sid and seq_key = :k and financial_year_id = :fy")
            .param("sid", sid()).param("k", key).param("fy", fy).query(Long.class).optional().orElse(1L);
    }

    /** Highest running number already used this year (last "/NNNN" part of bill or receipt numbers), ignoring OB/CN/NM series. */
    private long maxUsed(String table, String col, long fy) {
        String label = jdbc.sql("select label from financial_years where society_id = :sid and id = :fy").param("sid", sid()).param("fy", fy).query(String.class).single();
        String pfx = jdbc.sql("select " + ("bills".equals(table) ? "bill_prefix" : "receipt_prefix") + " from society_settings where society_id = :sid")
            .param("sid", sid()).query(String.class).single();
        return jdbc.sql("select coalesce(max(cast(substring(" + col + " from '([0-9]+)$') as bigint)), 0) from " + table
                + " where society_id = :sid and " + col + " like :like")
            .param("sid", sid()).param("like", pfx + "/" + label + "/%").query(Long.class).single();
    }

    private void setNext(String key, long fy, Long next, long used) {
        if (next == null) return;
        if (next < 1) throw Rows.bad("Starting number must be 1 or more");
        if (next <= used) throw Rows.bad(("BILL".equals(key) ? "Bill" : "Receipt") + " number " + used + " is already used this year — start from " + (used + 1) + " or higher");
        jdbc.sql("""
                insert into number_sequences (society_id, seq_key, financial_year_id, next_value) values (:sid, :k, :fy, :n)
                on conflict (society_id, seq_key, financial_year_id) do update set next_value = excluded.next_value""")
            .param("sid", sid()).param("k", key).param("fy", fy).param("n", next).update();
    }

    private static String clean(String s) {
        String b = blank(s);
        if (b == null) return null;
        if (!b.matches("[A-Za-z0-9-]{1,12}")) throw Rows.bad("Prefix may use letters, digits and '-' (up to 12)");
        return b.toUpperCase();
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }
}
