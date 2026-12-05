package com.saikutir.erp.member;

import com.saikutir.erp.common.Accounts;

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
    record ProfileUpdate(@NotBlank String fullName, @NotBlank String phone) {}
    record FamilyRequest(@NotNull Long propertyId, @NotBlank String fullName, @NotBlank String phone, @NotBlank String email) {}
    record VehicleRequest(@NotBlank String vehicleType, @NotBlank String regNo, String makeModel, String parkingSlot) {}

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
                       (select pm.relation from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                         where m.society_id = p.society_id and m.user_id = :u and pm.property_id = p.id order by pm.relation limit 1) as relation,
                       (select name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name,
                       coalesce(b.balance, 0) as balance,
                       (select count(*) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as open_bills,
                       (select min(bl.due_date) from bills bl where bl.society_id = p.society_id and bl.property_id = p.id and bl.status in ('OPEN','PARTIAL')) as next_due,
                       (select r.message from payment_reminders r where r.society_id = p.society_id and r.property_id = p.id
                          and r.sent_at > now() - interval '45 days' order by r.sent_at desc limit 1) as reminder,
                       (select max(r.sent_at) from payment_reminders r where r.society_id = p.society_id and r.property_id = p.id
                          and r.sent_at > now() - interval '45 days') as reminder_at
                from properties p
                left join v_property_balance b on b.society_id = p.society_id and b.property_id = p.id
                where p.society_id = :sid and p.id in (:ids) order by p.unit_no
                """).param("sid", sid).param("u", CurrentUser.id()).param("ids", myPropertyIds()).query().listOfRows());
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

    // ---------------------------------------------------------------- profile & family
    @GetMapping("/profile")
    public Map<String, Object> profile() {
        long sid = TenantContext.require(), uid = CurrentUser.id();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", jdbc.sql("select id, full_name, email, phone from users where id = :u").param("u", uid).query().singleRow());
        out.put("units", jdbc.sql("""
                select p.id, coalesce(p.wing || '-', '') || p.unit_no as unit, pm.relation, pm.from_date,
                       (select name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name
                from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                where m.society_id = :sid and m.user_id = :u order by p.unit_no
                """).param("sid", sid).param("u", uid).query().listOfRows());
        out.put("family", jdbc.sql("""
                select pm.id as link_id, m.full_name, m.phone, m.email, coalesce(p.wing || '-', '') || p.unit_no as unit, pm.from_date
                from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                where pm.society_id = :sid and pm.relation = 'FAMILY' and pm.to_date is null and pm.property_id in (:ids)
                order by m.full_name
                """).param("sid", sid).param("ids", ownedPropertyIds()).query().listOfRows());
        out.put("familyRequests", jdbc.sql("""
                select r.id, r.full_name, r.phone, r.email, r.status, r.note, r.created_at, coalesce(p.wing || '-', '') || p.unit_no as unit
                from access_requests r left join properties p on p.society_id = r.society_id and p.id = r.property_id
                where r.society_id = :sid and r.kind = 'FAMILY' and r.requested_by = :u and r.status in ('PENDING','REJECTED')
                order by r.created_at desc
                """).param("sid", sid).param("u", uid).query().listOfRows());
        out.put("canManage", !ownedPropertyIds().contains(-1L));
        return out;
    }

    @PutMapping("/profile")
    @Transactional
    public Map<String, Object> updateProfile(@Valid @RequestBody ProfileUpdate r) {
        String phone = Accounts.mobile(r.phone());
        long uid = CurrentUser.id();
        boolean taken = jdbc.sql("select count(*) from users where phone = :p and id <> :u").param("p", phone).param("u", uid).query(Long.class).single() > 0;
        if (taken) throw Rows.bad("This mobile number is used by another login");
        jdbc.sql("update users set full_name = :n, phone = :p where id = :u").param("n", r.fullName().trim()).param("p", phone).param("u", uid).update();
        jdbc.sql("update members set full_name = :n, phone = :p where society_id = :sid and user_id = :u")
            .param("n", r.fullName().trim()).param("p", phone).param("sid", TenantContext.require()).param("u", uid).update();
        return Map.of("status", "ok");
    }

    /** Owners ask for a family member to get view access; the committee approves it. */
    @PostMapping("/family")
    @Transactional
    public Map<String, Object> requestFamily(@Valid @RequestBody FamilyRequest r) {
        assertOwner(r.propertyId());
        String phone = Accounts.mobile(r.phone()), email = Accounts.email(r.email());
        long id = jdbc.sql("""
                insert into access_requests (society_id, kind, property_id, full_name, phone, email, relation, requested_by)
                values (:sid, 'FAMILY', :p, :n, :ph, :e, 'FAMILY', :u) returning id
                """).param("sid", TenantContext.require()).param("p", r.propertyId()).param("n", r.fullName().trim())
            .param("ph", phone).param("e", email).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("FAMILY_ACCESS_REQUESTED", "access_request", id, Map.of("propertyId", r.propertyId()));
        return Map.of("id", id, "status", "PENDING");
    }

    @DeleteMapping("/family/{linkId}")
    @Transactional
    public Map<String, Object> removeFamily(@PathVariable long linkId) {
        long sid = TenantContext.require();
        int n = jdbc.sql("""
                update property_members set to_date = current_date
                where society_id = :sid and id = :l and relation = 'FAMILY' and to_date is null and property_id in (:ids)
                """).param("sid", sid).param("l", linkId).param("ids", ownedPropertyIds()).update();
        if (n == 0) throw Rows.bad("Family member not found");
        jdbc.sql("""
                update society_users su set is_active = false
                where su.society_id = :sid and su.role = 'MEMBER' and su.is_active
                  and not exists (select 1 from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                                  where m.society_id = su.society_id and m.user_id = su.user_id)
                """).param("sid", sid).update();
        audit.log("FAMILY_ACCESS_REMOVED", "property_member", linkId, Map.of());
        return Map.of("status", "removed");
    }

    @DeleteMapping("/family-requests/{id}")
    public Map<String, Object> cancelFamilyRequest(@PathVariable long id) {
        jdbc.sql("update access_requests set status = 'CANCELLED' where society_id = :sid and id = :id and requested_by = :u and status in ('PENDING','REJECTED')")
            .param("sid", TenantContext.require()).param("id", id).param("u", CurrentUser.id()).update();
        return Map.of("status", "cancelled");
    }

    // ---------------------------------------------------------------- vehicles (owners)
    @PostMapping("/properties/{id}/vehicles")
    @Transactional
    public Map<String, Object> addVehicle(@PathVariable long id, @Valid @RequestBody VehicleRequest r) {
        assertOwner(id);
        if (!List.of("CAR", "TWO_WHEELER", "OTHER").contains(r.vehicleType())) throw Rows.bad("Invalid vehicle type");
        long vid = jdbc.sql("""
                insert into vehicles (society_id, property_id, vehicle_type, reg_no, make_model, parking_slot)
                values (:sid, :p, :t, :r, :m, :s) returning id
                """).param("sid", TenantContext.require()).param("p", id).param("t", r.vehicleType())
            .param("r", r.regNo().trim().toUpperCase()).param("m", r.makeModel()).param("s", r.parkingSlot()).query(Long.class).single();
        audit.log("VEHICLE_ADDED_BY_MEMBER", "vehicle", vid, Map.of("propertyId", id));
        return Map.of("id", vid);
    }

    @DeleteMapping("/properties/{id}/vehicles/{vid}")
    public Map<String, Object> removeVehicle(@PathVariable long id, @PathVariable long vid) {
        assertOwner(id);
        int n = jdbc.sql("update vehicles set is_active = false where society_id = :sid and property_id = :p and id = :v")
            .param("sid", TenantContext.require()).param("p", id).param("v", vid).update();
        if (n == 0) throw Rows.bad("Vehicle not found");
        audit.log("VEHICLE_REMOVED_BY_MEMBER", "vehicle", vid, Map.of("propertyId", id));
        return Map.of("status", "removed");
    }

    // ---------------------------------------------------------------- helpers
    /** Units where the signed-in user is an owner or co-owner (family members can only view). */
    private List<Long> ownedPropertyIds() {
        List<Long> ids = jdbc.sql("""
                select distinct pm.property_id from members m
                join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                where m.society_id = :sid and m.user_id = :u and pm.relation in ('OWNER','CO_OWNER')
                """).param("sid", TenantContext.require()).param("u", CurrentUser.id()).query(Long.class).list();
        return ids.isEmpty() ? List.of(-1L) : ids;
    }

    private void assertOwner(long propertyId) {
        if (!ownedPropertyIds().contains(propertyId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the owner of this unit can do this");
    }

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
