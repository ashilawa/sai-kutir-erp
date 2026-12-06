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

import static com.saikutir.erp.registers.AmcController.blank;

/**
 * Investment register (fixed deposits, recurring deposits, bonds, post-office schemes, mutual funds).
 * An investment with a maturity date shows in the due alerts from the alert window before maturity until it is
 * renewed, withdrawn or cancelled. This is a register only; post the bank entries in Accounting as usual.
 */
@RestController
@RequestMapping("/api/admin/investments")
public class InvestmentController {

    static final List<String> TYPES = List.of("FD", "RD", "BOND", "MUTUAL_FUND", "POST_OFFICE", "OTHER");
    static final List<String> PAYOUTS = List.of("CUMULATIVE", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY");

    record InvestmentRequest(String invType, @NotBlank String institution, String branch, String referenceNo,
                             @NotNull BigDecimal principal, BigDecimal interestRate, String interestPayout,
                             @NotNull LocalDate startDate, LocalDate maturityDate, BigDecimal maturityAmount,
                             Boolean autoRenew, String notes) {}
    record CloseRequest(LocalDate closedOn, BigDecimal amount, String note) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final DueAlertService alerts;

    public InvestmentController(JdbcClient jdbc, AuditService audit, DueAlertService alerts) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.alerts = alerts;
    }

