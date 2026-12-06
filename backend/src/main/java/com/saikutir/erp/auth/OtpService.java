package com.saikutir.erp.auth;

import com.saikutir.erp.notify.NotificationService;
import com.saikutir.erp.notify.NotificationTemplates;
import com.saikutir.erp.security.RateLimiter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Map;

/**
 * Issues and checks 6-digit one-time codes for sign-in, registration and password reset.
 * <ul>
 *   <li>Only an HMAC-SHA256 of the code (keyed with a server secret) is stored; codes expire after 10 minutes.</li>
 *   <li>A code allows 5 wrong tries; asking for a new code cancels the old one.</li>
 *   <li>Resend throttling: 1 per 60 seconds and 5 per hour per destination, 20 per hour per IP address.</li>
 * </ul>
 */
@Service
public class OtpService {

    static final Duration TTL = Duration.ofMinutes(10);
    private static final SecureRandom RANDOM = new SecureRandom();

    private final JdbcClient jdbc;
    private final NotificationService notify;
    private final RateLimiter limiter;
    private final byte[] pepper;

    public OtpService(JdbcClient jdbc, NotificationService notify, RateLimiter limiter,
                      @Value("${app.otp.secret:${app.jwt.secret}}") String secret) {
        this.jdbc = jdbc;
        this.notify = notify;
        this.limiter = limiter;
        this.pepper = ("otp:" + secret).getBytes(StandardCharsets.UTF_8);
    }

    /** Creates a challenge and queues the code. Throttled; callers should answer the client the same way either way. */
    @Transactional
    public void issue(String purpose, String channel, String destination, Long userId, String ip) {
        limiter.check("otp-ip:" + ip, 20, Duration.ofHours(1), "Too many code requests from this network. Try again later.");
        limiter.check("otp-dest-min:" + purpose + ":" + destination, 1, Duration.ofSeconds(60), "Please wait a minute before asking for another code.");
        limiter.check("otp-dest-hour:" + purpose + ":" + destination, 5, Duration.ofHours(1), "Too many codes requested. Try again in an hour.");
        String code = String.format("%06d", RANDOM.nextInt(1_000_000));
        jdbc.sql("update otp_challenges set consumed_at = now() where destination = :d and purpose = :p and consumed_at is null")
            .param("d", destination).param("p", purpose).update();
        jdbc.sql("""
                insert into otp_challenges (purpose, channel, destination, user_id, code_hash, expires_at, request_ip)
                values (:p, :c, :d, cast(:u as bigint), :h, now() + cast(:ttl as interval), :ip)
                """).param("p", purpose).param("c", channel).param("d", destination).param("u", userId)
            .param("h", hash(purpose, destination, code)).param("ttl", TTL.toMinutes() + " minutes").param("ip", ip).update();
        if ("SMS".equals(channel)) notify.sms(destination, NotificationTemplates.otpSms(code, purpose), "OTP", "otp", null);
        else notify.email(destination, NotificationTemplates.otpEmailSubject(purpose), NotificationTemplates.otpEmailBody(code, purpose), "OTP", "otp", null);
    }

    /**
     * Checks a code. Wrong tries are counted even when the caller's transaction later fails.
     * @return the challenge's user id (0 when the challenge has no user, e.g. registration), or null when invalid.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW, noRollbackFor = RuntimeException.class)
    public Long verify(String purpose, String destination, String code) {
        if (code == null || !code.trim().matches("\\d{6}")) return null;
        var row = jdbc.sql("""
                select id, user_id, code_hash, attempts, max_attempts from otp_challenges
                where destination = :d and purpose = :p and consumed_at is null and expires_at > now()
                order by id desc limit 1 for update
                """).param("d", destination).param("p", purpose).query().listOfRows().stream().findFirst();
        if (row.isEmpty()) return null;
        Map<String, Object> r = row.get();
        long id = ((Number) r.get("id")).longValue();
        int attempts = ((Number) r.get("attempts")).intValue() + 1, max = ((Number) r.get("max_attempts")).intValue();
        boolean ok = MessageDigest.isEqual(hash(purpose, destination, code.trim()).getBytes(StandardCharsets.UTF_8),
                ((String) r.get("code_hash")).getBytes(StandardCharsets.UTF_8));
        jdbc.sql("update otp_challenges set attempts = :a, consumed_at = case when :done then now() end where id = :id")
            .param("a", attempts).param("done", ok || attempts >= max).param("id", id).update();
        if (!ok) return null;
        return r.get("user_id") == null ? 0L : ((Number) r.get("user_id")).longValue();
    }

    private String hash(String purpose, String destination, String code) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(pepper, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((purpose + "|" + destination + "|" + code).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
