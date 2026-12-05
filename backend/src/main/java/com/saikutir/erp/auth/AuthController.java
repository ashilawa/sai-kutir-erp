package com.saikutir.erp.auth;

import com.saikutir.erp.common.Accounts;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.common.SocietyConfigService;
import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    record LoginRequest(@NotBlank String email, @NotBlank String password) {}
    record SelectSocietyRequest(@NotNull Long societyId) {}
    record ChangePasswordRequest(@NotBlank String currentPassword, @NotBlank String newPassword) {}
    record RegisterRequest(@NotNull Long societyId, String wing, @NotBlank String unitNo, @NotBlank String fullName,
                           @NotBlank String phone, @NotBlank String email, @NotBlank String password, String relation) {}

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;
    private final JwtService jwt;
    private final Accounts accounts;
    private final SocietyConfigService config;

    public AuthController(JdbcClient jdbc, PasswordEncoder encoder, JwtService jwt, Accounts accounts, SocietyConfigService config) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.jwt = jwt;
        this.accounts = accounts;
        this.config = config;
    }

    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest req) {
        var user = jdbc.sql("""
                select id, full_name, email, password_hash, is_platform_admin, is_active
                from users where lower(email) = lower(:email) or (:phone <> '' and phone = :phone)
                order by (lower(email) = lower(:email)) desc limit 1
                """).param("email", req.email().trim()).param("phone", phoneOrBlank(req.email()))
                .query().listOfRows().stream().findFirst();
        // Same message for unknown user and wrong password: do not reveal which accounts exist.
        if (user.isEmpty() || !(Boolean) user.get().get("is_active")
                || !encoder.matches(req.password(), (String) user.get().get("password_hash"))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email / mobile or password");
        }
        long id = ((Number) user.get().get("id")).longValue();
        boolean pa = (Boolean) user.get().get("is_platform_admin");
        jdbc.sql("update users set last_login_at = now() where id = :id").param("id", id).update();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", jwt.issue(id, pa, null));
        out.put("user", Map.of("id", id, "name", user.get().get("full_name"),
                "email", user.get().get("email"), "platformAdmin", pa));
        out.put("societies", societiesOf(id));
        out.put("requests", jdbc.sql("select * from my_access_requests(:u)").param("u", id).query().listOfRows());
        return out;
    }

    // ---------------------------------------------------------------- self-registration
    /** Societies a new owner can register with (public). */
    @GetMapping("/register/societies")
    public List<Map<String, Object>> registrableSocieties() {
        return jdbc.sql("select id, name, city from societies where status = 'ACTIVE' order by name").query().listOfRows();
    }

    /**
     * An owner / co-owner registers on the portal. The login is created straight away, but it gets access to the
     * society only after the committee approves the request (Settings -> Users & approvals).
     */
    @PostMapping("/register")
    @Transactional
    public Map<String, Object> register(@Valid @RequestBody RegisterRequest r) {
        String phone = Accounts.mobile(r.phone()), email = Accounts.email(r.email());
        if (r.password().length() < 8) throw Rows.bad("Password must be at least 8 characters");
        String relation = "CO_OWNER".equals(r.relation()) ? "CO_OWNER" : "OWNER";
        var society = jdbc.sql("select id, name from societies where id = :s and status = 'ACTIVE'").param("s", r.societyId()).query().listOfRows();
        if (society.isEmpty()) throw Rows.bad("Society not found");

        var existing = jdbc.sql("select id, password_hash, lower(email) = :e as same_email from users where lower(email) = :e or phone = :p")
                .param("e", email).param("p", phone).query().listOfRows();
        long userId;
        if (!existing.isEmpty()) {
            var u = existing.get(0);
            if (existing.size() > 1 || !(Boolean) u.get("same_email") || !encoder.matches(r.password(), (String) u.get("password_hash"))) {
                throw Rows.bad("This email or mobile is already registered. Sign in with your existing password, or use different details.");
            }
            userId = ((Number) u.get("id")).longValue();
        } else {
            userId = jdbc.sql("insert into users (email, password_hash, full_name, phone) values (:e, :h, :n, :p) returning id")
                    .param("e", email).param("h", encoder.encode(r.password())).param("n", r.fullName().trim()).param("p", phone)
                    .query(Long.class).single();
        }
        config.useSociety(r.societyId());
        List<Long> matches = jdbc.sql("""
                select id from properties where society_id = :s and lower(unit_no) = lower(:u)
                  and (cast(:w as text) is null or lower(coalesce(wing, '')) = lower(:w)) and status = 'ACTIVE'
                order by id limit 2
                """).param("s", r.societyId()).param("u", r.unitNo().trim()).param("w", r.wing() == null || r.wing().isBlank() ? null : r.wing().trim())
                .query(Long.class).list();
        Long propertyId = matches.size() == 1 ? matches.get(0) : null;   // committee picks the unit when not found / ambiguous
        boolean dup = jdbc.sql("select count(*) from access_requests where society_id = :s and user_id = :u and status = 'PENDING'")
                .param("s", r.societyId()).param("u", userId).query(Long.class).single() > 0;
        if (dup) throw Rows.bad("You already have a request waiting for approval in this society");
        String unitText = (r.wing() == null || r.wing().isBlank() ? "" : r.wing().trim() + "-") + r.unitNo().trim();
        jdbc.sql("""
                insert into access_requests (society_id, kind, property_id, unit_text, full_name, phone, email, relation, user_id)
                values (:s, 'OWNER_SIGNUP', :p, :ut, :n, :ph, :e, :rel, :u)
                """).param("s", r.societyId()).param("p", propertyId).param("ut", unitText).param("n", r.fullName().trim())
            .param("ph", phone).param("e", email).param("rel", relation).param("u", userId).update();
        return Map.of("status", "PENDING", "society", society.get(0).get("name"));
    }

    /** Switching society always re-checks membership and issues a fresh society-scoped token. */
    @PostMapping("/select-society")
    public Map<String, Object> selectSociety(@Valid @RequestBody SelectSocietyRequest req) {
        AuthUser me = CurrentUser.get();
        var row = jdbc.sql("""
                select s.id, s.name, s.brand_color, s.society_type, su.role, su.designation,
                       case when s.logo_data is not null then extract(epoch from s.logo_updated_at)::bigint end as logo_version,
                       exists (select 1 from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                               where m.society_id = s.id and m.user_id = su.user_id) as has_units
                from society_users su join societies s on s.id = su.society_id
                where su.user_id = :u and su.society_id = :s and su.is_active and s.status = 'ACTIVE'
                """).param("u", me.userId()).param("s", req.societyId()).query().listOfRows().stream().findFirst();
        if (row.isEmpty()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "No access to this society");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", jwt.issue(me.userId(), me.platformAdmin(), req.societyId()));
        Map<String, Object> soc = new LinkedHashMap<>();
        soc.put("id", row.get().get("id"));
        soc.put("name", row.get().get("name"));
        soc.put("brandColor", row.get().get("brand_color"));
        soc.put("societyType", row.get().get("society_type"));
        soc.put("logoVersion", row.get().get("logo_version"));
        out.put("society", soc);
        out.put("role", row.get().get("role"));
        out.put("designation", row.get().get("designation"));
        out.put("hasUnits", row.get().get("has_units"));
        return out;
    }

    @GetMapping("/me")
    public Map<String, Object> me() {
        AuthUser me = CurrentUser.get();
        var u = jdbc.sql("select id, full_name, email from users where id = :id")
                .param("id", me.userId()).query().singleRow();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", Map.of("id", u.get("id"), "name", u.get("full_name"), "email", u.get("email"),
                "platformAdmin", me.platformAdmin()));
        out.put("societyId", me.societyId());
        out.put("role", me.role());
        out.put("societies", societiesOf(me.userId()));
        return out;
    }

    @PostMapping("/change-password")
    public Map<String, String> changePassword(@Valid @RequestBody ChangePasswordRequest req) {
        if (req.newPassword().length() < 8) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "New password must be at least 8 characters");
        }
        long id = CurrentUser.id();
        String hash = jdbc.sql("select password_hash from users where id = :id").param("id", id).query(String.class).single();
        if (!encoder.matches(req.currentPassword(), hash)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
        }
        jdbc.sql("update users set password_hash = :h where id = :id")
                .param("h", encoder.encode(req.newPassword())).param("id", id).update();
        return Map.of("status", "ok");
    }

    private static String phoneOrBlank(String login) {
        String d = login == null ? "" : login.replaceAll("\\D", "");
        if (login != null && login.contains("@")) return "";
        return d.length() >= 10 ? d.substring(d.length() - 10) : "";
    }

    private List<Map<String, Object>> societiesOf(long userId) {
        return jdbc.sql("""
                select s.id, s.name, s.brand_color, s.society_type, su.role from society_users su join societies s on s.id = su.society_id
                where su.user_id = :u and su.is_active and s.status = 'ACTIVE' order by s.name
                """).param("u", userId).query().listOfRows();
    }
}
