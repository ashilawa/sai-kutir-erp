package com.saikutir.erp.notify;

import com.saikutir.erp.common.MailService;
import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.TenantContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The one entry point for outgoing e-mail and SMS, shared by every society on the platform.
 * Messages are written to notification_outbox in the caller's transaction (so a rolled-back bill never sends a
 * mail) and delivered by {@link NotificationWorker} with retries. Society messages carry the society id and are
 * visible in that society's delivery log; platform messages (OTP, account) carry none.
 */
@Service
public class NotificationService {

    private final JdbcClient jdbc;
    private final MailService mail;
    private final SmsSender sms;
    private final NotificationWorker worker;
    private final boolean devLog;

    public NotificationService(JdbcClient jdbc, MailService mail, SmsSender sms, NotificationWorker worker,
                               @Value("${app.notify.dev-log:false}") boolean devLog) {
        this.jdbc = jdbc;
        this.mail = mail;
        this.sms = sms;
        this.worker = worker;
        this.devLog = devLog;
    }

    public boolean emailReady() { return mail.configured() || devLog; }
    public boolean smsReady() { return sms.configured() || devLog; }
    public boolean devLog() { return devLog; }
    public String smsProvider() { return sms.configured() ? sms.name() : devLog ? "dev-log" : "none"; }

    /** Queues an e-mail for the current society (or a platform message when there is no society). */
    public void email(String to, String subject, String body, String category, String refType, Long refId) {
        queue("EMAIL", to.trim(), subject, body, category, refType, refId);
    }

    /** Queues an SMS to a 10-digit Indian mobile number. */
    public void sms(String mobile10, String body, String category, String refType, Long refId) {
        queue("SMS", mobile10, null, body, category, refType, refId);
    }

    private void queue(String channel, String to, String subject, String body, String category, String refType, Long refId) {
        // No RETURNING: platform rows (society_id NULL) are intentionally not readable back through RLS.
        jdbc.sql("""
                insert into notification_outbox (society_id, channel, category, recipient, subject, body, ref_type, ref_id, created_by)
                values (cast(:sid as bigint), :ch, :cat, :to, :sub, :body, :rt, cast(:rid as bigint), cast(:by as bigint))
                """).param("sid", TenantContext.get()).param("ch", channel).param("cat", category).param("to", to)
                .param("sub", subject).param("body", body).param("rt", refType).param("rid", refId).param("by", currentUserId())
                .update();
        // OTPs should arrive in seconds: wake the worker as soon as the row is committed.
        if ("OTP".equals(category)) afterCommit(worker::kick);
    }

    private static void afterCommit(Runnable r) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { r.run(); }
            });
        } else r.run();
    }

    private static Long currentUserId() {
        Authentication a = SecurityContextHolder.getContext().getAuthentication();
        return a != null && a.getPrincipal() instanceof AuthUser u ? u.userId() : null;
    }
}
