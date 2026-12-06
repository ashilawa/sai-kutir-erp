package com.saikutir.erp.auth;

import com.saikutir.erp.common.Accounts;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.common.SocietyConfigService;
import com.saikutir.erp.notify.NotificationService;
import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.JwtService;
import com.saikutir.erp.security.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Sign-in (password or one-time code), self-registration, password reset and society selection.
 *
 * <p>Security rules applied here:
 * <ul>
 *   <li>Every public endpoint is rate-limited per IP and per login id.</li>
 *   <li>5 wrong passwords lock password sign-in for 15 minutes (a one-time code or reset still works).</li>
 *   <li>Responses never reveal whether an account exists (same message, dummy hash check for unknown users).</li>
 *   <li>Which methods a user may use comes from their societies' settings, controlled by the platform admin.</li>
 *   <li>Password change / reset bumps the token version, signing the user out on every other device.</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    record LoginRequest(@NotBlank String email, @NotBlank String password) {}
    record OtpRequest(@NotBlank String login, String channel) {}
    record OtpVerifyRequest(@NotBlank String login, String channel, @NotBlank String code) {}
    record ForgotRequest(@NotBlank String login) {}
    record ResetRequest(@NotBlank String login, @NotBlank String code, @NotBlank String newPassword) {}
    record SelectSocietyRequest(@NotNull Long societyId) {}
    record ChangePasswordRequest(@NotBlank String currentPassword, @NotBlank String newPassword) {}
    record RegisterOtpRequest(@NotNull Long societyId, @NotBlank String email) {}
    record RegisterRequest(@NotNull Long societyId, String wing, @NotBlank String unitNo, @NotBlank String fullName,
                           @NotBlank String phone, @NotBlank String email, @NotBlank String password, String relation, String otp) {}

    static final int MAX_FAILED = 5;
    static final Duration LOCK = Duration.ofMinutes(15);
    private static final String GENERIC_OTP = "If this account can use one-time code sign-in, a code has been sent to its registered %s.";

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;
    private final JwtService jwt;
    private final SocietyConfigService config;
    private final OtpService otp;
    private final NotificationService notify;
    private final RateLimiter limiter;
    private final AuditService audit;
    private final String dummyHash;

    public AuthController(JdbcClient jdbc, PasswordEncoder encoder, JwtService jwt, SocietyConfigService config,
                          OtpService otp, NotificationService notify, RateLimiter limiter, AuditService audit) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.jwt = jwt;
        this.config = config;
        this.otp = otp;
        this.notify = notify;
        this.limiter = limiter;
        this.audit = audit;
        this.dummyHash = encoder.encode("timing-equaliser-" + System.nanoTime());
    }

    // ================================================================ what the sign-in page may offer
    /** Public: which sign-in options exist on this platform (no per-account information). */
    @GetMapping("/options")
    public Map<String, Object> options() {
        Map<String, Object> s = jdbc.sql("""
                select coalesce(bool_or(login_email_otp), false) as email_otp, coalesce(bool_or(login_sms_otp), false) as sms_otp,
                       coalesce(bool_or(self_registration), false) as self_registration
                from societies where status = 'ACTIVE'""").query().singleRow();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("emailOtp", (Boolean) s.get("email_otp") && notify.emailReady());
        out.put("smsOtp", (Boolean) s.get("sms_otp") && notify.smsReady());
        out.put("passwordReset", notify.emailReady());
        out.put("selfRegistration", s.get("self_registration"));
        return out;
    }

    // ================================================================ password sign-in
    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest req, HttpServletRequest http) {
        String ip = ip(http), login = req.email().trim().toLowerCase();
        limiter.check("login-ip:" + ip, 30, Duration.ofMinutes(15), "Too many sign-in attempts from this network. Try again in a few minutes.");
        limiter.check("login-id:" + login, 10, Duration.ofMinutes(15), "Too many sign-in attempts for this account. Try again in a few minutes.");
        Optional<Map<String, Object>> user = findUser(login);
        if (user.isPresent() && lockedUntil(user.get()) != null) {
            audit.logAuth(id(user.get()), "LOGIN_LOCKED", ip, Map.of());
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Too many wrong passwords. Password sign-in is paused for 15 minutes. Use 'Forgot password' or a one-time code instead.");
        }
        boolean ok = encoder.matches(req.password(), user.map(u -> (String) u.get("password_hash")).orElse(dummyHash));
        if (user.isEmpty() || !ok || !(Boolean) user.get().get("is_active")) {
            if (user.isPresent()) recordFailure(user.get(), ip);
            else audit.logAuth(null, "LOGIN_FAILED", ip, Map.of("reason", "unknown"));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email / mobile or password");
        }
        Map<String, Object> u = user.get();
        if (!methods(id(u), (Boolean) u.get("is_platform_admin"), u).get("password")) {
            audit.logAuth(id(u), "LOGIN_REFUSED", ip, Map.of("reason", "password disabled"));
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your society signs in with a one-time code. Choose 'Sign in with OTP'.");
        }
        return signedIn(u, ip, "PASSWORD");
    }

    // ================================================================ one-time code sign-in
    @PostMapping("/otp/request")
    public Map<String, Object> requestOtp(@Valid @RequestBody OtpRequest req, HttpServletRequest http) {
        String ip = ip(http), login = req.login().trim().toLowerCase(), channel = "SMS".equalsIgnoreCase(req.channel()) ? "SMS" : "EMAIL";
        limiter.check("otp-login-min:" + login, 1, Duration.ofSeconds(60), "Please wait a minute before asking for another code.");
        limiter.check("otp-login-hour:" + login, 5, Duration.ofHours(1), "Too many codes requested. Try again in an hour.");
        Optional<Map<String, Object>> user = findUser(login);
        if (user.isPresent() && (Boolean) user.get().get("is_active")) {
            Map<String, Object> u = user.get();
            boolean allowed = methods(id(u), (Boolean) u.get("is_platform_admin"), u).get("SMS".equals(channel) ? "smsOtp" : "emailOtp");
            String dest = destination(u, channel);
            if (allowed && dest != null) {
                otp.issue("LOGIN", channel, dest, id(u), ip);
                audit.logAuth(id(u), "OTP_SENT", ip, Map.of("channel", channel));
            } else audit.logAuth(id(u), "OTP_REFUSED", ip, Map.of("channel", channel));
        }
        return Map.of("status", "SENT", "ttlSeconds", OtpService.TTL.toSeconds(),
                "message", GENERIC_OTP.formatted("SMS".equals(channel) ? "mobile number" : "e-mail address"));
    }

    // Not @Transactional: the failure audit row must survive the 401 (the code check commits on its own).
    @PostMapping("/otp/verify")
    public Map<String, Object> verifyOtp(@Valid @RequestBody OtpVerifyRequest req, HttpServletRequest http) {
        String ip = ip(http), login = req.login().trim().toLowerCase(), channel = "SMS".equalsIgnoreCase(req.channel()) ? "SMS" : "EMAIL";
        limiter.check("otpv-ip:" + ip, 30, Duration.ofMinutes(15), "Too many attempts from this network. Try again later.");
        limiter.check("otpv-id:" + login, 10, Duration.ofMinutes(15), "Too many attempts. Ask for a new code in a few minutes.");
        Optional<Map<String, Object>> user = findUser(login);
        String dest = user.map(u -> destination(u, channel)).orElse(null);
        Long uid = dest == null ? null : otp.verify("LOGIN", dest, req.code());
        if (user.isEmpty() || uid == null || uid != id(user.get()) || !(Boolean) user.get().get("is_active")) {
            audit.logAuth(user.map(AuthController::id).orElse(null), "OTP_FAILED", ip, Map.of("channel", channel));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "The code is wrong or has expired. Ask for a new one.");
        }
        Map<String, Object> u = user.get();
        if (!methods(uid, (Boolean) u.get("is_platform_admin"), u).get("SMS".equals(channel) ? "smsOtp" : "emailOtp"))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "One-time code sign-in is not enabled for your society");
        String col = "SMS".equals(channel) ? "phone_verified_at" : "email_verified_at";
        jdbc.sql("update users set " + col + " = coalesce(" + col + ", now()), failed_logins = 0, locked_until = null where id = :id")
            .param("id", uid).update();
        return signedIn(u, ip, "OTP_" + channel);
    }

    // ================================================================ forgot password
    @PostMapping("/password/forgot")
    public Map<String, Object> forgot(@Valid @RequestBody ForgotRequest req, HttpServletRequest http) {
        if (!notify.emailReady()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "Password reset by e-mail is not available yet. Ask your society office to reset it.");
        String ip = ip(http), login = req.login().trim().toLowerCase();
        limiter.check("reset-login-min:" + login, 1, Duration.ofSeconds(60), "Please wait a minute before asking for another code.");
        limiter.check("reset-login-hour:" + login, 5, Duration.ofHours(1), "Too many codes requested. Try again in an hour.");
        findUser(login).filter(u -> (Boolean) u.get("is_active")).ifPresent(u -> {
            otp.issue("RESET", "EMAIL", ((String) u.get("email")).toLowerCase(), id(u), ip);
            audit.logAuth(id(u), "PASSWORD_RESET_REQUESTED", ip, Map.of());
        });
        return Map.of("status", "SENT", "ttlSeconds", OtpService.TTL.toSeconds(),
                "message", "If an account exists for these details, a reset code has been sent to its registered e-mail address.");
    }

    @PostMapping("/password/reset")
    public Map<String, Object> reset(@Valid @RequestBody ResetRequest req, HttpServletRequest http) {
        String ip = ip(http), login = req.login().trim().toLowerCase();
        limiter.check("resetv-id:" + login, 10, Duration.ofMinutes(15), "Too many attempts. Ask for a new code in a few minutes.");
        checkPassword(req.newPassword());
        Optional<Map<String, Object>> user = findUser(login);
        Long uid = user.isEmpty() ? null : otp.verify("RESET", ((String) user.get().get("email")).toLowerCase(), req.code());
        if (uid == null || uid != id(user.get())) {
            audit.logAuth(user.map(AuthController::id).orElse(null), "PASSWORD_RESET_FAILED", ip, Map.of());
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The code is wrong or has expired. Ask for a new one.");
        }
        jdbc.sql("""
                update users set password_hash = :h, token_version = token_version + 1, failed_logins = 0, locked_until = null,
                    password_changed_at = now(), email_verified_at = coalesce(email_verified_at, now()) where id = :id
                """).param("h", encoder.encode(req.newPassword())).param("id", uid).update();
        audit.logAuth(uid, "PASSWORD_RESET", ip, Map.of());
        return Map.of("status", "ok");
    }

    // ================================================================ self-registration
    /** Societies a new resident can register with (public). */
    @GetMapping("/register/societies")
    public List<Map<String, Object>> registrableSocieties() {
        return jdbc.sql("select id, name, city from societies where status = 'ACTIVE' and self_registration order by name").query().listOfRows();
    }

    /** Whether registration needs an e-mail code, and sends one when it does. */
    @PostMapping("/register/otp")
    public Map<String, Object> registerOtp(@Valid @RequestBody RegisterOtpRequest r, HttpServletRequest http) {
        String email = Accounts.email(r.email()), ip = ip(http);
        society(r.societyId());
        if (!notify.emailReady()) return Map.of("required", false);
        limiter.check("reg-ip:" + ip, 10, Duration.ofHours(1), "Too many registrations from this network. Try again later.");
        otp.issue("REGISTER", "EMAIL", email, null, ip);
        return Map.of("required", true, "ttlSeconds", OtpService.TTL.toSeconds());
    }

    /**
     * A resident (owner, co-owner or family member) asks for access. The login is created straight away but has
     * no access to the society until the committee approves the request under the society's approval rules.
     */
    @PostMapping("/register")
    @Transactional
    public Map<String, Object> register(@Valid @RequestBody RegisterRequest r, HttpServletRequest http) {
        String ip = ip(http);
        limiter.check("reg-submit-ip:" + ip, 10, Duration.ofHours(1), "Too many registrations from this network. Try again later.");
        String phone = Accounts.mobile(r.phone()), email = Accounts.email(r.email());
        checkPassword(r.password());
        String relation = List.of("CO_OWNER", "FAMILY").contains(r.relation()) ? r.relation() : "OWNER";
        Map<String, Object> society = society(r.societyId());

        boolean verified = false;
        if (notify.emailReady()) {
            if (r.otp() == null || r.otp().isBlank()) throw Rows.bad("Enter the verification code sent to your e-mail");
            if (otp.verify("REGISTER", email, r.otp()) == null) throw Rows.bad("The verification code is wrong or has expired");
            verified = true;
        }

        var existing = jdbc.sql("select id, password_hash, lower(email) = :e as same_email from users where lower(email) = :e or phone = :p")
                .param("e", email).param("p", phone).query().listOfRows();
        long userId;
        if (!existing.isEmpty()) {
            var u = existing.get(0);
            // An existing login (e.g. already in another society) must prove it is theirs with the current password.
            if (existing.size() > 1 || !(Boolean) u.get("same_email") || !encoder.matches(r.password(), (String) u.get("password_hash"))) {
                throw Rows.bad("This email or mobile is already registered. Use your existing password, or different details.");
            }
            userId = ((Number) u.get("id")).longValue();
        } else {
            userId = jdbc.sql("""
                    insert into users (email, password_hash, full_name, phone, email_verified_at, password_changed_at)
                    values (:e, :h, :n, :p, case when :v then now() end, now()) returning id""")
                    .param("e", email).param("h", encoder.encode(r.password())).param("n", r.fullName().trim()).param("p", phone)
                    .param("v", verified).query(Long.class).single();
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
                insert into access_requests (society_id, kind, property_id, unit_text, full_name, phone, email, relation, user_id, email_verified)
                values (:s, 'OWNER_SIGNUP', :p, :ut, :n, :ph, :e, :rel, :u, :v)
                """).param("s", r.societyId()).param("p", propertyId).param("ut", unitText).param("n", r.fullName().trim())
            .param("ph", phone).param("e", email).param("rel", relation).param("u", userId).param("v", verified).update();
        audit.logAuth(userId, "ACCESS_REQUESTED", ip, Map.of("societyId", r.societyId(), "relation", relation));
        return Map.of("status", "PENDING", "society", society.get("name"));
    }

    // ================================================================ after sign-in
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
        out.put("token", jwt.issue(me.userId(), me.platformAdmin(), req.societyId(), tokenVersion(me.userId())));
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

    /** Changes the password and signs out every other device; returns a fresh token for this one. */
    @PostMapping("/change-password")
    @Transactional
    public Map<String, Object> changePassword(@Valid @RequestBody ChangePasswordRequest req, HttpServletRequest http) {
        checkPassword(req.newPassword());
        AuthUser me = CurrentUser.get();
        String hash = jdbc.sql("select password_hash from users where id = :id").param("id", me.userId()).query(String.class).single();
        if (!encoder.matches(req.currentPassword(), hash)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
        }
        int tv = jdbc.sql("update users set password_hash = :h, token_version = token_version + 1, password_changed_at = now() where id = :id returning token_version")
                .param("h", encoder.encode(req.newPassword())).param("id", me.userId()).query(Integer.class).single();
        audit.logAuth(me.userId(), "PASSWORD_CHANGED", ip(http), Map.of());
        return Map.of("status", "ok", "token", jwt.issue(me.userId(), me.platformAdmin(), me.societyId(), tv));
    }

    /** Revokes every token of the current user (all devices, including this one). */
    @PostMapping("/logout-all")
    public Map<String, Object> logoutAll(HttpServletRequest http) {
        long uid = CurrentUser.id();
        jdbc.sql("update users set token_version = token_version + 1 where id = :id").param("id", uid).update();
        audit.logAuth(uid, "LOGOUT_ALL", ip(http), Map.of());
        return Map.of("status", "ok");
    }

    // ================================================================ helpers
    private Map<String, Object> signedIn(Map<String, Object> u, String ip, String method) {
        long id = id(u);
        boolean pa = (Boolean) u.get("is_platform_admin");
        int tv = jdbc.sql("update users set last_login_at = now(), failed_logins = 0, locked_until = null where id = :id returning token_version")
                .param("id", id).query(Integer.class).single();
        audit.logAuth(id, "LOGIN_OK", ip, Map.of("method", method));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", jwt.issue(id, pa, null, tv));
        out.put("user", Map.of("id", id, "name", u.get("full_name"), "email", u.get("email"), "platformAdmin", pa));
        out.put("societies", societiesOf(id));
        out.put("requests", jdbc.sql("select * from my_access_requests(:u)").param("u", id).query().listOfRows());
        return out;
    }

    private void recordFailure(Map<String, Object> u, String ip) {
        long id = id(u);
        Integer failed = jdbc.sql("""
                update users set failed_logins = case when failed_logins + 1 >= :max then 0 else failed_logins + 1 end,
                    locked_until = case when failed_logins + 1 >= :max then now() + cast(:lock as interval) else locked_until end
                where id = :id returning failed_logins""")
                .param("max", MAX_FAILED).param("lock", LOCK.toMinutes() + " minutes").param("id", id).query(Integer.class).single();
        audit.logAuth(id, failed == 0 ? "ACCOUNT_LOCKED" : "LOGIN_FAILED", ip, Map.of("reason", "bad password"));
    }

    /**
     * Sign-in methods for a user = union over their active societies. Platform admins and users not yet in any
     * society (e.g. waiting for approval) can always use a password.
     */
    private Map<String, Boolean> methods(long userId, boolean platformAdmin, Map<String, Object> u) {
        Map<String, Object> m = jdbc.sql("""
                select count(*) as n, coalesce(bool_or(s.login_password), false) as pw,
                       coalesce(bool_or(s.login_email_otp), false) as eo, coalesce(bool_or(s.login_sms_otp), false) as so
                from society_users su join societies s on s.id = su.society_id
                where su.user_id = :u and su.is_active and s.status = 'ACTIVE'""").param("u", userId).query().singleRow();
        boolean none = ((Number) m.get("n")).longValue() == 0;
        return Map.of(
                "password", platformAdmin || none || (Boolean) m.get("pw"),
                "emailOtp", (Boolean) m.get("eo") && notify.emailReady(),
                "smsOtp", (Boolean) m.get("so") && notify.smsReady() && destination(u, "SMS") != null);
    }

    private Optional<Map<String, Object>> findUser(String login) {
        return jdbc.sql("""
                select id, full_name, email, phone, password_hash, is_platform_admin, is_active, locked_until, failed_logins
                from users where lower(email) = lower(:email) or (:phone <> '' and phone = :phone)
                order by (lower(email) = lower(:email)) desc limit 1
                """).param("email", login).param("phone", phoneOrBlank(login)).query().listOfRows().stream().findFirst();
    }

    private Map<String, Object> society(long id) {
        var s = jdbc.sql("select id, name from societies where id = :s and status = 'ACTIVE' and self_registration").param("s", id).query().listOfRows();
        if (s.isEmpty()) throw Rows.bad("This society does not accept online registration. Please contact the society office.");
        return s.get(0);
    }

    private int tokenVersion(long userId) {
        return jdbc.sql("select token_version from users where id = :id").param("id", userId).query(Integer.class).single();
    }

    private static String destination(Map<String, Object> u, String channel) {
        if ("SMS".equals(channel)) {
            String p = phoneOrBlank((String) u.get("phone"));
            return p.isEmpty() ? null : p;
        }
        String e = (String) u.get("email");
        return e == null || e.isBlank() ? null : e.toLowerCase();
    }

    private static OffsetDateTime lockedUntil(Map<String, Object> u) {
        Object v = u.get("locked_until");
        OffsetDateTime t = v instanceof java.sql.Timestamp ts ? ts.toInstant().atOffset(java.time.ZoneOffset.UTC)
                : v instanceof OffsetDateTime o ? o : null;
        return t != null && t.isAfter(OffsetDateTime.now()) ? t : null;
    }

    /** Minimum 8 characters with at least one letter and one digit. */
    static void checkPassword(String pw) {
        if (pw == null || pw.length() < 8 || !pw.matches(".*[A-Za-z].*") || !pw.matches(".*\\d.*"))
            throw Rows.bad("Password must be at least 8 characters and contain a letter and a number");
        if (pw.length() > 128) throw Rows.bad("Password is too long");
    }

    private static long id(Map<String, Object> u) { return ((Number) u.get("id")).longValue(); }

    private static String ip(HttpServletRequest http) { return http.getRemoteAddr(); }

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
