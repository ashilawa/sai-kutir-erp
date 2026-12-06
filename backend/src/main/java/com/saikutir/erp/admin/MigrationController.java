package com.saikutir.erp.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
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
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Moving to GrihaSetu from another system:
 *  - head-wise opening balances per unit (arrears by charge head, interest on arrears, GST on arrears, advance) — form or CSV;
 *  - Tally import: ledgers (with groups and opening balances) and vouchers from Tally's XML export, or a ledger list as CSV.
 */
@RestController
@RequestMapping("/api/admin/accounting/migration")
@PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
public class MigrationController {

    record OpeningItem(Long headId, BigDecimal amount, String description) {}
    record UnitOpening(@NotNull LocalDate date, LocalDate dueDate, List<OpeningItem> items, BigDecimal advance, Boolean post, String note) {}
    record OpeningImport(@NotBlank String csv, @NotNull LocalDate date, LocalDate dueDate, Boolean post, Boolean commit) {}
    record TallyRequest(@NotBlank String content, Map<String, String> mapping, LocalDate openingDate, Boolean importOpening,
                        Boolean importVouchers, Boolean commit) {}

    private static final String GST_C = "CGST", GST_S = "SGST";
    private final JdbcClient jdbc;
    private final AuditService audit;
    private final ObjectMapper json;

