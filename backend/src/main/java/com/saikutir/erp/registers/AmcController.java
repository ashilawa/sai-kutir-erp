package com.saikutir.erp.registers;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/**
 * AMC register (annual maintenance contracts: lift, fire, water pump, CCTV …). A contract stays ACTIVE until it is
 * renewed (a new contract row linked by renewed_from) or cancelled; while ACTIVE it appears in the due alerts from
 * the alert window before its end date until it is resolved, overdue included.
 */
@RestController
@RequestMapping("/api/admin/amc")
public class AmcController {

    public static final List<String> CATEGORIES = List.of("LIFT", "FIRE_SAFETY", "WATER_PUMP", "GENERATOR", "CCTV_SECURITY",
            "PEST_CONTROL", "WATER_TANK", "ELECTRICAL", "INTERCOM", "GARDENING", "HOUSEKEEPING", "INSURANCE", "OTHER");
    static final List<String> TERMS = List.of("ANNUAL", "HALF_YEARLY", "QUARTERLY", "MONTHLY", "ONE_TIME");

    record AmcRequest(@NotBlank String title, String category, Long vendorId, String vendorName, String contractNo,
                      @NotNull LocalDate startDate, @NotNull LocalDate endDate, BigDecimal amount, String paymentTerms,
                      String contact, String notes) {}
    record CloseRequest(String note) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final DueAlertService alerts;

