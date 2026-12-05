package com.saikutir.erp.member;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Member portal. A member only ever sees units linked to their own member record in the active society.
 * (Tenant isolation between societies is enforced separately by PostgreSQL Row-Level Security.)
 */
@RestController
@RequestMapping("/api/member")
public class MemberPortalController {

    record ClaimRequest(@NotNull BigDecimal amount, @NotBlank String utr, @NotNull LocalDate paidOn) {}

    private final JdbcClient jdbc;
    private final AuditService audit;

    public MemberPortalController(JdbcClient jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("societyName", jdbc.sql("select name from societies where id = :sid").param("sid", sid).query(String.class).single());
        out.put("properties", jdbc.sql("""
                select p.id, coalesce(p.wing || '-', '') || p.unit_no as unit, p.property_type, p.area_sqft,
                       (select name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name,
                       coalesce(b.balance, 0) as balance,
                       (select count(*) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as open_bills,
                       (select min(bl.due_date) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as next_due
                from properties p
                left join v_property_balance b on b.society_id = p.society_id and b.property_id = p.id
                where p.society_id = :sid and p.id in (:ids) order by p.unit_no
                """).param("sid", sid).param("ids", myPropertyIds()).query().listOfRows());
        return out;
    }

    @GetMapping("/properties/{id}/bills")
    public List<Map<String, Object>> bills(@PathVariable long id) {
        assertMine(id);
        return jdbc.sql("""
                select id, bill_no, bill_type, bill_date, due_date, subtotal, cgst, sgst, total, paid_amount,
                       total - paid_amount as balance, status
                from bills where society_id = :sid and property_id = :p and status <> 'CANCELLED' order by bill_date desc, id desc
                """).param("sid", TenantContext.require()).param("p", id).query().listOfRows();
    }

    @GetMapping("/bills/{billId}")
    public Map<String, Object> bill(@PathVariable long billId) {
        return com.saikutir.erp.admin.BillView.detail(jdbc, TenantContext.require(), billId, myPropertyIds());
    }

    @GetMapping("/properties/{id}/ledger")
    public List<Map<String, Object>> ledger(@PathVariable long id) {
        assertMine(id);
        return com.saikutir.erp.admin.BillView.ledger(jdbc, TenantContext.require(), id);
    }

    @GetMapping("/properties/{id}/vehicles")
    public List<Map<String, Object>> vehicles(@PathVariable long id) {
        assertMine(id);
        return com.saikutir.erp.admin.StructureController.vehiclesOf(jdbc, TenantContext.require(), id);
    }

    @GetMapping("/properties/{id}/payments")
    public List<Map<String, Object>> payments(@PathVariable long id) {
        assertMine(id);
        return jdbc.sql("""
                select id, receipt_no, payment_date, amount, mode, reference_no from payments
                where society_id = :sid and property_id = :p and status <> 'CANCELLED' order by payment_date desc, id desc
                """).param("sid", TenantContext.require()).param("p", id).query().listOfRows();
    }

    /** Builds a UPI deep link (opens GPay/PhonePe/Paytm on a phone) for the society's account. */
    @GetMapping("/properties/{id}/pay-link")
    public Map<String, Object> payLink(@PathVariable long id, @RequestParam BigDecimal amount) {
        assertMine(id);
        if (amount.signum() <= 0) throw Rows.bad("Amount must be positive");
        long sid = TenantContext.require();
        String vpa = jdbc.sql("""
                select coalesce((select upi_vpa from bank_accounts where society_id = :sid and is_active and is_default and upi_vpa is not null limit 1),
                                (select upi_vpa from society_settings where society_id = :sid)) 
                """).param("sid", sid).query(String.class).optional().orElse(null);
        if (vpa == null || vpa.isBlank()) throw Rows.bad("The society has not set up a UPI ID yet");
        String society = jdbc.sql("select name from societies where id = :sid").param("sid", sid).query(String.class).single();
        String unit = jdbc.sql("select coalesce(wing || '-', '') || unit_no from properties where society_id = :sid and id = :p")
                .param("sid", sid).param("p", id).query(String.class).single();
        String link = "upi://pay?pa=" + enc(vpa) + "&pn=" + enc(society) + "&am=" + amount.setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()
                + "&cu=INR&tn=" + enc("Maintenance " + unit);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("upiLink", link);
        out.put("vpa", vpa);
        out.put("payeeName", society);
        return out;
    }

    /** After paying in their UPI app the member submits the UTR; the accountant verifies it against the bank statement. */
    @PostMapping("/properties/{id}/payment-claims")
    @Transactional
    public Map<String, Object> submitClaim(@PathVariable long id, @Valid @RequestBody ClaimRequest r) {
        assertMine(id);
        if (r.amount().signum() <= 0) throw Rows.bad("Amount must be positive");
        long claimId = jdbc.sql("""
                insert into payment_claims (society_id, property_id, amount, utr, paid_on, submitted_by)
                values (:sid, :p, :a, :utr, :d, :u) returning id
                """)
            .param("sid", TenantContext.require()).param("p", id).param("a", r.amount()).param("utr", r.utr().trim())
            .param("d", r.paidOn()).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("PAYMENT_CLAIM_SUBMITTED", "payment_claim", claimId, Map.of("amount", r.amount()));
        return Map.of("id", claimId, "status", "PENDING");
    }

    @GetMapping("/properties/{id}/payment-claims")
    public List<Map<String, Object>> myClaims(@PathVariable long id) {
        assertMine(id);
        return jdbc.sql("select id, amount, utr, paid_on, status, note, created_at from payment_claims where society_id = :sid and property_id = :p order by id desc")
                .param("sid", TenantContext.require()).param("p", id).query().listOfRows();
    }

    // ---------------------------------------------------------------- helpers
    private List<Long> myPropertyIds() {
        List<Long> ids = jdbc.sql("""
                select distinct pm.property_id from members m
                join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                where m.society_id = :sid and m.user_id = :u
                """).param("sid", TenantContext.require()).param("u", CurrentUser.id()).query(Long.class).list();
        return ids.isEmpty() ? List.of(-1L) : ids;      // never produce an empty IN ()
    }

    private void assertMine(long propertyId) {
        if (!myPropertyIds().contains(propertyId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This is not your unit");
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
