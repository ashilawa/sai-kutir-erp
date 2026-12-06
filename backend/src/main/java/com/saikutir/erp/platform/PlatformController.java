package com.saikutir.erp.platform;

import com.saikutir.erp.common.Rows;
import com.saikutir.erp.common.SocietyConfigService;
import com.saikutir.erp.common.SocietyConfigService.UnitType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.*;

/** Platform administration: onboarding and configuring customer societies. Platform admins only. */
@RestController
@RequestMapping("/api/platform")
public class PlatformController {

    record CreateSociety(@NotBlank String name, String societyType, String registrationNo, String address, String city,
                         String state, String pincode, String email, String phone, String gstin, String pan,
                         LocalDate financialYearStart, String planCode, String billingFrequency, Integer dueDays,
                         BigDecimal interestRatePct, Boolean gstRegistered, String brandColor,
                         List<UnitType> unitTypes, List<String> wings, String chargeTemplate,
                         @NotBlank String adminName, @NotBlank @Email String adminEmail, String adminPassword) {}
    record UpdateSociety(@NotBlank String name, String societyType, String registrationNo, String address, String city,
                         String state, String pincode, String email, String phone, String gstin, String pan,
                         Boolean gstRegistered, String billingFrequency, Integer dueDays, BigDecimal interestRatePct,
                         String brandColor, String planCode) {}
    record StatusUpdate(@NotBlank String status) {}
    record UnitTypeRequest(String name, String category, Boolean active) {}
    record WingRequest(@NotBlank String name, String description) {}
    record TemplateRequest(@NotBlank String template) {}

    private static final String PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    record AccessSettings(Boolean loginPassword, Boolean loginEmailOtp, Boolean loginSmsOtp, Boolean selfRegistration, Boolean smsEnabled) {}

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;
    private final SocietyConfigService config;
    private final com.saikutir.erp.notify.NotificationService notify;
    private final org.springframework.transaction.support.TransactionTemplate tx;

    public PlatformController(JdbcClient jdbc, PasswordEncoder encoder, SocietyConfigService config,
                              com.saikutir.erp.notify.NotificationService notify, org.springframework.transaction.support.TransactionTemplate tx) {
        this.notify = notify;
        this.tx = tx;
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.config = config;
    }

    @GetMapping("/plans")
    public List<Map<String, Object>> plans() {
        return jdbc.sql("select * from subscription_plans where is_active order by price_monthly").query().listOfRows();
    }

    @GetMapping("/templates")
    public List<Map<String, Object>> templates() {
        List<Map<String, Object>> out = new ArrayList<>();
        SocietyConfigService.TEMPLATES.forEach((k, v) -> out.add(Map.of("code", k, "description", v)));
        return out;
    }

    @GetMapping("/stats")
    public Map<String, Object> stats() {
        return jdbc.sql("""
                select (select count(*) from societies) as societies,
                       (select count(*) from societies where status = 'ACTIVE') as active,
                       (select count(*) from users where not is_platform_admin) as users,
                       (select count(*) from society_users where role = 'MEMBER') as members
                """).query().singleRow();
    }

    @GetMapping("/societies")
    public List<Map<String, Object>> societies() {
        return jdbc.sql("""
                select s.id, s.name, s.city, s.society_type, s.brand_color, s.status, s.created_at, p.name as plan,
                       case when s.logo_data is not null then extract(epoch from s.logo_updated_at)::bigint end as logo_version,
                       (select count(*) from society_users su where su.society_id = s.id and su.is_active) as users
                from societies s
                left join lateral (select pl.name from society_subscriptions ss join subscription_plans pl on pl.id = ss.plan_id
                                   where ss.society_id = s.id order by ss.id desc limit 1) p on true
                order by s.name
                """).query().listOfRows();
    }

