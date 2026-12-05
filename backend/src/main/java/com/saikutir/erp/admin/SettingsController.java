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
                           String billPrefix, String receiptPrefix, Integer dueDays, BigDecimal interestRatePct, String upiVpa,
                           Integer graceDays, String pan, String sacCode, String billingFrequency, BigDecimal interestGstRate,
                           String billNotes, Boolean emailNotices, String brandColor, Boolean roundToRupee) {}
    record ProfileRequest(@NotBlank String name, String societyType, String registrationNo, String address, String city,
                          String state, String pincode, String email, String phone) {}
    record UserRequest(@NotBlank @Email String email, @NotBlank String fullName, @NotBlank String role, String password) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final PasswordEncoder encoder;

    private final com.saikutir.erp.common.SocietyConfigService config;

    public SettingsController(JdbcClient jdbc, AuditService audit, PasswordEncoder encoder, com.saikutir.erp.common.SocietyConfigService config) {
        this.config = config;
        this.jdbc = jdbc;
        this.audit = audit;
        this.encoder = encoder;
    }

    @GetMapping("/settings")
    public Map<String, Object> settings() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("society", jdbc.sql("select id, name, society_type, brand_color, case when logo_data is not null then extract(epoch from logo_updated_at)::bigint end as logo_version, registration_no, address, city, state, pincode, email, phone from societies where id = :sid")
                .param("sid", sid).query().singleRow());
        out.put("settings", jdbc.sql("select * from society_settings where society_id = :sid").param("sid", sid).query().singleRow());
        out.put("financialYears", jdbc.sql("select id, label, start_date, end_date, is_closed from financial_years where society_id = :sid order by start_date desc")
                .param("sid", sid).query().listOfRows());
        return out;
    }

    @PutMapping("/settings")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> update(@RequestBody SettingsRequest r) {
        jdbc.sql("""
                update society_settings set
                  gst_registered = coalesce(:gst, gst_registered), gstin = coalesce(:gstin, gstin), state_code = coalesce(:state, state_code),
                  gst_monthly_threshold = coalesce(:thr, gst_monthly_threshold), bill_prefix = coalesce(:bp, bill_prefix),
                  receipt_prefix = coalesce(:rp, receipt_prefix), due_days = coalesce(:due, due_days),
                  interest_rate_pct = coalesce(:int, interest_rate_pct), upi_vpa = coalesce(:upi, upi_vpa),
                  grace_days = coalesce(:grace, grace_days), pan = coalesce(:pan, pan), sac_code = coalesce(:sac, sac_code),
                  billing_frequency = coalesce(:freq, billing_frequency), interest_gst_rate = coalesce(:igst, interest_gst_rate),
                  bill_notes = coalesce(:notes, bill_notes), email_notices = coalesce(:mail, email_notices),
                  round_to_rupee = coalesce(:round, round_to_rupee)
                where society_id = :sid
                """)
            .param("grace", r.graceDays()).param("pan", PropertyController.blankToNull(r.pan()))
            .param("sac", PropertyController.blankToNull(r.sacCode())).param("freq", PropertyController.blankToNull(r.billingFrequency()))
            .param("round", r.roundToRupee()).param("igst", r.interestGstRate()).param("notes", r.billNotes()).param("mail", r.emailNotices())
            .param("sid", TenantContext.require()).param("gst", r.gstRegistered()).param("gstin", PropertyController.blankToNull(r.gstin()))
            .param("state", PropertyController.blankToNull(r.stateCode())).param("thr", r.gstMonthlyThreshold())
            .param("bp", PropertyController.blankToNull(r.billPrefix())).param("rp", PropertyController.blankToNull(r.receiptPrefix()))
            .param("due", r.dueDays()).param("int", r.interestRatePct()).param("upi", PropertyController.blankToNull(r.upiVpa())).update();
        if (r.brandColor() != null && r.brandColor().matches("^#[0-9a-fA-F]{6}$")) {
            jdbc.sql("update societies set brand_color = :c where id = :sid").param("c", r.brandColor()).param("sid", TenantContext.require()).update();
        }
        audit.log("SETTINGS_UPDATED", "society_settings", null, Map.of());
        return Map.of("status", "ok");
    }

    @PutMapping("/settings/profile")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY')")
    @Transactional
    public Map<String, Object> updateProfile(@Valid @RequestBody ProfileRequest r) {
        jdbc.sql("""
                update societies set name = :name, society_type = coalesce(:type, society_type), registration_no = :reg,
                    address = :addr, city = :city, state = :state, pincode = :pin, email = :email, phone = :phone
                where id = :sid
                """).param("sid", TenantContext.require()).param("name", r.name().trim()).param("type", PropertyController.blankToNull(r.societyType()))
            .param("reg", r.registrationNo()).param("addr", r.address()).param("city", r.city()).param("state", r.state())
            .param("pin", r.pincode()).param("email", r.email()).param("phone", r.phone()).update();
        audit.log("SOCIETY_PROFILE_UPDATED", "society", TenantContext.require(), Map.of());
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

    record LogoRequest(String dataUrl) {}

    @PutMapping("/settings/logo")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY')")
    public Map<String, Object> logo(@RequestBody LogoRequest r) {
        long sid = TenantContext.require();
        config.setLogo(sid, r.dataUrl());
        audit.log(r.dataUrl() == null ? "LOGO_REMOVED" : "LOGO_UPDATED", "society", sid, Map.of());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("logoVersion", jdbc.sql("select case when logo_data is not null then extract(epoch from logo_updated_at)::bigint end from societies where id = :id")
                .param("id", sid).query(Long.class).optional().orElse(null));
        return out;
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