    public AmcController(JdbcClient jdbc, AuditService audit, DueAlertService alerts) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.alerts = alerts;
    }

    @GetMapping
    public Map<String, Object> list() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("contracts", jdbc.sql("""
                select a.*, coalesce(v.name, a.vendor_name) as vendor, (a.end_date - current_date) as days_left,
                       u.full_name as closed_by_name, nx.id as renewed_to
                from amc_contracts a
                left join vendors v on v.society_id = a.society_id and v.id = a.vendor_id
                left join users u on u.id = a.closed_by
                left join amc_contracts nx on nx.society_id = a.society_id and nx.renewed_from = a.id
                where a.society_id = :sid
                order by a.status = 'ACTIVE' desc, a.end_date
                """).param("sid", sid).query().listOfRows());
        out.put("categories", CATEGORIES);
        out.put("alertDays", alerts.alertDays(sid));
        return out;
    }

    @PostMapping
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody AmcRequest r) {
        long id = insert(r, null);
        audit.log("AMC_CREATED", "amc_contract", id, Map.of("title", r.title()));
        return Map.of("id", id);
    }

    @PutMapping("/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @Valid @RequestBody AmcRequest r) {
        validate(r);
        int n = jdbc.sql("""
                update amc_contracts set title = :t, category = :c, vendor_id = :vid, vendor_name = :vn, contract_no = :no,
                       start_date = :sd, end_date = :ed, amount = :amt, payment_terms = :pt, contact = :ct, notes = :nt,
                       last_alert_on = case when end_date = :ed then last_alert_on end, updated_at = now()
                where society_id = :sid and id = :id and status = 'ACTIVE'
                """).param("sid", TenantContext.require()).param("id", id).param("t", r.title().trim()).param("c", cat(r))
                .param("vid", r.vendorId()).param("vn", r.vendorId() == null ? blank(r.vendorName()) : null).param("no", blank(r.contractNo()))
                .param("sd", r.startDate()).param("ed", r.endDate()).param("amt", r.amount() == null ? BigDecimal.ZERO : r.amount())
                .param("pt", terms(r)).param("ct", blank(r.contact())).param("nt", blank(r.notes())).update();
        if (n == 0) throw Rows.bad("Only an active contract can be edited");
        audit.log("AMC_UPDATED", "amc_contract", id, Map.of("title", r.title()));
        return Map.of("id", id);
    }

    private long insert(AmcRequest r, Long renewedFrom) {
        validate(r);
        return jdbc.sql("""
                insert into amc_contracts (society_id, title, category, vendor_id, vendor_name, contract_no, start_date, end_date,
                                           amount, payment_terms, contact, notes, renewed_from, created_by)
                values (:sid, :t, :c, :vid, :vn, :no, :sd, :ed, :amt, :pt, :ct, :nt, :rf, :u) returning id
                """).param("sid", TenantContext.require()).param("t", r.title().trim()).param("c", cat(r)).param("vid", r.vendorId())
                .param("vn", r.vendorId() == null ? blank(r.vendorName()) : null).param("no", blank(r.contractNo()))
                .param("sd", r.startDate()).param("ed", r.endDate()).param("amt", r.amount() == null ? BigDecimal.ZERO : r.amount())
                .param("pt", terms(r)).param("ct", blank(r.contact())).param("nt", blank(r.notes())).param("rf", renewedFrom)
                .param("u", CurrentUser.id()).query(Long.class).single();
    }

    @PostMapping("/{id}/renew")
    @Transactional
    public Map<String, Object> renew(@PathVariable long id, @Valid @RequestBody AmcRequest r) {
        long sid = TenantContext.require();
        Map<String, Object> old = active(sid, id);
        if (r.startDate().isBefore((LocalDate) toDate(old.get("start_date"))))
            throw Rows.bad("The renewed contract cannot start before the current one");
        long newId = insert(r, id);
        jdbc.sql("update amc_contracts set status = 'RENEWED', closed_at = now(), closed_by = :u, close_note = :n, updated_at = now() where society_id = :sid and id = :id")
            .param("u", CurrentUser.id()).param("n", "Renewed till " + r.endDate()).param("sid", sid).param("id", id).update();
        audit.log("AMC_RENEWED", "amc_contract", id, Map.of("newId", newId, "endDate", r.endDate().toString()));
        return Map.of("id", newId);
    }

    @PostMapping("/{id}/cancel")
    @Transactional
    public Map<String, Object> cancel(@PathVariable long id, @RequestBody(required = false) CloseRequest r) {
        long sid = TenantContext.require();
        active(sid, id);
        String note = r == null ? null : blank(r.note());
        if (note == null) throw Rows.bad("Give a reason (e.g. not renewing, vendor changed)");
        jdbc.sql("update amc_contracts set status = 'CANCELLED', closed_at = now(), closed_by = :u, close_note = :n, updated_at = now() where society_id = :sid and id = :id")
            .param("u", CurrentUser.id()).param("n", note).param("sid", sid).param("id", id).update();
        audit.log("AMC_CANCELLED", "amc_contract", id, Map.of("note", note));
        return Map.of("id", id);
    }

    // ----------------------------------------------------------------- helpers
    private Map<String, Object> active(long sid, long id) {
        Map<String, Object> row = Rows.one(jdbc.sql("select * from amc_contracts where society_id = :sid and id = :id for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Contract");
        if (!"ACTIVE".equals(row.get("status"))) throw Rows.bad("This contract is already " + row.get("status").toString().toLowerCase());
        return row;
    }

    static Object toDate(Object o) { return o instanceof java.sql.Date d ? d.toLocalDate() : o; }

    private static void validate(AmcRequest r) {
        if (r.endDate().isBefore(r.startDate())) throw Rows.bad("End date must be on or after the start date");
        if (r.amount() != null && r.amount().signum() < 0) throw Rows.bad("Amount cannot be negative");
        if (r.category() != null && !CATEGORIES.contains(r.category())) throw Rows.bad("Invalid category");
        if (r.paymentTerms() != null && !TERMS.contains(r.paymentTerms())) throw Rows.bad("Invalid payment terms");
    }

    private static String cat(AmcRequest r) { return r.category() == null ? "OTHER" : r.category(); }
    private static String terms(AmcRequest r) { return r.paymentTerms() == null ? "ANNUAL" : r.paymentTerms(); }
    static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }
}