    @PostMapping("/societies")
    @Transactional
    public Map<String, Object> createSociety(@Valid @RequestBody CreateSociety req) {
        long societyId = jdbc.sql("""
                insert into societies (name, society_type, registration_no, address, city, state, pincode, email, phone, brand_color)
                values (:name, :type, :reg, :addr, :city, :state, :pin, :email, :phone, coalesce(:color, '#3949ab')) returning id
                """).param("color", blank(req.brandColor(), null))
            .param("name", req.name().trim()).param("type", blank(req.societyType(), "Residential"))
            .param("reg", req.registrationNo()).param("addr", req.address())
            .param("city", req.city()).param("state", req.state()).param("pin", req.pincode())
            .param("email", req.email()).param("phone", req.phone())
            .query(Long.class).single();

        LocalDate fy = req.financialYearStart() != null ? req.financialYearStart() : currentFyStart();
        jdbc.sql("select seed_society_defaults(:s, :fy)").param("s", societyId).param("fy", fy).query(Long.class).single();
        jdbc.sql("select seed_society_extras(:s)").param("s", societyId).query().singleRow();

        long planId = jdbc.sql("select id from subscription_plans where code = :c")
                .param("c", req.planCode() == null ? "TRIAL" : req.planCode()).query(Long.class).optional()
                .orElseThrow(() -> Rows.bad("Unknown plan"));
        jdbc.sql("insert into society_subscriptions (society_id, plan_id, starts_on, status) values (:s, :p, current_date, 'ACTIVE')")
                .param("s", societyId).param("p", planId).update();

        // Society structure and billing preferences.
        config.useSociety(societyId);
        jdbc.sql("""
                update society_settings set gst_registered = coalesce(:gst, gst_registered), gstin = :gstin, pan = :pan,
                    billing_frequency = coalesce(:freq, billing_frequency), due_days = coalesce(:due, due_days),
                    interest_rate_pct = coalesce(:int, interest_rate_pct)
                where society_id = :s
                """).param("s", societyId).param("gst", req.gstRegistered()).param("gstin", blank(req.gstin(), null))
            .param("pan", blank(req.pan(), null)).param("freq", blank(req.billingFrequency(), null)).param("due", req.dueDays())
            .param("int", req.interestRatePct()).update();
        if (req.unitTypes() != null && !req.unitTypes().isEmpty()) config.replaceUnitTypes(societyId, req.unitTypes());
        if (req.wings() != null) for (String w : req.wings()) if (w != null && !w.isBlank()) config.addWing(societyId, w, null);
        if (req.chargeTemplate() != null && !req.chargeTemplate().isBlank() && !"NONE".equals(req.chargeTemplate())) {
            config.applyTemplate(societyId, req.chargeTemplate());
        }
        jdbc.sql("select set_config('app.current_society_id', '', true)").query().singleRow();

        String tempPassword = null;
        var existing = jdbc.sql("select id from users where lower(email) = lower(:e)")
                .param("e", req.adminEmail().trim()).query(Long.class).optional();
        long userId;
        if (existing.isPresent()) {
            userId = existing.get();
        } else {
            tempPassword = req.adminPassword() != null && !req.adminPassword().isBlank() ? req.adminPassword() : randomPassword();
            userId = jdbc.sql("insert into users (email, password_hash, full_name) values (:e, :h, :n) returning id")
                .param("e", req.adminEmail().trim()).param("h", encoder.encode(tempPassword)).param("n", req.adminName())
                .query(Long.class).single();
        }
        jdbc.sql("insert into society_users (society_id, user_id, role, designation) values (:s, :u, 'SUPER_ADMIN', 'Chairman')")
                .param("s", societyId).param("u", userId).update();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("societyId", societyId);
        out.put("adminEmail", req.adminEmail());
        out.put("temporaryPassword", tempPassword);        // shown once; null when the person already had a login
        return out;
    }

    /** Everything the platform console shows for one society. */
    @GetMapping("/societies/{id}")
    @Transactional
    public Map<String, Object> society(@PathVariable long id) {
        Map<String, Object> s = Rows.one(jdbc.sql("""
                select id, name, society_type, registration_no, address, city, state, pincode, email, phone, status, brand_color, created_at,
                       login_password, login_email_otp, login_sms_otp, self_registration, sms_enabled,
                       case when logo_data is not null then extract(epoch from logo_updated_at)::bigint end as logo_version
                from societies where id = :id""").param("id", id).query().listOfRows(), "Society");
        config.useSociety(id);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("society", s);
        out.put("settings", jdbc.sql("select * from society_settings where society_id = :id").param("id", id).query().singleRow());
        out.put("plan", jdbc.sql("""
                select pl.code, pl.name from society_subscriptions ss join subscription_plans pl on pl.id = ss.plan_id
                where ss.society_id = :id order by ss.id desc limit 1
                """).param("id", id).query().listOfRows().stream().findFirst().orElse(null));
        out.put("unitTypes", config.unitTypes(id));
        out.put("wings", config.wings(id));
        out.put("chargeHeads", jdbc.sql("select id, code, name, calc_type, rate_basis, is_active from charge_heads where society_id = :id order by sort_order, name")
                .param("id", id).query().listOfRows());
        out.put("counts", jdbc.sql("""
                select (select count(*) from properties where society_id = :id) as units,
                       (select count(*) from bills where society_id = :id) as bills,
                       (select count(*) from society_users where society_id = :id and is_active) as users
                """).param("id", id).query().singleRow());
        out.put("admins", jdbc.sql("""
                select u.full_name, u.email, u.phone, su.role, su.designation from society_users su join users u on u.id = su.user_id
                where su.society_id = :id and su.role <> 'MEMBER' order by su.role
                """).param("id", id).query().listOfRows());
        return out;
    }

