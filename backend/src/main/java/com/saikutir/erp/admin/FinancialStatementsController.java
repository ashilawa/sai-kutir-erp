package com.saikutir.erp.admin;

import com.saikutir.erp.security.TenantContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/**
 * Balance sheet and income & expenditure account built from the ledger, grouped by Tally group, with the previous
 * year alongside and schedules (ledger-wise detail, fixed assets movement, member-wise dues).
 */
@RestController
@RequestMapping("/api/admin/reports")
public class FinancialStatementsController {

    /** Balance-sheet sections in print order: key, side, title, Tally primary groups. */
    record Section(String key, String side, String title, List<String> groups) {}
    static final List<Section> SECTIONS = List.of(
        new Section("CAPITAL", "L", "Share capital", List.of("Capital Account")),
        new Section("RESERVES", "L", "Reserves & funds", List.of("Reserves & Surplus")),
        new Section("LOANS", "L", "Loans", List.of("Loans (Liability)", "Secured Loans", "Unsecured Loans", "Bank OD A/c")),
        new Section("CURLIAB", "L", "Current liabilities & provisions", List.of("Current Liabilities", "Sundry Creditors", "Duties & Taxes", "Provisions", "Suspense A/c")),
        new Section("IE", "L", "Income & expenditure account", List.of("Profit & Loss A/c")),
        new Section("FIXED", "A", "Fixed assets", List.of("Fixed Assets")),
        new Section("INVEST", "A", "Investments", List.of("Investments")),
        new Section("CASH", "A", "Cash & bank balances", List.of("Cash-in-Hand", "Bank Accounts")),
        new Section("ADVANCES", "A", "Loans, advances, deposits & prepaid expenses", List.of("Loans & Advances (Asset)", "Deposits (Asset)")),
        new Section("CURASSET", "A", "Current assets", List.of("Current Assets", "Stock-in-Hand", "Misc. Expenses (ASSET)", "Sundry Debtors", "Branch / Divisions")),
        new Section("MEMBERS", "A", "Receivable from members", List.of()));

    private final JdbcClient jdbc;

    public FinancialStatementsController(JdbcClient jdbc) { this.jdbc = jdbc; }

    private static long sid() { return TenantContext.require(); }

    private Map<String, Object> fy(LocalDate d) {
        List<Map<String, Object>> r = jdbc.sql("select id, label, start_date, end_date from financial_years where society_id = :sid and :d between start_date and end_date")
            .param("sid", sid()).param("d", d).query().listOfRows();
        if (!r.isEmpty()) return r.get(0);
        LocalDate s = LocalDate.of(d.getMonthValue() >= 4 ? d.getYear() : d.getYear() - 1, 4, 1);
        Map<String, Object> m = new HashMap<>();
        m.put("label", s.getYear() + "-" + String.format("%02d", (s.getYear() + 1) % 100));
        m.put("start_date", java.sql.Date.valueOf(s)); m.put("end_date", java.sql.Date.valueOf(s.plusYears(1).minusDays(1)));
        return m;
    }

    private static LocalDate date(Object o) { return o instanceof java.sql.Date d ? d.toLocalDate() : (LocalDate) o; }
    private static BigDecimal bd(Object o) { return o == null ? BigDecimal.ZERO : (BigDecimal) o; }

    /** Ledger balances (debit − credit) up to two dates, plus debits / credits within the current year. */
    private List<Map<String, Object>> balances(LocalDate cur, LocalDate prev, LocalDate fyStart) {
        return jdbc.sql("""
                select a.id, a.code, a.name, a.account_type, a.tally_group, coalesce(a.tally_primary, a.tally_group) as tally_primary, a.property_id,
                       coalesce(p.wing || '-', '') || p.unit_no as unit,
                       (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name) from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = a.society_id and pm.property_id = a.property_id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null) as owner,
                       coalesce(sum(jl.debit - jl.credit) filter (where je.entry_date <= :cur), 0) as cur,
                       coalesce(sum(jl.debit - jl.credit) filter (where je.entry_date <= :prev), 0) as prev,
                       coalesce(sum(jl.debit) filter (where je.entry_date between :fs and :cur), 0) as dr,
                       coalesce(sum(jl.credit) filter (where je.entry_date between :fs and :cur), 0) as cr
                from accounts a
                left join properties p on p.society_id = a.society_id and p.id = a.property_id
                left join journal_lines jl on jl.society_id = a.society_id and jl.account_id = a.id
                left join journal_entries je on je.society_id = jl.society_id and je.id = jl.entry_id
                where a.society_id = :sid
                group by a.id, p.wing, p.unit_no order by a.code""")
            .param("sid", sid()).param("cur", cur).param("prev", prev).param("fs", fyStart).query().listOfRows();
    }