    @GetMapping
    public Map<String, Object> list() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("investments", jdbc.sql("""
                select i.*, (i.maturity_date - current_date) as days_left, u.full_name as closed_by_name, nx.id as renewed_to
                from investments i
                left join users u on u.id = i.closed_by
                left join investments nx on nx.society_id = i.society_id and nx.renewed_from = i.id
                where i.society_id = :sid
                order by i.status = 'ACTIVE' desc, i.maturity_date nulls last, i.id
                """).param("sid", sid).query().listOfRows());
        out.put("totals", jdbc.sql("""
                select count(*) as active_count, coalesce(sum(principal), 0) as principal,
                       coalesce(sum(coalesce(maturity_amount, principal)), 0) as maturity_value
                from investments where society_id = :sid and status = 'ACTIVE'
                """).param("sid", sid).query().singleRow());
        out.put("types", TYPES);
        out.put("alertDays", alerts.alertDays(sid));
        return out;
    }

    @PostMapping
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody InvestmentRequest r) {
        long id = insert(r, null);
        audit.log("INVESTMENT_CREATED", "investment", id, Map.of("institution", r.institution(), "principal", r.principal()));
        return Map.of("id", id);
    }

    @PutMapping("/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @Valid @RequestBody InvestmentRequest r) {
        validate(r);
        int n = jdbc.sql("""
                update investments set inv_type = :ty, institution = :in, branch = :br, reference_no = :ref, principal = :p,
                       interest_rate = :rate, interest_payout = :po, start_date = :sd, maturity_date = :md, maturity_amount = :ma,
                       auto_renew = :ar, notes = :nt,
                       last_alert_on = case when maturity_date is not distinct from cast(:md as date) then last_alert_on end, updated_at = now()
                where society_id = :sid and id = :id and status = 'ACTIVE'
                """).param("sid", TenantContext.require()).param("id", id).param("ty", type(r)).param("in", r.institution().trim())
                .param("br", blank(r.branch())).param("ref", blank(r.referenceNo())).param("p", r.principal()).param("rate", r.interestRate())
                .param("po", payout(r)).param("sd", r.startDate()).param("md", r.maturityDate()).param("ma", r.maturityAmount())
                .param("ar", Boolean.TRUE.equals(r.autoRenew())).param("nt", blank(r.notes())).update();
        if (n == 0) throw Rows.bad("Only an active investment can be edited");
        audit.log("INVESTMENT_UPDATED", "investment", id, Map.of("institution", r.institution()));
        return Map.of("id", id);
    }

    /** Renewal / roll-over: the old investment is closed as RENEWED and a new one is recorded. */
    @PostMapping("/{id}/renew")
    @Transactional
    public Map<String, Object> renew(@PathVariable long id, @Valid @RequestBody InvestmentRequest r) {
        long sid = TenantContext.require();
        Map<String, Object> old = active(sid, id);
        long newId = insert(r, id);
        jdbc.sql("""
                update investments set status = 'RENEWED', closed_on = :on, closed_amount = coalesce(maturity_amount, principal),
                       closed_at = now(), closed_by = :u, close_note = :n, updated_at = now()
                where society_id = :sid and id = :id""")
            .param("on", r.startDate()).param("u", CurrentUser.id())
            .param("n", "Renewed" + (r.maturityDate() == null ? "" : " till " + r.maturityDate())).param("sid", sid).param("id", id).update();
        audit.log("INVESTMENT_RENEWED", "investment", id, Map.of("newId", newId, "principal", r.principal(),
                "previousPrincipal", old.get("principal")));
        return Map.of("id", newId);
    }

    @PostMapping("/{id}/withdraw")
    @Transactional
    public Map<String, Object> withdraw(@PathVariable long id, @RequestBody CloseRequest r) {
        return close(id, "WITHDRAWN", r, true);
    }

    @PostMapping("/{id}/cancel")
    @Transactional
    public Map<String, Object> cancel(@PathVariable long id, @RequestBody CloseRequest r) {
        return close(id, "CANCELLED", r, false);
    }

    private Map<String, Object> close(long id, String status, CloseRequest r, boolean withdrawal) {
        long sid = TenantContext.require();
        active(sid, id);
        if (r == null) throw Rows.bad("Details required");
        if (withdrawal && (r.amount() == null || r.amount().signum() <= 0)) throw Rows.bad("Enter the amount received");
        if (!withdrawal && blank(r.note()) == null) throw Rows.bad("Give a reason (e.g. entered by mistake, broken prematurely)");
        LocalDate on = r.closedOn() == null ? LocalDate.now() : r.closedOn();
        jdbc.sql("""
                update investments set status = :st, closed_on = :on, closed_amount = :amt, closed_at = now(), closed_by = :u,
                       close_note = :n, updated_at = now()
                where society_id = :sid and id = :id""")
            .param("st", status).param("on", on).param("amt", r.amount()).param("u", CurrentUser.id()).param("n", blank(r.note()))
            .param("sid", sid).param("id", id).update();
        Map<String, Object> d = new HashMap<>();
        d.put("closedOn", on.toString());
        if (r.amount() != null) d.put("amount", r.amount());
        if (blank(r.note()) != null) d.put("note", blank(r.note()));
        audit.log("INVESTMENT_" + status, "investment", id, d);
        return Map.of("id", id);
    }

    // ----------------------------------------------------------------- helpers
    private long insert(InvestmentRequest r, Long renewedFrom) {
        validate(r);
        return jdbc.sql("""
                insert into investments (society_id, inv_type, institution, branch, reference_no, principal, interest_rate, interest_payout,
                                         start_date, maturity_date, maturity_amount, auto_renew, notes, renewed_from, created_by)
                values (:sid, :ty, :in, :br, :ref, :p, :rate, :po, :sd, :md, :ma, :ar, :nt, :rf, :u) returning id
                """).param("sid", TenantContext.require()).param("ty", type(r)).param("in", r.institution().trim())
                .param("br", blank(r.branch())).param("ref", blank(r.referenceNo())).param("p", r.principal()).param("rate", r.interestRate())
                .param("po", payout(r)).param("sd", r.startDate()).param("md", r.maturityDate()).param("ma", r.maturityAmount())
                .param("ar", Boolean.TRUE.equals(r.autoRenew())).param("nt", blank(r.notes())).param("rf", renewedFrom)
                .param("u", CurrentUser.id()).query(Long.class).single();
    }

    private Map<String, Object> active(long sid, long id) {
        Map<String, Object> row = Rows.one(jdbc.sql("select * from investments where society_id = :sid and id = :id for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Investment");
        if (!"ACTIVE".equals(row.get("status"))) throw Rows.bad("This investment is already " + row.get("status").toString().toLowerCase());
        return row;
    }

    private static void validate(InvestmentRequest r) {
        if (r.principal().signum() <= 0) throw Rows.bad("Amount invested must be more than zero");
        if (r.interestRate() != null && (r.interestRate().signum() < 0 || r.interestRate().compareTo(BigDecimal.valueOf(100)) > 0))
            throw Rows.bad("Interest rate must be between 0 and 100");
        if (r.maturityDate() != null && r.maturityDate().isBefore(r.startDate())) throw Rows.bad("Maturity date must be after the start date");
        if (r.maturityAmount() != null && r.maturityAmount().signum() < 0) throw Rows.bad("Maturity amount cannot be negative");
        if (r.invType() != null && !TYPES.contains(r.invType())) throw Rows.bad("Invalid investment type");
        if (r.interestPayout() != null && !PAYOUTS.contains(r.interestPayout())) throw Rows.bad("Invalid interest payout");
        if ("FD".equals(type(r)) && r.maturityDate() == null) throw Rows.bad("A fixed deposit needs a maturity date");
    }

    private static String type(InvestmentRequest r) { return r.invType() == null ? "FD" : r.invType(); }
    private static String payout(InvestmentRequest r) { return r.interestPayout() == null ? "CUMULATIVE" : r.interestPayout(); }
}