    @PutMapping("/societies/{id}")
    @Transactional
    public Map<String, Object> updateSociety(@PathVariable long id, @Valid @RequestBody UpdateSociety r) {
        int n = jdbc.sql("""
                update societies set name = :name, society_type = :type, registration_no = :reg, address = :addr, city = :city,
                    state = :state, pincode = :pin, email = :email, phone = :phone,
                    brand_color = coalesce(:color, brand_color) where id = :id
                """).param("id", id).param("color", blank(r.brandColor(), null)).param("name", r.name().trim()).param("type", blank(r.societyType(), "Residential"))
            .param("reg", r.registrationNo()).param("addr", r.address()).param("city", r.city()).param("state", r.state())
            .param("pin", r.pincode()).param("email", r.email()).param("phone", r.phone()).update();
        if (n == 0) throw Rows.bad("Society not found");
        config.useSociety(id);
        jdbc.sql("""
                update society_settings set gstin = :gstin, pan = :pan, gst_registered = coalesce(:gst, gst_registered),
                    billing_frequency = coalesce(:freq, billing_frequency), due_days = coalesce(:due, due_days),
                    interest_rate_pct = coalesce(:int, interest_rate_pct)
                where society_id = :id
                """).param("id", id).param("gstin", blank(r.gstin(), null)).param("pan", blank(r.pan(), null))
            .param("gst", r.gstRegistered()).param("freq", blank(r.billingFrequency(), null)).param("due", r.dueDays())
            .param("int", r.interestRatePct()).update();
        if (r.planCode() != null && !r.planCode().isBlank()) {
            jdbc.sql("""
                    insert into society_subscriptions (society_id, plan_id, starts_on, status)
                    select :id, pl.id, current_date, 'ACTIVE' from subscription_plans pl
                    where pl.code = :c and pl.id is distinct from (select plan_id from society_subscriptions where society_id = :id order by id desc limit 1)
                    """).param("id", id).param("c", r.planCode()).update();
        }
        return Map.of("id", id);
    }

    @PostMapping("/societies/{id}/unit-types")
    @Transactional
    public Map<String, Object> addUnitType(@PathVariable long id, @RequestBody UnitTypeRequest r) {
        config.useSociety(id);
        return Map.of("id", config.upsertUnitType(id, null, r.name(), r.category(), true));
    }

    @PutMapping("/societies/{id}/unit-types/{typeId}")
    @Transactional
    public Map<String, Object> updateUnitType(@PathVariable long id, @PathVariable long typeId, @RequestBody UnitTypeRequest r) {
        config.useSociety(id);
        return Map.of("id", config.upsertUnitType(id, typeId, r.name(), r.category(), r.active()));
    }

    @DeleteMapping("/societies/{id}/unit-types/{typeId}")
    @Transactional
    public Map<String, Object> deleteUnitType(@PathVariable long id, @PathVariable long typeId) {
        config.useSociety(id);
        config.deleteUnitType(id, typeId);
        return Map.of("status", "deleted");
    }

    @PostMapping("/societies/{id}/wings")
    @Transactional
    public Map<String, Object> addWing(@PathVariable long id, @Valid @RequestBody WingRequest r) {
        config.useSociety(id);
        return Map.of("id", config.addWing(id, r.name(), r.description()));
    }

    @DeleteMapping("/societies/{id}/wings/{wingId}")
    @Transactional
    public Map<String, Object> deleteWing(@PathVariable long id, @PathVariable long wingId) {
        config.useSociety(id);
        config.deleteWing(id, wingId);
        return Map.of("status", "deleted");
    }

    @PostMapping("/societies/{id}/apply-template")
    @Transactional
    public Map<String, Object> applyTemplate(@PathVariable long id, @Valid @RequestBody TemplateRequest r) {
        config.useSociety(id);
        return Map.of("heads", config.applyTemplate(id, r.template()));
    }

    record LogoRequest(String dataUrl) {}

    @PutMapping("/societies/{id}/logo")
    public Map<String, Object> logo(@PathVariable long id, @RequestBody LogoRequest r) {
        config.setLogo(id, r.dataUrl());
        return Map.of("status", "ok");
    }

