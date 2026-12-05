package com.saikutir.erp.auth;

import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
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

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;
    private final JwtService jwt;

    public AuthController(JdbcClient jdbc, PasswordEncoder encoder, JwtService jwt) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.jwt = jwt;
    }

    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest req) {
        var user = jdbc.sql("""
                select id, full_name, email, password_hash, is_platform_admin, is_active
                from users where lower(email) = lower(:email)
                """).param("email", req.email().trim()).query().listOfRows().stream().findFirst();
        // Same message for unknown user and wrong password: do not reveal which accounts exist.
        if (user.isEmpty() || !(Boolean) user.get().get("is_active")
                || !encoder.matches(req.password(), (String) user.get().get("password_hash"))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email or password");
        }
        long id = ((Number) user.get().get("id")).longValue();
        boolean pa = (Boolean) user.get().get("is_platform_admin");
        jdbc.sql("update users set last_login_at = now() where id = :id").param("id", id).update();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", jwt.issue(id, pa, null));
        out.put("user", Map.of("id", id, "name", user.get().get("full_name"),
                "email", user.get().get("email"), "platformAdmin", pa));
        out.put("societies", societiesOf(id));
        return out;
    }

    /** Switching society always re-checks membership and issues a fresh society-scoped token. */
    @PostMapping("/select-society")
    public Map<String, Object> selectSociety(@Valid @RequestBody SelectSocietyRequest req) {
        AuthUser me = CurrentUser.get();
        var row = jdbc.sql("""
                select s.id, s.name, s.brand_color, s.society_type, su.role from society_users su join societies s on s.id = su.society_id
                where su.user_id = :u and su.society_id = :s and su.is_active and s.status = 'ACTIVE'
                """).param("u", me.userId()).param("s", req.societyId()).query().listOfRows().stream().findFirst();
        if (row.isEmpty()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "No access to this society");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", jwt.issue(me.userId(), me.platformAdmin(), req.societyId()));
        out.put("society", Map.of("id", row.get().get("id"), "name", row.get().get("name"),
                "brandColor", row.get().get("brand_color"), "societyType", row.get().get("society_type")));
        out.put("role", row.get().get("role"));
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

    private List<Map<String, Object>> societiesOf(long userId) {
        return jdbc.sql("""
                select s.id, s.name, s.brand_color, s.society_type, su.role from society_users su join societies s on s.id = su.society_id
                where su.user_id = :u and su.is_active and s.status = 'ACTIVE' order by s.name
                """).param("u", userId).query().listOfRows();
    }
}
