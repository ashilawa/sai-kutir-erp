package com.saikutir.erp.registers;

import com.saikutir.erp.notify.NotificationService;
import com.saikutir.erp.security.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.text.NumberFormat;
import java.util.*;

/**
 * Due alerts for AMC contracts and investments: anything ACTIVE whose end / maturity date is within the society's
 * alert window (default 60 days) or already past, until it is renewed, withdrawn or cancelled.
 *
 * <p>Channels: in-app (dashboard card + reminder shown to committee members when they sign in) always; a daily e-mail
 * digest to committee members when switched on; WhatsApp is reserved until an API is integrated.
 */
@Service
public class DueAlertService {

    private static final Logger log = LoggerFactory.getLogger(DueAlertService.class);
    /** Days-left values on which a reminder e-mail goes out (plus the first time an item enters the window, and weekly when overdue). */
    private static final Set<Integer> MILESTONES = Set.of(60, 45, 30, 15, 7, 3, 1, 0);

    private final JdbcClient jdbc;
    private final TransactionTemplate tx;
    private final NotificationService notify;

    public DueAlertService(JdbcClient jdbc, TransactionTemplate tx, NotificationService notify) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.notify = notify;
    }

    public int alertDays(long sid) {
        return jdbc.sql("select due_alert_days from society_settings where society_id = :sid").param("sid", sid)
                .query(Integer.class).optional().orElse(60);
    }

    /** Active items due within the alert window or overdue, soonest first. */
    public List<Map<String, Object>> dueItems(long sid) {
        return jdbc.sql("""
                select * from (
                  select 'AMC' as kind, a.id, a.title, coalesce(v.name, a.vendor_name) as party, a.category as sub_type,
                         a.end_date as due_date, (a.end_date - current_date) as days_left, a.amount, a.last_alert_on
                  from amc_contracts a
                  left join vendors v on v.society_id = a.society_id and v.id = a.vendor_id
                  where a.society_id = :sid and a.status = 'ACTIVE'
                  union all
                  select 'INVESTMENT', i.id, i.inv_type || ' · ' || i.institution, i.reference_no, i.inv_type,
                         i.maturity_date, (i.maturity_date - current_date), coalesce(i.maturity_amount, i.principal), i.last_alert_on
                  from investments i
                  where i.society_id = :sid and i.status = 'ACTIVE' and i.maturity_date is not null
                ) d
                where d.days_left <= (select coalesce(max(due_alert_days), 60) from society_settings where society_id = :sid)
                order by d.due_date, d.kind
                """).param("sid", sid).query().listOfRows();
    }

    public Map<String, Object> settings(long sid) {
        Map<String, Object> s = jdbc.sql("""
                select due_alert_days as days, due_alert_email as email, due_alert_whatsapp as whatsapp
                from society_settings where society_id = :sid""").param("sid", sid).query().singleRow();
        Map<String, Object> out = new LinkedHashMap<>(s);
        out.put("emailReady", notify.emailReady());
        out.put("whatsappAvailable", false);
        return out;
    }

    // ----------------------------------------------------------------- daily e-mail digest
    @EventListener(ApplicationReadyEvent.class)
    public void onStart() { runAll(); }

    @Scheduled(cron = "0 30 7 * * *")
    public void daily() { runAll(); }

    public void runAll() {
        // society_settings is tenant-protected (RLS), so the switch is read per society after the tenant is set
        List<Long> societies = jdbc.sql("select id from societies where status = 'ACTIVE'").query(Long.class).list();
        for (Long sid : societies) {
            TenantContext.set(sid);
            try {
                tx.executeWithoutResult(t -> {
                    boolean on = jdbc.sql("select due_alert_email from society_settings where society_id = :sid").param("sid", sid)
                            .query(Boolean.class).optional().orElse(false);
                    if (on) sendDigest(sid);
                });
            } catch (Exception e) {
                log.warn("Due-alert e-mail for society {} failed: {}", sid, e.getMessage());
            } finally {
                TenantContext.clear();
            }
        }
    }

    /** Queues one digest e-mail per committee member listing the items that reach a reminder point today. */
    void sendDigest(long sid) {
        List<Map<String, Object>> today = dueItems(sid).stream().filter(DueAlertService::remindToday).toList();
        if (today.isEmpty()) return;
        List<String> to = jdbc.sql("""
                select distinct lower(trim(u.email)) from society_users su join users u on u.id = su.user_id
                where su.society_id = :sid and su.is_active and u.is_active and su.role <> 'MEMBER' and u.email like '%@%'
                """).param("sid", sid).query(String.class).list();
        String society = jdbc.sql("select name from societies where id = :sid").param("sid", sid).query(String.class).single();
        if (!to.isEmpty()) {
            String subject = society + ": " + today.size() + " AMC / investment item(s) need attention";
            String body = digestBody(society, today);
            for (String email : to) notify.email(email, subject, body, "REMINDER", "due_alert", null);
        }
        for (Map<String, Object> it : today) {
            String table = "AMC".equals(it.get("kind")) ? "amc_contracts" : "investments";
            jdbc.sql("update " + table + " set last_alert_on = current_date where society_id = :sid and id = :id")
                .param("sid", sid).param("id", it.get("id")).update();
        }
        log.info("Due alerts for society {}: {} item(s), {} recipient(s)", sid, today.size(), to.size());
    }

    static boolean remindToday(Map<String, Object> it) {
        int days = ((Number) it.get("days_left")).intValue();
        Object last = it.get("last_alert_on");
        if (last != null && ((java.sql.Date) last).toLocalDate().equals(java.time.LocalDate.now())) return false;
        if (last == null) return true;                       // first time in the window (or newly added)
        if (days < 0) return Math.floorMod(-days, 7) == 0;    // overdue: weekly until resolved
        return MILESTONES.contains(days);
    }

    private static String digestBody(String society, List<Map<String, Object>> items) {
        NumberFormat inr = NumberFormat.getNumberInstance(new Locale("en", "IN"));
        StringBuilder b = new StringBuilder("Dear committee member,\n\nThe following items of ").append(society)
                .append(" are due soon or overdue:\n\n");
        for (Map<String, Object> it : items) {
            int days = ((Number) it.get("days_left")).intValue();
            String when = days < 0 ? "OVERDUE by " + (-days) + " day(s)" : days == 0 ? "due TODAY" : "due in " + days + " day(s)";
            b.append("• ").append("AMC".equals(it.get("kind")) ? "AMC: " : "Investment: ").append(it.get("title"));
            if (it.get("party") != null && "AMC".equals(it.get("kind"))) b.append(" (").append(it.get("party")).append(")");
            b.append(" — ").append("AMC".equals(it.get("kind")) ? "ends " : "matures ").append(it.get("due_date"))
             .append(", ").append(when);
            if (it.get("amount") != null) b.append(", ₹").append(inr.format(it.get("amount")));
            b.append('\n');
        }
        b.append("\nPlease renew, withdraw or close them in GrihaSetu (Society management → AMC / Investments).\n")
         .append("Reminders continue until each item is resolved.\n");
        return b.toString();
    }
}
