package com.saikutir.erp.notify;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A society's delivery log for e-mail / SMS, plus retry of failed messages. */
@RestController
@RequestMapping("/api/admin/notifications")
public class NotificationController {

    private final JdbcClient jdbc;
    private final NotificationService notify;
    private final NotificationWorker worker;
    private final AuditService audit;

    public NotificationController(JdbcClient jdbc, NotificationService notify, NotificationWorker worker, AuditService audit) {
        this.jdbc = jdbc;
        this.notify = notify;
        this.worker = worker;
        this.audit = audit;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        long sid = TenantContext.require();
        Map<String, Object> s = jdbc.sql("select sms_enabled, login_password, login_email_otp, login_sms_otp, self_registration from societies where id = :sid")
                .param("sid", sid).query().singleRow();
        Map<String, Object> out = new LinkedHashMap<>(s);
        out.put("emailReady", notify.emailReady());
        out.put("smsReady", notify.smsReady());
        out.put("smsProvider", notify.smsProvider());
        out.put("devLog", notify.devLog());
        out.put("counts", jdbc.sql("""
                select status, count(*) as n from notification_outbox where society_id = :sid and created_at > now() - interval '30 days' group by status
                """).param("sid", sid).query().listOfRows());
        return out;
    }

    @GetMapping
    public List<Map<String, Object>> log(@RequestParam(defaultValue = "ALL") String status, @RequestParam(defaultValue = "ALL") String channel,
                                         @RequestParam(defaultValue = "ALL") String category) {
        return jdbc.sql("""
                select o.id, o.channel, o.category, o.recipient, o.subject, o.status, o.attempts, o.last_error, o.provider,
                       o.ref_type, o.ref_id, o.created_at, o.sent_at, u.full_name as created_by_name
                from notification_outbox o left join users u on u.id = o.created_by
                where o.society_id = :sid and (:st = 'ALL' or o.status = :st) and (:ch = 'ALL' or o.channel = :ch) and (:cat = 'ALL' or o.category = :cat)
                order by o.id desc limit 500
                """).param("sid", TenantContext.require()).param("st", status).param("ch", channel).param("cat", category).query().listOfRows();
    }

    @GetMapping("/{id}")
    public Map<String, Object> one(@PathVariable long id) {
        return Rows.one(jdbc.sql("select * from notification_outbox where society_id = :sid and id = :id")
                .param("sid", TenantContext.require()).param("id", id).query().listOfRows(), "Message");
    }

    /** Re-queues failed / not-configured messages (one, or all failed ones when id = 0). */
    @PostMapping("/{id}/retry")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> retry(@PathVariable long id) {
        int n = jdbc.sql("""
                update notification_outbox set status = 'QUEUED', attempts = 0, next_attempt_at = now(), last_error = null
                where society_id = :sid and (:id = 0 or id = :id) and status in ('FAILED','NOT_CONFIGURED') and category <> 'OTP'
                """).param("sid", TenantContext.require()).param("id", id).update();
        audit.log("NOTIFICATIONS_RETRIED", "notification", id == 0 ? null : id, Map.of("count", n));
        return Map.of("requeued", n);
    }
}
