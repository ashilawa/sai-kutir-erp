package com.saikutir.erp.common;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/** Plain-text e-mail for bills and reminders. Works only when a mail server is configured (spring.mail.*). */
@Service
public class MailService {

    private static final Logger log = LoggerFactory.getLogger(MailService.class);
    private final ObjectProvider<JavaMailSender> sender;
    private final String from;

    public MailService(ObjectProvider<JavaMailSender> sender, @Value("${app.mail.from:}") String from) {
        this.sender = sender;
        this.from = from;
    }

    public boolean configured() { return sender.getIfAvailable() != null; }

    /** @return SENT, FAILED or NOT_CONFIGURED */
    public String send(String to, String subject, String body) {
        JavaMailSender mail = sender.getIfAvailable();
        if (mail == null) return "NOT_CONFIGURED";
        try {
            SimpleMailMessage m = new SimpleMailMessage();
            if (!from.isBlank()) m.setFrom(from);
            m.setTo(to);
            m.setSubject(subject);
            m.setText(body);
            mail.send(m);
            return "SENT";
        } catch (Exception e) {
            log.warn("Mail to one recipient failed: {}", e.getMessage());
            return "FAILED";
        }
    }
}
