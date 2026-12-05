package com.saikutir.erp.platform;

import com.saikutir.erp.common.Rows;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Platform administration: onboarding and managing customer societies. Platform admins only. */
@RestController
@RequestMapping("/api/platform")
public class PlatformController {

    record CreateSociety(@NotBlank String name, String registrationNo, String address, String city, String state,
                         String pincode, String email, String phone, LocalDate financialYearStart, String planCode,
                         @NotBlank String adminName, @NotBlank @Email String adminEmail, String adminPassword) {}
    record StatusUpdate(@NotBlank String status) {}

    private static final String PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;

    public PlatformController(JdbcClient jdbc, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.encoder = encoder;
    }

    @GetMapping("/plans")
    public List<Map<String, Object>> plans() {
        return jdbc.sql("select * from subscription_plans where is_active order by price_monthly").query().listOfRows();
    }

    @GetMapping("/societies")
    public List<Map<String, Object>> societies() {
        return jdbc.sql("""
                select s.id, s.name, s.city, s.status, s.created_at, p.name as plan,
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
                insert into societies (name, registration_no, address, city, state, pincode, email, phone)
                values (:name, :reg, :addr, :city, :state, :pin, :email, :phone) returning id
                """)
            .param("name", req.name().trim()).param("reg", req.registrationNo()).param("addr", req.address())
            .param("city", req.city()).param("state", req.state()).param("pin", req.pincode())
            .param("email", req.email()).param("phone", req.phone())
            .query(Long.class).single();

        LocalDate fy = req.financialYearStart() != null ? req.financialYearStart() : currentFyStart();
        jdbc.sql("select seed_society_defaults(:s, :fy)").param("s", societyId).param("fy", fy).query(Long.class).single();

        long planId = jdbc.sql("select id from subscription_plans where code = :c")
                .param("c", req.planCode() == null ? "TRIAL" : req.planCode()).query(Long.class).optional()
                .orElseThrow(() -> Rows.bad("Unknown plan"));
        jdbc.sql("insert into society_subscriptions (society_id, plan_id, starts_on, status) values (:s, :p, current_date, 'ACTIVE')")
                .param("s", societyId).param("p", planId).update();

        String tempPassword = null;
        var existing = jdbc.sql("select id from users where lower(email) = lower(:e)")
                .param("e", req.adminEmail().trim()).query(Long.class).optional();
        long userId;
        if (existing.isPresent()) {
            userId = existing.get();                       // an existing person (e.g. an accountant) gets a new society
        } else {
            tempPassword = req.adminPassword() != null && !req.adminPassword().isBlank() ? req.adminPassword() : randomPassword();
            userId = jdbc.sql("insert into users (email, password_hash, full_name) values (:e, :h, :n) returning id")
                .param("e", req.adminEmail().trim()).param("h", encoder.encode(tempPassword)).param("n", req.adminName())
                .query(Long.class).single();
        }
        jdbc.sql("insert into society_users (society_id, user_id, role) values (:s, :u, 'CHAIRMAN')")
                .param("s", societyId).param("u", userId).update();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("societyId", societyId);
        out.put("adminEmail", req.adminEmail());
        out.put("temporaryPassword", tempPassword);        // shown once; null when the person already had a login
        return out;
    }

    @PutMapping("/societies/{id}/status")
    public Map<String, Object> setStatus(@PathVariable long id, @Valid @RequestBody StatusUpdate req) {
        if (!List.of("ACTIVE", "SUSPENDED", "CLOSED").contains(req.status())) throw Rows.bad("Invalid status");
        int n = jdbc.sql("update societies set status = :st where id = :id").param("st", req.status()).param("id", id).update();
        if (n == 0) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Society not found");
        return Map.of("id", id, "status", req.status());
    }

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
