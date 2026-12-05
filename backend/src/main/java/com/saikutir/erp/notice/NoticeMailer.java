package com.saikutir.erp.notice;

import com.saikutir.erp.security.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * Emails a published notice to members. Optional: it does nothing useful until an SMTP server is configured
 * (SPRING_MAIL_HOST, SPRING_MAIL_PORT, SPRING_MAIL_USERNAME, SPRING_MAIL_PASSWORD and APP_MAIL_FROM).
 * Runs in the background so publishing never waits for the mail server.
 */
@Service
public class NoticeMailer {

    private static final Logger log = LoggerFactory.getLogger(NoticeMailer.class);

    private final ObjectProvider<JavaMailSender> sender;
    private final JdbcClient jdbc;
    private final String from;

    public NoticeMailer(ObjectProvider<JavaMailSender> sender, JdbcClient jdbc, @Value("${app.mail.from:}") String from) {
        this.sender = sender;
        this.jdbc = jdbc;
        this.from = from;
    }

    public boolean configured() { return sender.getIfAvailable() != null; }

    @Async
    public void send(long societyId, long noticeId, String societyName, String title, String body, List<String> recipients) {
        TenantContext.set(societyId);
        try {
            JavaMailSender mail = sender.getIfAvailable();
            if (mail == null) { record(societyId, noticeId, "NOT_CONFIGURED", "Email server is not configured"); return; }
            int ok = 0, failed = 0;
            for (String to : recipients) {
                try {
                    SimpleMailMessage m = new SimpleMailMessage();
                    if (!from.isBlank()) m.setFrom(from);
                    m.setTo(to);
                    m.setSubject("[" + societyName + "] " + title);
                    m.setText(body + "\n\n— " + societyName + "\nThis notice is also on the society app.");
                    mail.send(m);
                    ok++;
                } catch (Exception e) {
                    failed++;
                    log.warn("Notice {} email to one recipient failed: {}", noticeId, e.getMessage());
                }
            }
            String status = failed == 0 ? "SENT" : ok == 0 ? "FAILED" : "PARTIAL";
            record(societyId, noticeId, status, "Sent to " + ok + " of " + recipients.size() + " member email(s)");
        } finally {
            TenantContext.clear();
        }
    }

    private void record(long sid, long noticeId, String status, String summary) {
        jdbc.sql("update notices set email_status = :st, email_summary = :sum where society_id = :sid and id = :id")
            .param("st", status).param("sum", summary).param("sid", sid).param("id", noticeId).update();
    }
}
