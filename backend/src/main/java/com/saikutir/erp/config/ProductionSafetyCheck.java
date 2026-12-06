package com.saikutir.erp.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * Refuses to run in production (APP_PRODUCTION=true) with development defaults: the sample JWT secret, demo seed
 * passwords, the dev notification log, or a localhost CORS origin. In development it only prints warnings.
 */
@Component
public class ProductionSafetyCheck {

    private static final Logger log = LoggerFactory.getLogger(ProductionSafetyCheck.class);

    @Value("${app.production:false}") boolean production;
    @Value("${app.jwt.secret}") String jwtSecret;
    @Value("${app.otp.secret}") String otpSecret;
    @Value("${app.seed.enabled:false}") boolean seed;
    @Value("${app.seed.platform-admin-password:}") String seedPassword;
    @Value("${app.notify.dev-log:false}") boolean devLog;
    @Value("${app.cors.allowed-origins}") String cors;
    @Value("${spring.datasource.password:}") String dbPassword;

    @EventListener(ApplicationReadyEvent.class)
    public void check() {
        List<String> problems = new ArrayList<>();
        if (jwtSecret.contains("dev-only") || jwtSecret.length() < 48) problems.add("JWT_SECRET is the development value or shorter than 48 characters");
        if (otpSecret.contains("dev-only")) problems.add("OTP_SECRET is the development value");
        if (seed && "ChangeMe@123".equals(seedPassword)) problems.add("SEED_ENABLED with the default platform admin password");
        if (devLog) problems.add("NOTIFY_DEV_LOG is on (one-time codes would be written to the log)");
        if (cors.contains("localhost") || cors.contains("*")) problems.add("CORS_ORIGINS allows localhost or *");
        if (dbPassword.endsWith("_dev_pw")) problems.add("database password is the development value");
        if (problems.isEmpty()) return;
        if (production) throw new IllegalStateException("Unsafe production configuration: " + String.join("; ", problems));
        problems.forEach(p -> log.warn("Development default in use (refused when APP_PRODUCTION=true): {}", p));
    }
}
