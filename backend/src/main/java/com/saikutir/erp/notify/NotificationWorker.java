package com.saikutir.erp.notify;

import com.saikutir.erp.common.MailService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Delivers queued notifications. Rows are claimed with FOR UPDATE SKIP LOCKED, so several application instances
 * can run the worker safely. Failed sends are retried with back-off (1, 5, 30 minutes) and then marked FAILED.
 * OTP texts are blanked once the row is finished, so codes never stay readable in the database.
 */
@Component
public class NotificationWorker {

    private static final Logger log = LoggerFactory.getLogger(NotificationWorker.class);
    private static final int MAX_ATTEMPTS = 4;

    private final JdbcClient jdbc;
    private final TransactionTemplate tx;
    private final MailService mail;
    private final SmsSender sms;
    private final boolean devLog;
    private final ReentrantLock running = new ReentrantLock();

    public NotificationWorker(JdbcClient jdbc, TransactionTemplate tx, MailService mail, SmsSender sms,
                              @Value("${app.notify.dev-log:false}") boolean devLog) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.mail = mail;
        this.sms = sms;
        this.devLog = devLog;
        if (devLog) log.warn("app.notify.dev-log is ON: e-mails / SMS without a configured provider are written to this log. Never enable this in production.");
    }

    @Async
    public void kick() { drain(); }

    @Scheduled(fixedDelayString = "${app.notify.poll-ms:5000}", initialDelay = 10000)
    public void drain() {
        if (!running.tryLock()) return;
        try {
            for (int round = 0; round < 10; round++) {
                List<Map<String, Object>> batch = claim();
                if (batch.isEmpty()) return;
                for (Map<String, Object> m : batch) deliver(m);
            }
        } catch (Exception e) {
            log.warn("Notification worker round failed: {}", e.getMessage());
        } finally {
            running.unlock();
        }
    }

    private List<Map<String, Object>> claim() {
        return tx.execute(s -> {
            worker();
            // Rows left in SENDING by a crashed instance go back to the queue; stale OTPs are dropped.
            jdbc.sql("update notification_outbox set status = 'QUEUED' where status = 'SENDING' and next_attempt_at < now() - interval '10 minutes'").update();
            jdbc.sql("update notification_outbox set status = 'CANCELLED', body = '[expired one-time code]', last_error = 'Expired before it could be sent' where category = 'OTP' and status = 'QUEUED' and created_at < now() - interval '10 minutes'").update();
            return jdbc.sql("""
                    update notification_outbox o set status = 'SENDING', attempts = attempts + 1, next_attempt_at = now()
                    where o.id in (select id from notification_outbox where status = 'QUEUED' and next_attempt_at <= now()
                                   order by (category = 'OTP') desc, id limit 25 for update skip locked)
                    returning o.id, o.channel, o.category, o.recipient, o.subject, o.body, o.attempts
                    """).query().listOfRows();
        });
    }

    private void deliver(Map<String, Object> m) {
        long id = ((Number) m.get("id")).longValue();
        String channel = (String) m.get("channel"), to = (String) m.get("recipient"), body = (String) m.get("body");
        int attempts = ((Number) m.get("attempts")).intValue();
        try {
            String provider, ref = null;
            if ("EMAIL".equals(channel)) {
                if (mail.configured()) { mail.deliver(to, (String) m.get("subject"), body); provider = "smtp"; }
                else if (devLog) { devLog(m); provider = "dev-log"; }
                else { finish(id, m, "NOT_CONFIGURED", "E-mail server (SMTP) is not configured", null, null); return; }
            } else {
                if (sms.configured()) { ref = sms.send(to, body); provider = sms.name(); }
                else if (devLog) { devLog(m); provider = "dev-log"; }
                else { finish(id, m, "NOT_CONFIGURED", "SMS gateway is not configured", null, null); return; }
            }
            finish(id, m, "SENT", null, provider, ref);
        } catch (Exception e) {
            String err = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            log.warn("Notification {} ({}) attempt {} failed: {}", id, channel, attempts, err);
            boolean giveUp = attempts >= MAX_ATTEMPTS || "OTP".equals(m.get("category"));
            if (giveUp) finish(id, m, "FAILED", err, null, null);
            else retry(id, attempts, err);
        }
    }

    private void retry(long id, int attempts, String err) {
        String wait = attempts == 1 ? "1 minute" : attempts == 2 ? "5 minutes" : "30 minutes";
        tx.executeWithoutResult(s -> {
            worker();
            jdbc.sql("update notification_outbox set status = 'QUEUED', last_error = :e, next_attempt_at = now() + cast(:w as interval) where id = :id")
                .param("e", trim(err)).param("w", wait).param("id", id).update();
        });
    }

    private void finish(long id, Map<String, Object> m, String status, String err, String provider, String ref) {
        boolean redact = "OTP".equals(m.get("category"));
        tx.executeWithoutResult(s -> {
            worker();
            jdbc.sql("""
                    update notification_outbox set status = :st, last_error = :e, provider = :p, provider_ref = :r,
                        sent_at = case when :st = 'SENT' then now() end,
                        body = case when :redact then '[one-time code removed after sending]' else body end
                    where id = :id""").param("st", status).param("e", trim(err)).param("p", provider).param("r", ref)
                .param("redact", redact).param("id", id).update();
        });
    }

    private void worker() { jdbc.sql("select set_config('app.notify_worker', 'on', true)").query(String.class).single(); }

    private static void devLog(Map<String, Object> m) {
        log.info("[dev-log {}] to={} subject={}\n{}", m.get("channel"), m.get("recipient"), m.get("subject"), m.get("body"));
    }

    private static String trim(String s) { return s == null ? null : s.substring(0, Math.min(500, s.length())); }
}