    /** Net income − expense (credit positive) between two dates (inclusive); from = null means from the beginning. */
    private BigDecimal surplus(LocalDate from, LocalDate to) {
        return jdbc.sql("""
                select coalesce(sum(jl.credit - jl.debit), 0) from journal_lines jl
                join journal_entries je on je.society_id = jl.society_id and je.id = jl.entry_id
                join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                where jl.society_id = :sid and a.account_type in ('INCOME','EXPENSE') and je.entry_date <= :to
                  and (cast(:from as date) is null or je.entry_date >= :from)""")
            .param("sid", sid()).param("from", from).param("to", to).query(BigDecimal.class).single();
    }

    private static Section sectionOf(Map<String, Object> a) {
        String pg = (String) a.get("tally_primary");
        if (pg != null) for (Section s : SECTIONS) if (s.groups().contains(pg)) return s;
        return switch (String.valueOf(a.get("account_type"))) {
            case "ASSET" -> SECTIONS.get(9);      // current assets
            case "LIABILITY" -> SECTIONS.get(3);  // current liabilities
            case "EQUITY" -> SECTIONS.get(1);     // reserves
            default -> null;
        };
    }

    @GetMapping("/balance-sheet")
    public Map<String, Object> balanceSheet(@RequestParam(required = false) LocalDate asOn) {
        LocalDate cur = asOn != null ? asOn : LocalDate.now();
        Map<String, Object> fy = fy(cur);
        LocalDate fyStart = date(fy.get("start_date")), prev = fyStart.minusDays(1);
        Map<String, Object> pfy = fy(prev);
        LocalDate pfyStart = date(pfy.get("start_date"));

        Map<String, Map<String, Object>> secs = new LinkedHashMap<>();
        for (Section s : SECTIONS) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", s.key()); m.put("side", s.side()); m.put("title", s.title()); m.put("lines", new ArrayList<Map<String, Object>>());
            secs.put(s.key(), m);
        }
        List<Map<String, Object>> members = new ArrayList<>(), fixed = new ArrayList<>();
        BigDecimal memDrCur = BigDecimal.ZERO, memDrPrev = BigDecimal.ZERO, memCrCur = BigDecimal.ZERO, memCrPrev = BigDecimal.ZERO;
        BigDecimal obDiffCur = BigDecimal.ZERO, obDiffPrev = BigDecimal.ZERO;
        for (Map<String, Object> a : balances(cur, prev, fyStart)) {
            String type = String.valueOf(a.get("account_type"));
            if (type.equals("INCOME") || type.equals("EXPENSE")) continue;
            BigDecimal c = bd(a.get("cur")), p = bd(a.get("prev"));
            if (a.get("property_id") != null) {   // member sub-ledgers: dues are assets, advances are liabilities
                if (c.signum() == 0 && p.signum() == 0) continue;
                Map<String, Object> mrow = new LinkedHashMap<>();
                mrow.put("unit", a.get("unit")); mrow.put("owner", a.get("owner")); mrow.put("cur", c); mrow.put("prev", p);
                members.add(mrow);
                if (c.signum() > 0) memDrCur = memDrCur.add(c); else memCrCur = memCrCur.add(c.negate());
                if (p.signum() > 0) memDrPrev = memDrPrev.add(p); else memCrPrev = memCrPrev.add(p.negate());
                continue;
            }
            if ("3900".equals(a.get("code"))) { obDiffCur = c.negate(); obDiffPrev = p.negate(); continue; }
            if (c.signum() == 0 && p.signum() == 0 && bd(a.get("dr")).signum() == 0) continue;
            Section s = sectionOf(a);
            if (s == null) continue;
            boolean liab = s.side().equals("L");
            Map<String, Object> line = new LinkedHashMap<>();
            line.put("code", a.get("code")); line.put("name", a.get("name")); line.put("group", a.get("tally_group"));
            line.put("cur", liab ? c.negate() : c); line.put("prev", liab ? p.negate() : p);
            if (s.key().equals("FIXED")) {
                Map<String, Object> f = new LinkedHashMap<>(line);
                f.put("opening", p); f.put("additions", a.get("dr")); f.put("deductions", a.get("cr")); f.put("closing", c);
                fixed.add(f);
            }
            if (s.key().equals("IE")) { secs.get("IE").put("ledger_cur", line.get("cur")); secs.get("IE").put("ledger_prev", line.get("prev")); continue; }
            @SuppressWarnings("unchecked") List<Map<String, Object>> lines = (List<Map<String, Object>>) secs.get(s.key()).get("lines");
            lines.add(line);
        }
        // members
        @SuppressWarnings("unchecked") List<Map<String, Object>> memLines = (List<Map<String, Object>>) secs.get("MEMBERS").get("lines");
        if (memDrCur.signum() != 0 || memDrPrev.signum() != 0) memLines.add(Map.of("name", "Receivable from members", "cur", memDrCur, "prev", memDrPrev, "schedule", "MEMBERS"));
        @SuppressWarnings("unchecked") List<Map<String, Object>> clLines = (List<Map<String, Object>>) secs.get("CURLIAB").get("lines");
        if (memCrCur.signum() != 0 || memCrPrev.signum() != 0) clLines.add(Map.of("name", "Advance from members", "cur", memCrCur, "prev", memCrPrev, "schedule", "MEMBERS"));
        // income & expenditure account: balance brought forward + surplus of the year
        BigDecimal ledCur = bd(secs.get("IE").get("ledger_cur")), ledPrev = bd(secs.get("IE").get("ledger_prev"));
        BigDecimal bfCur = ledCur.add(surplus(null, prev)), yrCur = surplus(fyStart, cur);
        BigDecimal bfPrev = ledPrev.add(surplus(null, pfyStart.minusDays(1))), yrPrev = surplus(pfyStart, prev);
        @SuppressWarnings("unchecked") List<Map<String, Object>> ieLines = (List<Map<String, Object>>) secs.get("IE").get("lines");
        ieLines.add(Map.of("name", "Balance as per last balance sheet", "cur", bfCur, "prev", bfPrev));
        ieLines.add(Map.of("name", yrCur.signum() >= 0 ? "Add: surplus for the year " + fy.get("label") : "Less: deficit for the year " + fy.get("label"), "cur", yrCur, "prev", yrPrev));
        if (obDiffCur.signum() != 0 || obDiffPrev.signum() != 0) {
            @SuppressWarnings("unchecked") List<Map<String, Object>> res = (List<Map<String, Object>>) secs.get("RESERVES").get("lines");
            res.add(Map.of("code", "3900", "name", "Opening balance difference (to be cleared)", "cur", obDiffCur, "prev", obDiffPrev, "warning", true));
        }