    @PutMapping("/societies/{id}/status")
    public Map<String, Object> setStatus(@PathVariable long id, @Valid @RequestBody StatusUpdate req) {
        if (!List.of("ACTIVE", "SUSPENDED", "CLOSED").contains(req.status())) throw Rows.bad("Invalid status");
        int n = jdbc.sql("update societies set status = :st where id = :id").param("st", req.status()).param("id", id).update();
        if (n == 0) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Society not found");
        return Map.of("id", id, "status", req.status());
    }

    /** Sign-in methods, online registration and SMS alerts for one society (platform-controlled). */
    @PutMapping("/societies/{id}/access")
    public Map<String, Object> setAccess(@PathVariable long id, @RequestBody AccessSettings r) {
        Map<String, Object> cur = Rows.one(jdbc.sql("select login_password, login_email_otp, login_sms_otp, self_registration, sms_enabled from societies where id = :id")
                .param("id", id).query().listOfRows(), "Society");
        boolean pw = r.loginPassword() != null ? r.loginPassword() : (Boolean) cur.get("login_password");
        boolean eo = r.loginEmailOtp() != null ? r.loginEmailOtp() : (Boolean) cur.get("login_email_otp");
        boolean so = r.loginSmsOtp() != null ? r.loginSmsOtp() : (Boolean) cur.get("login_sms_otp");
        if (!pw && !eo && !so) throw Rows.bad("Keep at least one sign-in method switched on");
        if (eo && !notify.emailReady()) throw Rows.bad("E-mail OTP needs an e-mail server (SMTP) configured on the platform first");
        if (so && !notify.smsReady()) throw Rows.bad("SMS OTP needs an SMS gateway configured on the platform first");
        boolean sms = r.smsEnabled() != null ? r.smsEnabled() : (Boolean) cur.get("sms_enabled");
        if (sms && !notify.smsReady()) throw Rows.bad("SMS alerts need an SMS gateway configured on the platform first");
        boolean reg = r.selfRegistration() != null ? r.selfRegistration() : (Boolean) cur.get("self_registration");
        jdbc.sql("""
                update societies set login_password = :pw, login_email_otp = :eo, login_sms_otp = :so, self_registration = :reg, sms_enabled = :sms
                where id = :id""").param("pw", pw).param("eo", eo).param("so", so).param("reg", reg).param("sms", sms).param("id", id).update();
        jdbc.sql("""
                insert into audit_logs (society_id, user_id, action, entity_type, entity_id, details)
                values (null, :u, 'SOCIETY_ACCESS_SETTINGS', 'society', :id, cast(:d as jsonb))""")
            .param("u", com.saikutir.erp.security.CurrentUser.id()).param("id", id)
            .param("d", "{\"password\":" + pw + ",\"emailOtp\":" + eo + ",\"smsOtp\":" + so + ",\"selfRegistration\":" + reg + ",\"sms\":" + sms + "}").update();
        return Map.of("loginPassword", pw, "loginEmailOtp", eo, "loginSmsOtp", so, "selfRegistration", reg, "smsEnabled", sms);
    }

    /** Platform-wide notification providers and 7-day delivery counts (all societies, no message content). */
    @GetMapping("/notifications")
    public Map<String, Object> notifications() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("emailReady", notify.emailReady());
        out.put("smsReady", notify.smsReady());
        out.put("smsProvider", notify.smsProvider());
        out.put("devLog", notify.devLog());
        out.put("counts", tx.execute(st -> {
            jdbc.sql("select set_config('app.notify_worker', 'on', true)").query(String.class).single();
            return jdbc.sql("""
                    select coalesce(s.name, 'Platform (OTP / account)') as society, o.channel, o.status, count(*) as n
                    from notification_outbox o left join societies s on s.id = o.society_id
                    where o.created_at > now() - interval '7 days' group by 1, 2, 3 order by 1, 2, 3""").query().listOfRows();
        }));
        return out;
    }

    private static String blank(String s, String dflt) { return s == null || s.isBlank() ? dflt : s.trim(); }

    static LocalDate currentFyStart() {
        LocalDate t = LocalDate.now();
        int year = t.getMonthValue() >= 4 ? t.getYear() : t.getYear() - 1;
        return LocalDate.of(year, 4, 1);
    }

    static String randomPassword() {
        SecureRandom r = new SecureRandom();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append(PASSWORD_CHARS.charAt(r.nextInt(PASSWORD_CHARS.length())));
        return sb.append("#7").toString();
    }
}