    public MigrationController(JdbcClient jdbc, AuditService audit, ObjectMapper json) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.json = json;
    }

    private static long sid() { return TenantContext.require(); }

    // ================================================================ head-wise opening balances

    /** Charge heads that can carry arrears (one per code), in bill order. */
    @GetMapping("/heads")
    public List<Map<String, Object>> heads() {
        return jdbc.sql("""
                select distinct on (code) id, code, name, calc_type, sort_order from charge_heads
                where society_id = :sid and is_active order by code, sort_order, id""").param("sid", sid()).query().listOfRows()
            .stream().sorted(Comparator.comparing((Map<String, Object> m) -> "INTEREST".equals(m.get("calc_type")) ? 1 : 0)
                .thenComparing(m -> ((Number) m.get("sort_order")).intValue())).toList();
    }

    /** Current opening balance of a unit, head-wise. */
    @GetMapping("/opening/{pid}")
    public Map<String, Object> unitOpening(@PathVariable long pid) {
        Map<String, Object> res = new LinkedHashMap<>();
        List<Map<String, Object>> bill = jdbc.sql("""
                select id, bill_no, bill_date, due_date, total, paid_amount, journal_entry_id from bills
                where society_id = :sid and property_id = :p and bill_type = 'OPENING' and status <> 'CANCELLED' order by id desc limit 1""")
            .param("sid", sid()).param("p", pid).query().listOfRows();
        res.put("bill", bill.isEmpty() ? null : bill.get(0));
        res.put("items", bill.isEmpty() ? List.of() : jdbc.sql("""
                select charge_head_id as head_id, description, amount from bill_items where society_id = :sid and bill_id = :b order by id""")
            .param("sid", sid()).param("b", bill.get(0).get("id")).query().listOfRows());
        res.put("advance", jdbc.sql("""
                select coalesce(sum(amount), 0) from payments where society_id = :sid and property_id = :p and mode = 'ADJUSTMENT'
                  and receipt_no like 'OB/%' and status <> 'CANCELLED'""").param("sid", sid()).param("p", pid).query(BigDecimal.class).single());
        res.put("ledger_balance", jdbc.sql("""
                select coalesce(sum(jl.debit - jl.credit), 0) from journal_lines jl join accounts a on a.society_id = jl.society_id and a.id = jl.account_id
                where a.society_id = :sid and a.property_id = :p""").param("sid", sid()).param("p", pid).query(BigDecimal.class).single());
        return res;
    }

    @PutMapping("/opening/{pid}")
    @Transactional
    public Map<String, Object> saveUnitOpening(@PathVariable long pid, @Valid @RequestBody UnitOpening r) {
        List<Map<String, Object>> items = new ArrayList<>();
        for (OpeningItem it : Optional.ofNullable(r.items()).orElse(List.of())) {
            if (it.amount() == null || it.amount().signum() == 0) continue;
            if (it.amount().signum() < 0) throw Rows.bad("Amounts must be positive; enter money paid in advance as Advance");
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("head_id", it.headId()); m.put("amount", it.amount()); m.put("description", it.description());
            items.add(m);
        }
        BigDecimal adv = r.advance() == null ? BigDecimal.ZERO : r.advance();
        if (adv.signum() < 0) throw Rows.bad("Advance must be positive");
        save(pid, r.date(), r.dueDate(), items, adv, r.post() == null || r.post(), r.note());
        audit.log("OPENING_BALANCE_HEADWISE", "property", pid, Map.of("items", items.size(), "advance", adv));
        return Map.of("status", "saved");
    }

    private void save(long pid, LocalDate date, LocalDate due, List<Map<String, Object>> items, BigDecimal adv, boolean post, String note) {
        try {
            jdbc.sql("select set_opening_balance_items(:sid, :p, :d, :due, cast(:items as jsonb), :adv, :post, :u, :note)")
                .param("sid", sid()).param("p", pid).param("d", date).param("due", due).param("items", json.writeValueAsString(items))
                .param("adv", adv).param("post", post).param("u", CurrentUser.id()).param("note", note == null || note.isBlank() ? null : note.trim())
                .query().listOfRows();
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** CSV template: one row per unit, one column per head, pre-filled with the opening balances already saved. */
    @GetMapping(value = "/opening/template", produces = "text/csv")
    public String template() {
        List<Map<String, Object>> heads = heads();
        List<Map<String, Object>> units = jdbc.sql("""
                select p.id, coalesce(p.wing || '-', '') || p.unit_no as unit,
                       (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name) from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null) as owner
                from properties p where p.society_id = :sid order by p.wing nulls first, length(p.unit_no), p.unit_no""").param("sid", sid()).query().listOfRows();
        StringBuilder sb = new StringBuilder("Unit,Owner");
        for (Map<String, Object> h : heads) sb.append(',').append(csv(h.get("name") + " [" + h.get("code") + "]"));
        sb.append(",CGST on arrears,SGST on arrears,Other arrears,Advance paid,Total\n");
        for (Map<String, Object> u : units) {
            Map<String, Object> cur = unitOpening(((Number) u.get("id")).longValue());
            Map<Object, BigDecimal> byHead = new HashMap<>();
            BigDecimal cg = BigDecimal.ZERO, sg = BigDecimal.ZERO, other = BigDecimal.ZERO, total = BigDecimal.ZERO;
            for (Object o : (List<?>) cur.get("items")) {
                Map<?, ?> it = (Map<?, ?>) o;
                BigDecimal a = (BigDecimal) it.get("amount");
                total = total.add(a);
                String d = String.valueOf(it.get("description")).toUpperCase();
                if (it.get("head_id") != null) byHead.merge(((Number) it.get("head_id")).longValue(), a, BigDecimal::add);
                else if (d.startsWith(GST_C)) cg = cg.add(a);
                else if (d.startsWith(GST_S)) sg = sg.add(a);
                else other = other.add(a);
            }
            BigDecimal adv = (BigDecimal) cur.get("advance");
            sb.append(csv(String.valueOf(u.get("unit")))).append(',').append(csv(u.get("owner") == null ? "" : String.valueOf(u.get("owner"))));
            for (Map<String, Object> h : heads) sb.append(',').append(num(byHead.get(((Number) h.get("id")).longValue())));
            sb.append(',').append(num(cg)).append(',').append(num(sg)).append(',').append(num(other)).append(',').append(num(adv))
              .append(',').append(num(total.subtract(adv))).append('\n');
        }
        return sb.toString();
    }

    /** Preview or import the head-wise opening balance CSV (the template format; Owner and Total columns are optional). */
    @PostMapping("/opening/import")
    @Transactional
    public Map<String, Object> importOpening(@Valid @RequestBody OpeningImport r) {
        boolean commit = Boolean.TRUE.equals(r.commit());
        List<List<String>> table = OnboardingController.parseCsv(r.csv().strip());
        if (table.size() < 2) throw Rows.bad("The file needs a header row and at least one unit");
        List<Map<String, Object>> heads = heads();
        List<String> header = table.get(0);
        int cUnit = -1, cTotal = -1, cAdv = -1, cCg = -1, cSg = -1, cGst = -1, cOther = -1;
        Map<Integer, Map<String, Object>> headCols = new LinkedHashMap<>();
        List<String> unknown = new ArrayList<>();
        Pattern code = Pattern.compile("\\[([A-Za-z0-9_]+)]");
        for (int i = 0; i < header.size(); i++) {
            String raw = header.get(i).trim(), k = norm(raw);
            if (k.isEmpty() || k.equals("owner") || k.equals("name") || k.equals("member")) continue;
            if (k.equals("unit") || k.equals("unitno") || k.equals("flat") || k.equals("flatno")) { cUnit = i; continue; }
            if (k.startsWith("total") || k.equals("netbalance") || k.equals("balance")) { cTotal = i; continue; }
            if (k.startsWith("advance") || k.equals("credit")) { cAdv = i; continue; }
            if (k.startsWith("cgst")) { cCg = i; continue; }
            if (k.startsWith("sgst")) { cSg = i; continue; }
            if (k.startsWith("gst") || k.startsWith("igst")) { cGst = i; continue; }
            if (k.startsWith("other") || k.equals("arrears") || k.equals("amount")) { cOther = i; continue; }
            Matcher m = code.matcher(raw);
            String c = m.find() ? m.group(1) : null;
            Map<String, Object> head = heads.stream().filter(h -> (c != null && c.equalsIgnoreCase(String.valueOf(h.get("code"))))
                    || k.equals(norm(String.valueOf(h.get("code")))) || k.equals(norm(String.valueOf(h.get("name"))))).findFirst()
                .orElseGet(() -> k.contains("interest") || k.contains("latepayment") || k.contains("latefee")
                    ? heads.stream().filter(h -> "INTEREST".equals(h.get("calc_type"))).findFirst().orElse(null) : null);
            if (head == null) unknown.add(raw); else headCols.put(i, head);
        }
        if (cUnit < 0) throw Rows.bad("The header must have a Unit column");
        if (!unknown.isEmpty()) throw Rows.bad("Columns not matched to a charge head: " + String.join(", ", unknown)
            + ". Use the head name or its code in [brackets], as in the template.");

        List<Map<String, Object>> rows = new ArrayList<>();
        int ok = 0, bad = 0, skipped = 0;
        BigDecimal grand = BigDecimal.ZERO;
        Set<Long> seen = new HashSet<>();
        for (int i = 1; i < table.size(); i++) {
            List<String> c = table.get(i);
            if (c.stream().allMatch(String::isBlank)) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("line", i + 1); row.put("unit", cell(c, cUnit));
            try {
                Long pid = findUnit(cell(c, cUnit));
                if (pid == null) throw new IllegalArgumentException("Unit not found");
                if (!seen.add(pid)) throw new IllegalArgumentException("Unit appears twice");
                List<Map<String, Object>> items = new ArrayList<>();
                List<String> parts = new ArrayList<>();
                BigDecimal sum = BigDecimal.ZERO;
                for (Map.Entry<Integer, Map<String, Object>> e : headCols.entrySet()) {
                    BigDecimal a = amount(cell(c, e.getKey()));
                    if (a.signum() == 0) continue;
                    if (a.signum() < 0) throw new IllegalArgumentException(e.getValue().get("name") + " is negative — put advances in the Advance column");
                    items.add(item(((Number) e.getValue().get("id")).longValue(), a, null));
                    parts.add(e.getValue().get("name") + " " + a.toPlainString());
                    sum = sum.add(a);
                }
                BigDecimal cg = amount(cell(c, cCg)), sg = amount(cell(c, cSg)), gst = amount(cell(c, cGst)), other = amount(cell(c, cOther));
                if (gst.signum() > 0) {   // one GST column: split equally into CGST and SGST
                    BigDecimal half = gst.divide(BigDecimal.valueOf(2), 2, RoundingMode.HALF_UP);
                    cg = cg.add(half); sg = sg.add(gst.subtract(half));
                }
                if (cg.signum() > 0) { items.add(item(null, cg, "CGST on arrears b/f")); parts.add("CGST " + cg.toPlainString()); sum = sum.add(cg); }
                if (sg.signum() > 0) { items.add(item(null, sg, "SGST on arrears b/f")); parts.add("SGST " + sg.toPlainString()); sum = sum.add(sg); }
                if (other.signum() > 0) { items.add(item(null, other, "Arrears b/f")); parts.add("Other " + other.toPlainString()); sum = sum.add(other); }
                BigDecimal adv = amount(cell(c, cAdv)).abs();
                BigDecimal net = sum.subtract(adv);
                if (cTotal >= 0 && !cell(c, cTotal).isBlank() && amount(cell(c, cTotal)).compareTo(net) != 0)
                    throw new IllegalArgumentException("Total " + cell(c, cTotal) + " does not match the heads (" + net.toPlainString() + ")");
                row.put("detail", String.join(" · ", parts) + (adv.signum() > 0 ? (parts.isEmpty() ? "" : " · ") + "Advance " + adv.toPlainString() : ""));
                row.put("amount", net);
                if (items.isEmpty() && adv.signum() == 0) { row.put("status", "ZERO"); skipped++; }
                else { row.put("status", "OK"); ok++; }
                grand = grand.add(net);
                if (commit) save(pid, r.date(), r.dueDate(), items, adv, r.post() == null || r.post(), "Opening balance (imported)");
            } catch (IllegalArgumentException e) {
                row.put("status", "ERROR"); row.put("error", e.getMessage()); bad++;
            }
            rows.add(row);
        }
        if (commit && bad > 0) throw Rows.bad("Fix the " + bad + " row(s) with errors before importing");
        if (commit) audit.log("OPENING_BALANCES_IMPORTED", "society", sid(), Map.of("units", ok + skipped, "total", grand));
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("rows", rows); res.put("ok", ok); res.put("zero", skipped); res.put("errors", bad); res.put("total", grand);
        res.put("heads", headCols.values().stream().map(h -> h.get("name")).toList()); res.put("committed", commit);
        return res;
    }

    private static Map<String, Object> item(Long headId, BigDecimal amount, String description) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("head_id", headId); m.put("amount", amount); m.put("description", description);
        return m;
    }

    // ================================================================ Tally import

    static final Map<String, String> PRIMARY = new LinkedHashMap<>();
    static {
        for (String g : List.of("Capital Account", "Reserves & Surplus", "Profit & Loss A/c")) PRIMARY.put(g, "EQUITY");
        for (String g : List.of("Loans (Liability)", "Bank OD A/c", "Secured Loans", "Unsecured Loans", "Current Liabilities", "Duties & Taxes",
                                "Provisions", "Sundry Creditors", "Suspense A/c")) PRIMARY.put(g, "LIABILITY");
        for (String g : List.of("Fixed Assets", "Investments", "Current Assets", "Bank Accounts", "Cash-in-Hand", "Deposits (Asset)",
                                "Loans & Advances (Asset)", "Stock-in-Hand", "Sundry Debtors", "Misc. Expenses (ASSET)", "Branch / Divisions")) PRIMARY.put(g, "ASSET");
        for (String g : List.of("Sales Accounts", "Direct Incomes", "Indirect Incomes")) PRIMARY.put(g, "INCOME");
        for (String g : List.of("Purchase Accounts", "Direct Expenses", "Indirect Expenses")) PRIMARY.put(g, "EXPENSE");
    }

    /** Preview (commit=false) or import a Tally export: XML (masters and/or day book) or a CSV ledger list. */
    @PostMapping("/tally")
    @Transactional
    public Map<String, Object> tally(@Valid @RequestBody TallyRequest r) {
        long sid = sid();
        boolean commit = Boolean.TRUE.equals(r.commit());
        Parsed p = r.content().stripLeading().startsWith("<") ? parseXml(r.content()) : parseCsvLedgers(r.content());
        // ledgers that appear only in vouchers
        for (Voucher v : p.vouchers) for (Line l : v.lines) p.ledgers.computeIfAbsent(l.ledger, n -> new Ledger(n, null, BigDecimal.ZERO));
        if (p.ledgers.isEmpty()) throw Rows.bad("No ledgers or vouchers found in the file");

        List<Map<String, Object>> accounts = jdbc.sql("""
                select a.id, a.code, a.name, a.tally_name, a.account_type, a.property_id, coalesce(a.tally_primary, a.tally_group) as tally_primary, coalesce(p.wing || '-', '') || p.unit_no as unit, p.wing, p.unit_no
                from accounts a left join properties p on p.society_id = a.society_id and p.id = a.property_id
                where a.society_id = :sid and a.is_active""").param("sid", sid).query().listOfRows();
        Map<String, String> mapping = r.mapping() == null ? Map.of() : r.mapping();
        List<Map<String, Object>> ledgerRows = new ArrayList<>();
        Map<String, Long> resolved = new HashMap<>();
        Map<String, Long> unitOf = new HashMap<>();
        int unresolved = 0;
        for (Ledger l : p.ledgers.values()) {
            String primary = primaryOf(l.group, p.groupParent);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", l.name); row.put("group", l.group); row.put("primary", primary); row.put("opening", l.opening);
            row.put("type", primary == null ? null : PRIMARY.get(primary));
            Map<String, Object> match = null;
            String how = null;
            String chosen = mapping.get(l.name);
            if (chosen != null && !chosen.isBlank() && !"NEW".equals(chosen) && !"AUTO".equals(chosen)) {
                match = accounts.stream().filter(a -> String.valueOf(a.get("id")).equals(chosen)).findFirst().orElse(null);
                how = "CHOSEN";
            }
            if (match == null && !"NEW".equals(chosen)) {
                match = accounts.stream().filter(a -> a.get("tally_name") != null && norm(String.valueOf(a.get("tally_name"))).equals(norm(l.name))).findFirst()
                    .orElseGet(() -> accounts.stream().filter(a -> a.get("property_id") == null && norm(String.valueOf(a.get("name"))).equals(norm(l.name))).findFirst().orElse(null));
                if (match != null) how = "NAME";
                if (match == null) {   // close name: one contains the other ("City Bank" ~ "City Bank (S.B. A/c)")
                    String n = norm(l.name);
                    List<Map<String, Object>> near = accounts.stream().filter(a -> a.get("property_id") == null).filter(a -> {
                        String an = norm(String.valueOf(a.get("name")));
                        return an.length() >= 6 && n.length() >= 6 && (n.contains(an) || an.contains(n));
                    }).toList();
                    if (near.size() == 1) { match = near.get(0); how = "SIMILAR"; }
                }
                if (match == null && primary != null && Set.of("Cash-in-Hand").contains(primary)) {   // the society's single cash account
                    List<Map<String, Object>> same = accounts.stream().filter(a -> a.get("property_id") == null && primary.equals(a.get("tally_primary"))).toList();
                    if (same.size() == 1) { match = same.get(0); how = "GROUP"; }
                }
                if (match == null && (primary == null || "Sundry Debtors".equals(primary))) {
                    match = unitMatch(l.name, accounts);
                    if (match != null) how = "UNIT";
                }
            }
            if (match != null) {
                row.put("account_id", match.get("id")); row.put("account", match.get("code") + " · " + (match.get("unit") != null && match.get("property_id") != null ? "Unit " + match.get("unit") : match.get("name")));
                row.put("action", how);
                resolved.put(l.name, ((Number) match.get("id")).longValue());
                if (match.get("property_id") != null) unitOf.put(l.name, ((Number) match.get("property_id")).longValue());
            } else if (primary != null && PRIMARY.containsKey(primary)) {
                row.put("action", "NEW");
            } else {
                row.put("action", "UNKNOWN"); unresolved++;
                row.put("error", l.group == null ? "Group not known — include groups in the export or pick an account" : "Group \"" + l.group + "\" not recognised — pick an account");
            }
            ledgerRows.add(row);
        }
        ledgerRows.sort(Comparator.comparing((Map<String, Object> m) -> String.valueOf(m.get("action")).equals("UNKNOWN") ? 0 : 1)
            .thenComparing(m -> String.valueOf(m.get("primary"))).thenComparing(m -> String.valueOf(m.get("name"))));

        BigDecimal dr = BigDecimal.ZERO, cr = BigDecimal.ZERO;
        for (Ledger l : p.ledgers.values()) { if (l.opening.signum() > 0) dr = dr.add(l.opening); else cr = cr.add(l.opening.negate()); }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("format", p.format);
        res.put("ledgers", ledgerRows);
        res.put("unresolved", unresolved);
        res.put("openingDebit", dr); res.put("openingCredit", cr);
        res.put("vouchers", p.vouchers.size());
        res.put("voucherFrom", p.vouchers.stream().map(v -> v.date).min(Comparator.naturalOrder()).orElse(null));
        res.put("voucherTo", p.vouchers.stream().map(v -> v.date).max(Comparator.naturalOrder()).orElse(null));
        Map<String, Long> byType = new TreeMap<>();
        for (Voucher v : p.vouchers) byType.merge(v.type, 1L, Long::sum);
        res.put("voucherTypes", byType);
        res.put("alreadyImported", p.vouchers.isEmpty() ? 0 : jdbc.sql("select count(*) from journal_entries where society_id = :sid and external_id = any(cast(:ids as text[]))")
            .param("sid", sid).param("ids", p.vouchers.stream().map(v -> v.externalId).toArray(String[]::new)).query(Long.class).single());
        res.put("committed", false);
        if (!commit) return res;

        if (unresolved > 0) throw Rows.bad("Map the " + unresolved + " ledger(s) without a known group before importing");
        boolean doOpening = Boolean.TRUE.equals(r.importOpening()), doVouchers = Boolean.TRUE.equals(r.importVouchers());
        if (doOpening && r.openingDate() == null) throw Rows.bad("Give the date of the opening balances");
        // create missing accounts and remember Tally names
        int created = 0;
        for (Map<String, Object> row : ledgerRows) {
            String name = String.valueOf(row.get("name"));
            if ("NEW".equals(row.get("action"))) {
                String type = String.valueOf(row.get("type"));
                long id = jdbc.sql("insert into accounts (society_id, code, name, account_type, tally_group, tally_primary, tally_name) values (:sid, :c, :n, :t, :g, :pg, :tn) returning id")
                    .param("sid", sid).param("c", nextCode(type)).param("n", name).param("t", type)
                    .param("g", row.get("group") == null ? row.get("primary") : row.get("group")).param("pg", row.get("primary")).param("tn", name)
                    .query(Long.class).single();
                resolved.put(name, id); created++;
            } else if (row.get("account_id") != null) {
                jdbc.sql("update accounts set tally_name = coalesce(tally_name, :tn), tally_primary = coalesce(tally_primary, :pg) where society_id = :sid and id = :id")
                    .param("sid", sid).param("id", ((Number) row.get("account_id")).longValue()).param("tn", name).param("pg", row.get("primary")).update();
            }
        }
        long openingEntry = 0;
        if (doOpening && dr.add(cr).signum() > 0) {
            List<Map<String, Object>> lines = new ArrayList<>();
            BigDecimal net = BigDecimal.ZERO;
            for (Ledger l : p.ledgers.values()) {
                if (l.opening.signum() == 0) continue;
                lines.add(line(resolved.get(l.name), unitOf.get(l.name), l.opening, "Opening balance from Tally"));
                net = net.add(l.opening);
            }
            if (net.signum() != 0) lines.add(line(accountId("3900"), null, net.negate(), "Difference in Tally opening balances"));
            Long e = post(r.openingDate(), "OPENING", "Opening balances imported from Tally", null, null, "TALLY-OPENING:" + r.openingDate(), "TALLY_OPENING", lines);
            if (e == null) throw Rows.bad("Opening balances as on " + r.openingDate() + " were already imported from Tally");
            openingEntry = e;
        }
        int posted = 0, skipped = 0;
        if (doVouchers) {
            for (Voucher v : p.vouchers) {
                List<Map<String, Object>> lines = new ArrayList<>();
                for (Line l : v.lines) lines.add(line(resolved.get(l.ledger), unitOf.get(l.ledger), l.amount, null));
                Long e = post(v.date, voucherType(v.type), (v.narration == null || v.narration.isBlank() ? v.type : v.narration),
                    v.type + (v.number == null ? "" : " " + v.number), v.party, v.externalId, "TALLY", lines);
                if (e == null) skipped++; else posted++;
            }
        }
        audit.log("TALLY_IMPORTED", "society", sid, Map.of("accountsCreated", created, "vouchers", posted, "skipped", skipped, "opening", openingEntry > 0));
        res.put("committed", true); res.put("accountsCreated", created); res.put("vouchersPosted", posted); res.put("vouchersSkipped", skipped);
        res.put("openingPosted", openingEntry > 0);
        return res;
    }

    private Long post(LocalDate date, String type, String narration, String ref, String party, String ext, String source, List<Map<String, Object>> lines) {
        try {
            return jdbc.sql("select post_external(:sid, :d, :t, :n, :ref, :party, :ext, :src, :u, cast(:lines as jsonb))")
                .param("sid", sid()).param("d", date).param("t", type).param("n", narration).param("ref", ref).param("party", party)
                .param("ext", ext).param("src", source).param("u", CurrentUser.id()).param("lines", json.writeValueAsString(lines))
                .query(Long.class).optional().orElse(null);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** signed amount: positive = debit. */
    private static Map<String, Object> line(Long account, Long property, BigDecimal signed, String narration) {
        Map<String, Object> m = new HashMap<>();
        m.put("account_id", account); m.put("property_id", property);
        m.put("debit", signed.signum() > 0 ? signed : BigDecimal.ZERO);
        m.put("credit", signed.signum() < 0 ? signed.negate() : BigDecimal.ZERO);
        m.put("narration", narration);
        return m;
    }

    private long accountId(String code) {
        return jdbc.sql("select id from accounts where society_id = :sid and code = :c").param("sid", sid()).param("c", code).query(Long.class).single();
    }

    private String nextCode(String type) {
        String base = switch (type) { case "ASSET" -> "1"; case "LIABILITY" -> "2"; case "EQUITY" -> "3"; case "INCOME" -> "4"; default -> "5"; };
        Integer max = jdbc.sql("select max(cast(code as int)) from accounts where society_id = :sid and code ~ ('^' || :b || '[0-9]{3}$')")
            .param("sid", sid()).param("b", base).query(Integer.class).optional().orElse(null);
        int next = max == null ? Integer.parseInt(base + "100") : max + 1;
        if (String.valueOf(next).charAt(0) != base.charAt(0) || String.valueOf(next).length() != 4) {
            Integer max5 = jdbc.sql("select max(cast(code as int)) from accounts where society_id = :sid and code ~ ('^' || :b || '[0-9]{4}$')")
                .param("sid", sid()).param("b", base).query(Integer.class).optional().orElse(null);
            next = max5 == null ? Integer.parseInt(base + "0001") : max5 + 1;
        }
        return String.valueOf(next);
    }

    static String voucherType(String tallyType) {
        String t = tallyType == null ? "" : tallyType.toLowerCase();
        if (t.contains("contra")) return "CONTRA";
        if (t.contains("payment")) return "PAYMENT";
        if (t.contains("receipt")) return "RECEIPT";
        if (t.contains("sales") || t.contains("bill") || t.contains("maint")) return "BILL";
        if (t.contains("purchase")) return "EXPENSE";
        return "JOURNAL";
    }

    static String primaryOf(String group, Map<String, String> parent) {
        String g = group;
        for (int i = 0; g != null && i < 20; i++) {
            String c = canonical(g);
            if (c != null) return c;
            g = parent.get(g);
        }
        return null;
    }

    /** Tally primary group for a name, tolerating spelling variants ("Loans & Advances", "Duties and Taxes", "Cash in hand"). */
    static String canonical(String g) {
        String k = norm(g).replace("and", "");
        for (String p : PRIMARY.keySet()) if (norm(p).replace("and", "").equals(k)) return p;
        Map<String, String> alias = Map.of("loansadvances", "Loans & Advances (Asset)", "deposits", "Deposits (Asset)", "loans", "Loans (Liability)",
            "miscexpenses", "Misc. Expenses (ASSET)", "incomeexpenditureac", "Profit & Loss A/c", "profitlossac", "Profit & Loss A/c",
            "directincome", "Direct Incomes", "indirectincome", "Indirect Incomes", "cashhand", "Cash-in-Hand");
        return alias.get(k);
    }

    private Map<String, Object> unitMatch(String ledger, List<Map<String, Object>> accounts) {
        Matcher m = Pattern.compile("^\\s*([A-Za-z]+)\\s*[-/ ]?\\s*0*(\\d+)").matcher(ledger);
        if (!m.find()) return null;
        String letters = m.group(1).toUpperCase(), digits = m.group(2);
        List<Map<String, Object>> hits = new ArrayList<>();
        for (Map<String, Object> a : accounts) {
            if (a.get("property_id") == null) continue;
            Matcher u = Pattern.compile("^\\s*([A-Za-z]+)\\s*[-/ ]?\\s*0*(\\d+)").matcher(String.valueOf(a.get("unit")));
            if (u.find() && u.group(2).equals(digits) && u.group(1).toUpperCase().startsWith(letters)) hits.add(a);
        }
        return hits.size() == 1 ? hits.get(0) : null;
    }

    // ---------------------------------------------------------------- parsing
    record Ledger(String name, String group, BigDecimal opening) {}
    record Line(String ledger, BigDecimal amount) {}
    static final class Voucher { LocalDate date; String type, number, narration, party, externalId; List<Line> lines = new ArrayList<>(); }
    static final class Parsed { String format; Map<String, Ledger> ledgers = new LinkedHashMap<>(); Map<String, String> groupParent = new HashMap<>(); List<Voucher> vouchers = new ArrayList<>(); }

    static Parsed parseXml(String xml) {
        Parsed p = new Parsed();
        p.format = "Tally XML";
        // Tally writes control characters as &#4; etc., which are not valid XML
        String clean = xml.replaceAll("&#(0*([0-8]|1[124-9]|2[0-9]|3[01]));", "").replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", "")
            .replaceFirst("^\\s*<\\?xml[^>]*\\?>", "");
        Document doc;
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            f.setExpandEntityReferences(false);
            doc = f.newDocumentBuilder().parse(new ByteArrayInputStream(clean.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw Rows.bad("Could not read the XML file: " + e.getMessage());
        }
        NodeList groups = doc.getElementsByTagName("GROUP");
        for (int i = 0; i < groups.getLength(); i++) {
            Element g = (Element) groups.item(i);
            String name = nameOf(g), parent = text(g, "PARENT");
            if (name != null && parent != null && !parent.isBlank()) p.groupParent.put(name, parent);
        }
        NodeList ledgers = doc.getElementsByTagName("LEDGER");
        for (int i = 0; i < ledgers.getLength(); i++) {
            Element l = (Element) ledgers.item(i);
            String name = nameOf(l);
            if (name == null) continue;
            BigDecimal ob = tallyAmount(text(l, "OPENINGBALANCE")).negate();   // Tally: negative = debit
            p.ledgers.put(name, new Ledger(name, blankToNull(text(l, "PARENT")), ob));
        }
        NodeList vouchers = doc.getElementsByTagName("VOUCHER");
        for (int i = 0; i < vouchers.getLength(); i++) {
            Element v = (Element) vouchers.item(i);
            if ("Yes".equalsIgnoreCase(text(v, "ISCANCELLED")) || "Yes".equalsIgnoreCase(text(v, "ISOPTIONAL")) || "Yes".equalsIgnoreCase(text(v, "ISDELETED"))) continue;
            Voucher x = new Voucher();
            String d = text(v, "DATE");
            if (d == null || d.isBlank()) continue;
            x.date = LocalDate.parse(d.trim(), DateTimeFormatter.BASIC_ISO_DATE);
            x.type = Optional.ofNullable(blankToNull(text(v, "VOUCHERTYPENAME"))).orElse(v.getAttribute("VCHTYPE"));
            x.number = blankToNull(text(v, "VOUCHERNUMBER"));
            x.narration = blankToNull(text(v, "NARRATION"));
            x.party = blankToNull(text(v, "PARTYLEDGERNAME"));
            String guid = blankToNull(text(v, "GUID"));
            x.externalId = "TALLY:" + (guid != null ? guid : x.type + "/" + x.number + "/" + x.date);
            for (String tag : List.of("ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST")) {
                NodeList es = v.getElementsByTagName(tag);
                for (int j = 0; j < es.getLength(); j++) {
                    Element e = (Element) es.item(j);
                    String ledger = text(e, "LEDGERNAME");
                    BigDecimal amt = tallyAmount(text(e, "AMOUNT")).negate();
                    if (ledger != null && amt.signum() != 0) x.lines.add(new Line(ledger.trim(), amt));
                }
            }
            if (!x.lines.isEmpty()) p.vouchers.add(x);
        }
        if (p.ledgers.isEmpty() && p.vouchers.isEmpty()) throw Rows.bad("No Tally ledgers or vouchers found. Export from Tally as XML (Masters or Day Book).");
        return p;
    }

    /** CSV ledger list: Ledger/Name/Particulars, Group/Under, and Debit + Credit or one Balance column ("1234 Dr"). */
    static Parsed parseCsvLedgers(String csv) {
        Parsed p = new Parsed();
        p.format = "CSV ledger list";
        List<List<String>> t = OnboardingController.parseCsv(csv.strip());
        int start = 0;
        while (start < t.size() && t.get(start).stream().noneMatch(c -> Set.of("ledger", "ledgername", "name", "particulars", "account").contains(norm(c)))) start++;
        if (start >= t.size()) throw Rows.bad("CSV needs a header with Ledger (or Particulars), Group and Debit / Credit columns");
        List<String> h = t.get(start).stream().map(MigrationController::norm).toList();
        int cName = idx(h, "ledger", "ledgername", "name", "particulars", "account"), cGroup = idx(h, "group", "under", "parent", "primarygroup"),
            cDr = idx(h, "debit", "dr", "openingdebit", "closingdebit", "debitamount"), cCr = idx(h, "credit", "cr", "openingcredit", "closingcredit", "creditamount"),
            cBal = idx(h, "balance", "closingbalance", "openingbalance", "amount");
        for (int i = start + 1; i < t.size(); i++) {
            List<String> r = t.get(i);
            String name = cell(r, cName);
            if (name.isBlank() || norm(name).startsWith("grandtotal") || norm(name).equals("total")) continue;
            BigDecimal amt = cBal >= 0 && cDr < 0 ? tallyAmount(cell(r, cBal)).negate() : amount(cell(r, cDr)).subtract(amount(cell(r, cCr)));
            p.ledgers.put(name, new Ledger(name, blankToNull(cell(r, cGroup)), amt));
        }
        return p;
    }

    /** Tally amounts: "-1234.50", "1,234.50 Dr", "1234.50 Cr" → signed, negative = debit (Tally's convention). */
    static BigDecimal tallyAmount(String s) {
        if (s == null || s.isBlank()) return BigDecimal.ZERO;
        String x = s.trim();
        boolean dr = x.toLowerCase().endsWith("dr"), cr = x.toLowerCase().endsWith("cr");
        x = x.replaceAll("(?i)(dr|cr)$", "").replaceAll("[^0-9.\\-]", "");
        if (x.isEmpty() || x.equals("-")) return BigDecimal.ZERO;
        BigDecimal v = new BigDecimal(x);
        if (dr) return v.abs().negate();
        if (cr) return v.abs();
        return v;
    }

    private static String nameOf(Element e) {
        String n = e.getAttribute("NAME");
        if (n != null && !n.isBlank()) return n.trim();
        NodeList l = e.getElementsByTagName("NAME");
        return l.getLength() > 0 ? l.item(0).getTextContent().trim() : null;
    }

    /** Text of a direct child element. */
    private static String text(Element e, String tag) {
        for (Node c = e.getFirstChild(); c != null; c = c.getNextSibling())
            if (c instanceof Element el && el.getTagName().equals(tag)) return el.getTextContent();
        return null;
    }

    // ---------------------------------------------------------------- helpers
    private Long findUnit(String text) {
        String t = text.trim();
        if (t.isEmpty()) return null;
        int dash = t.lastIndexOf('-');
        String wing = dash > 0 ? t.substring(0, dash).trim() : null, no = dash > 0 ? t.substring(dash + 1).trim() : t;
        List<Long> ids = jdbc.sql("""
                select id from properties where society_id = :sid
                  and ((lower(unit_no) = lower(:no) and (cast(:w as text) is null or lower(coalesce(wing, '')) = lower(:w) or lower(left(coalesce(wing, ''), length(:w))) = lower(:w)))
                       or lower(coalesce(wing || '-', '') || unit_no) = lower(:full))""")
            .param("sid", sid()).param("no", no).param("w", wing).param("full", t).query(Long.class).list();
        return ids.size() == 1 ? ids.get(0) : null;
    }

    static String norm(String s) { return s == null ? "" : s.toLowerCase().replaceAll("[^a-z0-9]", ""); }
    private static int idx(List<String> h, String... names) { for (String n : names) { int i = h.indexOf(n); if (i >= 0) return i; } return -1; }
    private static String cell(List<String> r, int i) { return i >= 0 && i < r.size() ? r.get(i).trim() : ""; }
    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s.trim(); }
    private static BigDecimal amount(String s) {
        if (s == null || s.isBlank()) return BigDecimal.ZERO;
        String x = s.replace(",", "").replace("₹", "").replace(" ", "");
        if (x.startsWith("(") && x.endsWith(")")) x = "-" + x.substring(1, x.length() - 1);
        try { return new BigDecimal(x); } catch (NumberFormatException e) { throw new IllegalArgumentException("Not a number: " + s); }
    }
    private static String num(BigDecimal v) { return v == null || v.signum() == 0 ? "" : v.stripTrailingZeros().toPlainString(); }
    private static String csv(String s) { return s.contains(",") || s.contains("\"") ? "\"" + s.replace("\"", "\"\"") + "\"" : s; }
}
