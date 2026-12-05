package com.saikutir.erp.config;

import com.saikutir.erp.common.SocietyConfigService;
import org.springframework.transaction.support.TransactionTemplate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.time.LocalDate;

/**
 * First-run seeding: one platform admin and the first customer (Sai Kutir CHS) with its Chairman login.
 * Runs only when those rows do not exist. Change the default passwords immediately (or disable with SEED_ENABLED=false).
 */
@Component
public class DevDataInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DevDataInitializer.class);

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;
    private final SocietyConfigService config;
    private final TransactionTemplate tx;
    private final boolean enabled;
    private final String adminEmail, adminPassword, chairmanEmail, chairmanPassword;
    private final boolean demoSociety;

    public DevDataInitializer(JdbcClient jdbc, PasswordEncoder encoder, SocietyConfigService config, TransactionTemplate tx,
                              @Value("${app.seed.enabled}") boolean enabled,
                              @Value("${app.seed.platform-admin-email}") String adminEmail,
                              @Value("${app.seed.platform-admin-password}") String adminPassword,
                              @Value("${app.seed.demo-society}") boolean demoSociety,
                              @Value("${app.seed.demo-chairman-email}") String chairmanEmail,
                              @Value("${app.seed.demo-chairman-password}") String chairmanPassword) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.config = config;
        this.tx = tx;
        this.enabled = enabled;
        this.adminEmail = adminEmail;
        this.adminPassword = adminPassword;
        this.demoSociety = demoSociety;
        this.chairmanEmail = chairmanEmail;
        this.chairmanPassword = chairmanPassword;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (!enabled) return;

        boolean hasAdmin = jdbc.sql("select exists(select 1 from users where is_platform_admin)").query(Boolean.class).single();
        if (!hasAdmin) {
            jdbc.sql("insert into users (email, password_hash, full_name, is_platform_admin) values (:e, :h, 'Platform Admin', true)")
                .param("e", adminEmail).param("h", encoder.encode(adminPassword)).update();
            log.warn("Created platform admin {} — change the password.", adminEmail);
        }

        boolean hasSociety = jdbc.sql("select exists(select 1 from societies)").query(Boolean.class).single();
        if (demoSociety && !hasSociety) {
            long sid = jdbc.sql("""
                    insert into societies (name, society_type, city, state, brand_color)
                    values ('Sai Kutir CHS', 'Mixed (residential + commercial)', 'Navi Mumbai', 'Maharashtra', '#3949ab') returning id
                    """).query(Long.class).single();
            LocalDate t = LocalDate.now();
            LocalDate fy = LocalDate.of(t.getMonthValue() >= 4 ? t.getYear() : t.getYear() - 1, 4, 1);
            jdbc.sql("select seed_society_defaults(:s, :fy)").param("s", sid).param("fy", fy).query(Long.class).single();
            jdbc.sql("select seed_society_extras(:s)").param("s", sid).query().singleRow();
            tx.executeWithoutResult(st -> {
                config.useSociety(sid);
                jdbc.sql("update society_settings set billing_frequency = 'QUARTERLY', interest_rate_pct = 21, due_days = 45, round_to_rupee = true where society_id = :s")
                    .param("s", sid).update();
                config.applyTemplate(sid, "MH_CHS");
            });
            jdbc.sql("insert into society_subscriptions (society_id, plan_id, starts_on) select :s, id, current_date from subscription_plans where code = 'STANDARD'")
                .param("s", sid).update();
            long uid = jdbc.sql("insert into users (email, password_hash, full_name) values (:e, :h, 'Chairman') returning id")
                    .param("e", chairmanEmail).param("h", encoder.encode(chairmanPassword)).query(Long.class).single();
            jdbc.sql("insert into society_users (society_id, user_id, role, designation) values (:s, :u, 'SUPER_ADMIN', 'Chairman')")
                .param("s", sid).param("u", uid).update();
            log.warn("Created society 'Sai Kutir CHS' with chairman login {} — change the password.", chairmanEmail);
        }
    }
}