        BigDecimal lCur = BigDecimal.ZERO, lPrev = BigDecimal.ZERO, aCur = BigDecimal.ZERO, aPrev = BigDecimal.ZERO;
        List<Map<String, Object>> out = new ArrayList<>();
        int schedule = 0;
        for (Map<String, Object> s : secs.values()) {
            @SuppressWarnings("unchecked") List<Map<String, Object>> lines = (List<Map<String, Object>>) s.get("lines");
            if (lines.isEmpty()) continue;
            s.remove("ledger_cur"); s.remove("ledger_prev");
            BigDecimal c = lines.stream().map(l -> bd(l.get("cur"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal p = lines.stream().map(l -> bd(l.get("prev"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            s.put("cur", c); s.put("prev", p);
            s.put("schedule", ++schedule);
            if ("L".equals(s.get("side"))) { lCur = lCur.add(c); lPrev = lPrev.add(p); } else { aCur = aCur.add(c); aPrev = aPrev.add(p); }
            out.add(s);
        }
        members.sort(Comparator.comparing(m -> String.valueOf(m.get("unit"))));
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("society", society());
        res.put("asOn", cur); res.put("prevAsOn", prev); res.put("fy", fy.get("label")); res.put("prevFy", pfy.get("label"));
        res.put("sections", out);
        res.put("totals", Map.of("liabCur", lCur, "liabPrev", lPrev, "assetCur", aCur, "assetPrev", aPrev));
        res.put("difference", aCur.subtract(lCur));
        res.put("members", members);
        res.put("fixedAssets", fixed);
        return res;
    }

    @GetMapping("/income-expenditure")
    public Map<String, Object> incomeExpenditure(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        LocalDate t = to != null ? to : LocalDate.now();
        Map<String, Object> fy = fy(t);
        LocalDate f = from != null ? from : date(fy.get("start_date"));
        LocalDate pTo = f.minusDays(1);
        Map<String, Object> pfy = fy(pTo);
        LocalDate pFrom = date(pfy.get("start_date"));
        List<Map<String, Object>> rows = jdbc.sql("""
                select a.code, a.name, a.account_type, coalesce(a.tally_group, case a.account_type when 'INCOME' then 'Income' else 'Expenses' end) as grp,
                       coalesce(sum(jl.credit - jl.debit) filter (where je.entry_date between :f and :t), 0) as cur,
                       coalesce(sum(jl.credit - jl.debit) filter (where je.entry_date between :pf and :pt), 0) as prev
                from accounts a
                left join journal_lines jl on jl.society_id = a.society_id and jl.account_id = a.id
                left join journal_entries je on je.society_id = jl.society_id and je.id = jl.entry_id
                where a.society_id = :sid and a.account_type in ('INCOME','EXPENSE')
                group by a.id order by a.code""")
            .param("sid", sid()).param("f", f).param("t", t).param("pf", pFrom).param("pt", pTo).query().listOfRows();
        Map<String, Object> res = new LinkedHashMap<>();
        BigDecimal inC = BigDecimal.ZERO, inP = BigDecimal.ZERO, exC = BigDecimal.ZERO, exP = BigDecimal.ZERO;
        Map<String, List<Map<String, Object>>> income = new LinkedHashMap<>(), expense = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            boolean inc = "INCOME".equals(r.get("account_type"));
            BigDecimal c = bd(r.get("cur")), p = bd(r.get("prev"));
            if (!inc) { c = c.negate(); p = p.negate(); }
            if (c.signum() == 0 && p.signum() == 0) continue;
            Map<String, Object> line = new LinkedHashMap<>();
            line.put("code", r.get("code")); line.put("name", r.get("name")); line.put("cur", c); line.put("prev", p);
            (inc ? income : expense).computeIfAbsent(String.valueOf(r.get("grp")), k -> new ArrayList<>()).add(line);
            if (inc) { inC = inC.add(c); inP = inP.add(p); } else { exC = exC.add(c); exP = exP.add(p); }
        }
        res.put("society", society());
        res.put("from", f); res.put("to", t); res.put("prevFrom", pFrom); res.put("prevTo", pTo); res.put("fy", fy.get("label")); res.put("prevFy", pfy.get("label"));
        res.put("income", groups(income)); res.put("expense", groups(expense));
        res.put("totals", Map.of("incomeCur", inC, "incomePrev", inP, "expenseCur", exC, "expensePrev", exP));
        res.put("surplusCur", inC.subtract(exC)); res.put("surplusPrev", inP.subtract(exP));
        return res;
    }

    private static List<Map<String, Object>> groups(Map<String, List<Map<String, Object>>> g) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : g.entrySet()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("title", e.getKey()); m.put("lines", e.getValue());
            m.put("cur", e.getValue().stream().map(l -> bd(l.get("cur"))).reduce(BigDecimal.ZERO, BigDecimal::add));
            m.put("prev", e.getValue().stream().map(l -> bd(l.get("prev"))).reduce(BigDecimal.ZERO, BigDecimal::add));
            out.add(m);
        }
        return out;
    }

    private Map<String, Object> society() {
        return jdbc.sql("select name, registration_no, address, city, pincode from societies where id = :sid").param("sid", sid()).query().singleRow();
    }
}
