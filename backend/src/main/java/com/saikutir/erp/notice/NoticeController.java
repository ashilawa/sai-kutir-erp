package com.saikutir.erp.notice;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.*;

/** Notice board. Committee publishes; members read. Emailing a notice is optional per notice. */
@RestController
public class NoticeController {

    public static final List<String> CATEGORIES = List.of("GENERAL", "MEETING", "MAINTENANCE", "FINANCE", "EVENT", "EMERGENCY", "RULES");

    record NoticeRequest(@NotBlank String title, @NotBlank String body, String category, String audience, String audienceValue,
                         Boolean pinned, LocalDate expiresOn, Boolean sendEmail, Boolean publish) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final NoticeMailer mailer;

    public NoticeController(JdbcClient jdbc, AuditService audit, NoticeMailer mailer) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.mailer = mailer;
    }

    // ----------------------------------------------------------------- committee
    @GetMapping("/api/admin/notices")
    public Map<String, Object> list() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("notices", jdbc.sql("""
                select n.*, u.full_name as author from notices n left join users u on u.id = n.created_by
                where n.society_id = :sid order by n.status = 'PUBLISHED' desc, n.is_pinned desc, coalesce(n.published_at, n.created_at) desc
                """).param("sid", sid).query().listOfRows());
        out.put("emailConfigured", mailer.configured());
        out.put("emailEnabled", jdbc.sql("select email_notices from society_settings where society_id = :sid").param("sid", sid).query(Boolean.class).single());
        out.put("categories", CATEGORIES);
        return out;
    }

    @PostMapping("/api/admin/notices")
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody NoticeRequest r) {
        long sid = TenantContext.require();
        validate(r);
        long id = jdbc.sql("""
                insert into notices (society_id, title, body, category, audience, audience_value, is_pinned, expires_on, send_email, created_by)
                values (:sid, :t, :b, :c, :a, :av, :p, :e, :m, :u) returning id
                """).param("sid", sid).param("t", r.title().trim()).param("b", r.body().trim())
            .param("c", r.category() == null ? "GENERAL" : r.category()).param("a", r.audience() == null ? "ALL" : r.audience())
            .param("av", blank(r.audienceValue())).param("p", Boolean.TRUE.equals(r.pinned())).param("e", r.expiresOn())
            .param("m", Boolean.TRUE.equals(r.sendEmail())).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("NOTICE_CREATED", "notice", id, Map.of("title", r.title()));
        if (Boolean.TRUE.equals(r.publish())) publish(id);
        return Map.of("id", id);
    }

    @PutMapping("/api/admin/notices/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @Valid @RequestBody NoticeRequest r) {
        validate(r);
        int n = jdbc.sql("""
                update notices set title = :t, body = :b, category = coalesce(:c, category), audience = coalesce(:a, audience),
                       audience_value = :av, is_pinned = :p, expires_on = :e, send_email = :m
                where society_id = :sid and id = :id
                """).param("sid", TenantContext.require()).param("id", id).param("t", r.title().trim()).param("b", r.body().trim())
            .param("c", r.category()).param("a", r.audience()).param("av", blank(r.audienceValue()))
            .param("p", Boolean.TRUE.equals(r.pinned())).param("e", r.expiresOn()).param("m", Boolean.TRUE.equals(r.sendEmail())).update();
        if (n == 0) throw Rows.bad("Notice not found");
        if (Boolean.TRUE.equals(r.publish())) publish(id);
        return Map.of("id", id);
    }

    @PostMapping("/api/admin/notices/{id}/publish")
    @Transactional
    public Map<String, Object> publish(@PathVariable long id) {
        long sid = TenantContext.require();
        Map<String, Object> n = Rows.one(jdbc.sql("select * from notices where society_id = :sid and id = :id for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Notice");
        boolean firstPublish = !"PUBLISHED".equals(n.get("status"));
        jdbc.sql("update notices set status = 'PUBLISHED', published_at = coalesce(published_at, now()) where society_id = :sid and id = :id")
            .param("sid", sid).param("id", id).update();
        audit.log("NOTICE_PUBLISHED", "notice", id, Map.of());

        boolean emailOn = jdbc.sql("select email_notices from society_settings where society_id = :sid").param("sid", sid).query(Boolean.class).single();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        if (firstPublish && Boolean.TRUE.equals(n.get("send_email"))) {
            if (!emailOn || !mailer.configured()) {
                String why = !emailOn ? "Email notices are switched off in Settings" : "Email server is not configured";
                jdbc.sql("update notices set email_status = 'NOT_CONFIGURED', email_summary = :w where society_id = :sid and id = :id")
                    .param("w", why).param("sid", sid).param("id", id).update();
                out.put("email", why);
            } else {
                List<String> to = recipients(sid, (String) n.get("audience"), (String) n.get("audience_value"));
                String society = jdbc.sql("select name from societies where id = :sid").param("sid", sid).query(String.class).single();
                jdbc.sql("update notices set email_status = 'QUEUED', email_summary = :s where society_id = :sid and id = :id")
                    .param("s", "Sending to " + to.size() + " member email(s)").param("sid", sid).param("id", id).update();
                String title = (String) n.get("title"), body = (String) n.get("body");
                // Send only after this transaction commits, so a rollback never emails a notice that does not exist.
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCommit() { mailer.send(sid, id, society, title, body, to); }
                });
                out.put("email", "Sending to " + to.size() + " member email(s)");
            }
        }
        return out;
    }

    @PostMapping("/api/admin/notices/{id}/archive")
    @Transactional
    public Map<String, Object> archive(@PathVariable long id) {
        jdbc.sql("update notices set status = 'ARCHIVED', is_pinned = false where society_id = :sid and id = :id")
            .param("sid", TenantContext.require()).param("id", id).update();
        audit.log("NOTICE_ARCHIVED", "notice", id, Map.of());
        return Map.of("id", id);
    }

    @DeleteMapping("/api/admin/notices/{id}")
    @Transactional
    public Map<String, Object> delete(@PathVariable long id) {
        int n = jdbc.sql("delete from notices where society_id = :sid and id = :id and status = 'DRAFT'")
            .param("sid", TenantContext.require()).param("id", id).update();
        if (n == 0) throw Rows.bad("Only drafts can be deleted; archive a published notice instead");
        return Map.of("status", "deleted");
    }

    // ----------------------------------------------------------------- members
    @GetMapping("/api/member/notices")
    public List<Map<String, Object>> forMember() {
        long sid = TenantContext.require();
        return jdbc.sql("""
                select n.id, n.title, n.body, n.category, n.is_pinned, n.published_at, n.expires_on
                from notices n
                where n.society_id = :sid and n.status = 'PUBLISHED' and (n.expires_on is null or n.expires_on >= current_date)
                  and (n.audience = 'ALL' or exists (
                        select 1 from members m
                        join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                        join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                        where m.society_id = n.society_id and m.user_id = :u
                          and ((n.audience = 'WING' and p.wing = n.audience_value)
                            or (n.audience = 'UNIT_TYPE' and p.property_type = n.audience_value))))
                order by n.is_pinned desc, n.published_at desc limit 100
                """).param("sid", sid).param("u", CurrentUser.id()).query().listOfRows();
    }

    // ----------------------------------------------------------------- helpers
    private List<String> recipients(long sid, String audience, String value) {
        return jdbc.sql("""
                select distinct lower(trim(e)) from (
                  select unnest(string_to_array(coalesce(m.email, ''), ',')) as e
                  from members m
                  join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                  join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                  where m.society_id = :sid and p.status = 'ACTIVE'
                    and (:aud = 'ALL' or (:aud = 'WING' and p.wing = :val) or (:aud = 'UNIT_TYPE' and p.property_type = :val))
                ) x where trim(e) like '%@%'
                """).param("sid", sid).param("aud", audience).param("val", value == null ? "" : value).query(String.class).list();
    }

    private static void validate(NoticeRequest r) {
        if (r.audience() != null && !List.of("ALL", "WING", "UNIT_TYPE").contains(r.audience())) throw Rows.bad("Invalid audience");
        if (r.audience() != null && !"ALL".equals(r.audience()) && (r.audienceValue() == null || r.audienceValue().isBlank()))
            throw Rows.bad("Choose which wing or unit type should see this notice");
        if (r.category() != null && !CATEGORIES.contains(r.category())) throw Rows.bad("Invalid category");
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }
}
