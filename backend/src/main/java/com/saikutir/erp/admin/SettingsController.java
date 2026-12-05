package com.saikutir.erp.admin;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class SettingsController {

    record SettingsRequest(Boolean gstRegistered, String gstin, String stateCode, BigDecimal gstMonthlyThreshold,
                           String billPrefix, String receiptPrefix, Integer dueDays, BigDecimal interestRatePct, String upiVpa) {}
    record UserRequest(@NotBlank @Email String email, @NotBlank String fullName, @NotBlank String role, String password) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final PasswordEncoder encoder;

    public SettingsController(JdbcClient jdbc, AuditService audit, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.encoder = encoder;
    }

    @GetMapping("/settings")
    public Map<String, Object> settings() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("society", jdbc.sql("select id, name, registration_no, address, city, state, pincode, email, phone from societies where id = :sid")
                .param("sid", sid).query().singleRow());
        out.put("settings", jdbc.sql("select * from society_settings where society_id = :sid").param("sid", sid).query().singleRow());
        out.put("financialYears", jdbc.sql("select id, label, start_date, end_date, is_closed from financial_years where society_id = :sid order by start_date desc")
                .param("sid", sid).query().listOfRows());
        return out;
    }

    @PutMapping("/settings")
    @PreAuthorize("hasAnyRole('CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> update(@RequestBody SettingsRequest r) {
        jdbc.sql("""
                update society_settings set
                  gst_registered = coalesce(:gst, gst_registered), gstin = coalesce(:gstin, gstin), state_code = coalesce(:state, state_code),
                  gst_monthly_threshold = coalesce(:thr, gst_monthly_threshold), bill_prefix = coalesce(:bp, bill_prefix),
                  receipt_prefix = coalesce(:rp, receipt_prefix), due_days = coalesce(:due, due_days),
                  interest_rate_pct = coalesce(:int, interest_rate_pct), upi_vpa = coalesce(:upi, upi_vpa)
                where society_id = :sid
                """)
            .param("sid", TenantContext.require()).param("gst", r.gstRegistered()).param("gstin", PropertyController.blankToNull(r.gstin()))
            .param("state", PropertyController.blankToNull(r.stateCode())).param("thr", r.gstMonthlyThreshold())
            .param("bp", PropertyController.blankToNull(r.billPrefix())).param("rp", PropertyController.blankToNull(r.receiptPrefix()))
            .param("due", r.dueDays()).param("int", r.interestRatePct()).param("upi", PropertyController.blankToNull(r.upiVpa())).update();
        audit.log("SETTINGS_UPDATED", "society_settings", null, Map.of());
        return Map.of("status", "ok");
    }

    @GetMapping("/accounts")
    public List<Map<String, Object>> accounts(@RequestParam(required = false) String type) {
        return jdbc.sql("""
                select id, code, name, account_type, tally_group from accounts
                where society_id = :sid and property_id is null and is_active and (cast(:t as text) is null or account_type = :t)
                order by code
                """).param("sid", TenantContext.require()).param("t", type).query().listOfRows();
    }

    @GetMapping("/users")
    public List<Map<String, Object>> users() {
        return jdbc.sql("""
                select u.id, u.full_name, u.email, su.role, su.is_active from society_users su join users u on u.id = su.user_id
                where su.society_id = :sid order by su.role, u.full_name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/users")
    @PreAuthorize("hasAnyRole('CHAIRMAN','SECRETARY')")
    @Transactional
    public Map<String, Object> addUser(@Valid @RequestBody UserRequest r) {
        if (!List.of("CHAIRMAN", "SECRETARY", "TREASURER", "ACCOUNTANT", "AUDITOR", "MEMBER").contains(r.role())) throw Rows.bad("Invalid role");
        long sid = TenantContext.require();
        var existing = jdbc.sql("select id from users where lower(email) = lower(:e)").param("e", r.email().trim()).query(Long.class).optional();
        String temp = null;
        long uid;
        if (existing.isPresent()) {
            uid = existing.get();
        } else {
            temp = r.password() != null && r.password().length() >= 8 ? r.password() : "Welcome@" + (1000 + new java.util.Random().nextInt(9000));
            uid = jdbc.sql("insert into users (email, password_hash, full_name) values (:e, :h, :n) returning id")
                .param("e", r.email().trim()).param("h", encoder.encode(temp)).param("n", r.fullName().trim()).query(Long.class).single();
        }
        jdbc.sql("""
                insert into society_users (society_id, user_id, role) values (:sid, :u, :role)
                on conflict (society_id, user_id) do update set role = excluded.role, is_active = true
                """).param("sid", sid).param("u", uid).param("role", r.role()).update();
        audit.log("USER_ADDED", "user", uid, Map.of("role", r.role()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("userId", uid);
        out.put("temporaryPassword", temp);
        return out;
    }

    @PutMapping("/users/{id}/active")
    @PreAuthorize("hasAnyRole('CHAIRMAN','SECRETARY')")
    public Map<String, Object> setActive(@PathVariable long id, @RequestParam boolean value) {
        jdbc.sql("update society_users set is_active = :v where society_id = :sid and user_id = :u")
            .param("v", value).param("sid", TenantContext.require()).param("u", id).update();
        audit.log(value ? "USER_ENABLED" : "USER_DISABLED", "user", id, Map.of());
        return Map.of("status", "ok");
    }

    @GetMapping("/audit-logs")
    public List<Map<String, Object>> auditLogs() {
        return jdbc.sql("""
                select a.id, a.created_at, a.action, a.entity_type, a.entity_id, cast(a.details as text) as details, u.full_name as user_name
                from audit_logs a left join users u on u.id = a.user_id
                where a.society_id = :sid order by a.id desc limit 300
                """).param("sid", TenantContext.require()).query().listOfRows();
    }
}
