package com.saikutir.erp.common;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/**
 * SMTP transport used by the notification worker. Application code should not call this directly:
 * queue messages through {@link com.saikutir.erp.notify.NotificationService} so they are logged and retried.
 * Configure with SPRING_MAIL_HOST / SPRING_MAIL_PORT / SPRING_MAIL_USERNAME / SPRING_MAIL_PASSWORD and APP_MAIL_FROM.
 */
@Service
public class MailService {

    private final ObjectProvider<JavaMailSender> sender;
    private final String from;

    public MailService(ObjectProvider<JavaMailSender> sender, @Value("${app.mail.from:}") String from) {
        this.sender = sender;
        this.from = from;
    }

    public boolean configured() { return sender.getIfAvailable() != null; }

    /** Sends one plain-text e-mail; throws on failure so the caller can retry. */
    public void deliver(String to, String subject, String body) {
        JavaMailSender mail = sender.getIfAvailable();
        if (mail == null) throw new IllegalStateException("SMTP is not configured");
        SimpleMailMessage m = new SimpleMailMessage();
        if (!from.isBlank()) m.setFrom(from);
        m.setTo(to);
        m.setSubject(subject);
        m.setText(body);
        mail.send(m);
    }
}
