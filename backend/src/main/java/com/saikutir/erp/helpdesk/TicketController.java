package com.saikutir.erp.helpdesk;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;

/**
 * Help desk: members raise issues (leakage, lift, security, noise ...), the committee tracks them to closure.
 * Admin endpoints live under /api/admin/tickets, member endpoints under /api/member/tickets.
 */
@RestController
public class TicketController {

    public static final List<String> CATEGORIES = List.of(
            "Plumbing / Leakage", "Electrical", "Lift", "Security", "Housekeeping", "Parking", "Water supply",
            "Noise / Neighbour", "Civil / Repairs", "Garden", "Billing / Accounts", "Suggestion", "Other");
    static final List<String> PRIORITIES = List.of("LOW", "MEDIUM", "HIGH", "URGENT");
    static final List<String> STATUSES = List.of("OPEN", "IN_PROGRESS", "ON_HOLD", "RESOLVED", "CLOSED", "REJECTED");

    record NewTicket(Long propertyId, @NotBlank String category, @NotBlank String subject, @NotBlank String description,
                     String priority, Boolean commonArea) {}
    record UpdateTicket(String status, String priority, String assignedTo, String category, String comment, Boolean internal) {}
    record CommentRequest(@NotBlank String body, Boolean internal) {}

    private final JdbcClient jdbc;
    private final AuditService audit;

    public TicketController(JdbcClient jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @GetMapping({"/api/admin/tickets/meta", "/api/member/tickets/meta"})
    public Map<String, Object> meta() {
        return Map.of("categories", CATEGORIES, "priorities", PRIORITIES, "statuses", STATUSES);
    }

    // ----------------------------------------------------------------- committee
    @GetMapping("/api/admin/tickets")
    public List<Map<String, Object>> list(@RequestParam(required = false) String status) {
        return jdbc.sql(LIST_SQL + """
                where t.society_id = :sid and (cast(:st as text) is null
                      or (:st = 'ACTIVE' and t.status in ('OPEN','IN_PROGRESS','ON_HOLD')) or t.status = :st)
                order by case t.priority when 'URGENT' then 0 when 'HIGH' then 1 when 'MEDIUM' then 2 else 3 end,
                         t.created_at desc limit 500
                """).param("sid", TenantContext.require()).param("st", status).query().listOfRows();
    }

    @GetMapping("/api/admin/tickets/summary")
    public Map<String, Object> summary() {
        return jdbc.sql("""
                select count(*) filter (where status = 'OPEN') as open, count(*) filter (where status = 'IN_PROGRESS') as in_progress,
                       count(*) filter (where status = 'ON_HOLD') as on_hold,
                       count(*) filter (where status in ('RESOLVED','CLOSED') and resolved_at > now() - interval '30 days') as resolved_30d,
                       count(*) filter (where priority = 'URGENT' and status in ('OPEN','IN_PROGRESS','ON_HOLD')) as urgent
                from tickets where society_id = :sid
                """).param("sid", TenantContext.require()).query().singleRow();
    }

    @GetMapping("/api/admin/tickets/{id}")
    public Map<String, Object> get(@PathVariable long id) { return detail(id, true, null); }

    @PostMapping("/api/admin/tickets")
    @Transactional
    public Map<String, Object> createAsCommittee(@Valid @RequestBody NewTicket r) { return create(r); }

    @PutMapping("/api/admin/tickets/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @RequestBody UpdateTicket r) {
        long sid = TenantContext.require();
        Map<String, Object> t = Rows.one(jdbc.sql("select * from tickets where society_id = :sid and id = :id for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Ticket");
        if (r.status() != null && !STATUSES.contains(r.status())) throw Rows.bad("Invalid status");
        if (r.priority() != null && !PRIORITIES.contains(r.priority())) throw Rows.bad("Invalid priority");
        String newStatus = r.status() != null ? r.status() : (String) t.get("status");
        boolean statusChanged = !newStatus.equals(t.get("status"));
        jdbc.sql("""
                update tickets set status = :st, priority = coalesce(:pr, priority), assigned_to = coalesce(:as, assigned_to),
                       category = coalesce(:cat, category), updated_at = now(),
                       resolved_at = case when :st in ('RESOLVED','CLOSED') then coalesce(resolved_at, now()) else null end
                where society_id = :sid and id = :id
                """).param("sid", sid).param("id", id).param("st", newStatus).param("pr", r.priority())
            .param("as", r.assignedTo() == null ? null : r.assignedTo().trim()).param("cat", r.category()).update();
        String comment = r.comment() == null ? "" : r.comment().trim();
        if (statusChanged || !comment.isEmpty()) {
            addComment(sid, id, comment.isEmpty() ? "Status changed to " + label(newStatus) : comment,
                    Boolean.TRUE.equals(r.internal()), statusChanged ? newStatus : null);
        }
        audit.log("TICKET_UPDATED", "ticket", id, Map.of("status", newStatus));
        return detail(id, true, null);
    }

    @PostMapping("/api/admin/tickets/{id}/comments")
    @Transactional
    public Map<String, Object> commentAsCommittee(@PathVariable long id, @Valid @RequestBody CommentRequest r) {
        long sid = TenantContext.require();
        Rows.one(jdbc.sql("select id from tickets where society_id = :sid and id = :id").param("sid", sid).param("id", id).query().listOfRows(), "Ticket");
        addComment(sid, id, r.body().trim(), Boolean.TRUE.equals(r.internal()), null);
        jdbc.sql("update tickets set updated_at = now() where society_id = :sid and id = :id").param("sid", sid).param("id", id).update();
        return detail(id, true, null);
    }

    // ----------------------------------------------------------------- members
    @GetMapping("/api/member/tickets")
    public List<Map<String, Object>> mine() {
        return jdbc.sql(LIST_SQL + " where t.society_id = :sid and t.raised_by = :u order by t.created_at desc")
                .param("sid", TenantContext.require()).param("u", CurrentUser.id()).query().listOfRows();
    }

    @GetMapping("/api/member/tickets/{id}")
    public Map<String, Object> myTicket(@PathVariable long id) { return detail(id, false, CurrentUser.id()); }

    @PostMapping("/api/member/tickets")
    @Transactional
    public Map<String, Object> raise(@Valid @RequestBody NewTicket r) {
        if (r.propertyId() != null && !memberPropertyIds().contains(r.propertyId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This is not your unit");
        }
        return create(r);
    }

    @PostMapping("/api/member/tickets/{id}/comments")
    @Transactional
    public Map<String, Object> memberComment(@PathVariable long id, @Valid @RequestBody CommentRequest r) {
        long sid = TenantContext.require();
        detail(id, false, CurrentUser.id());       // ownership check
        addComment(sid, id, r.body().trim(), false, null);
        jdbc.sql("""
                update tickets set updated_at = now(), status = case when status = 'RESOLVED' then 'OPEN' else status end
                where society_id = :sid and id = :id
                """).param("sid", sid).param("id", id).update();
        return detail(id, false, CurrentUser.id());
    }

    @PostMapping("/api/member/tickets/{id}/close")
    @Transactional
    public Map<String, Object> memberClose(@PathVariable long id) {
        long sid = TenantContext.require();
        detail(id, false, CurrentUser.id());
        jdbc.sql("update tickets set status = 'CLOSED', resolved_at = coalesce(resolved_at, now()), updated_at = now() where society_id = :sid and id = :id")
            .param("sid", sid).param("id", id).update();
        addComment(sid, id, "Closed by the member", false, "CLOSED");
        return detail(id, false, CurrentUser.id());
    }

    // ----------------------------------------------------------------- helpers
    private static final String LIST_SQL = """
            select t.id, t.ticket_no, t.category, t.subject, t.priority, t.status, t.assigned_to, t.is_common_area,
                   t.created_at, t.updated_at, t.resolved_at, u.full_name as raised_by_name,
                   coalesce(p.wing || '-', '') || p.unit_no as unit,
                   (select count(*) from ticket_comments c where c.society_id = t.society_id and c.ticket_id = t.id and not c.is_internal) as comments
            from tickets t
            join users u on u.id = t.raised_by
            left join properties p on p.society_id = t.society_id and p.id = t.property_id
            """;

    private Map<String, Object> create(NewTicket r) {
        long sid = TenantContext.require();
        String priority = r.priority() == null ? "MEDIUM" : r.priority();
        if (!PRIORITIES.contains(priority)) throw Rows.bad("Invalid priority");
        long n = jdbc.sql("select next_number(:sid, 'TICKET', 0)").param("sid", sid).query(Long.class).single();
        long id = jdbc.sql("""
                insert into tickets (society_id, ticket_no, property_id, category, subject, description, priority, is_common_area, raised_by)
                values (:sid, :no, :p, :cat, :subj, :descr, :pr, :common, :u) returning id
                """).param("sid", sid).param("no", "T-" + String.format("%04d", n)).param("p", r.propertyId())
            .param("cat", r.category().trim()).param("subj", r.subject().trim()).param("descr", r.description().trim())
            .param("pr", priority).param("common", Boolean.TRUE.equals(r.commonArea())).param("u", CurrentUser.id())
            .query(Long.class).single();
        audit.log("TICKET_RAISED", "ticket", id, Map.of("category", r.category()));
        return Map.of("id", id, "ticketNo", "T-" + String.format("%04d", n));
    }

    private void addComment(long sid, long ticketId, String body, boolean internal, String statusChange) {
        jdbc.sql("""
                insert into ticket_comments (society_id, ticket_id, user_id, body, is_internal, status_change)
                values (:sid, :t, :u, :b, :i, :s)
                """).param("sid", sid).param("t", ticketId).param("u", CurrentUser.id()).param("b", body)
            .param("i", internal).param("s", statusChange).update();
    }

    private Map<String, Object> detail(long id, boolean committee, Long onlyRaisedBy) {
        long sid = TenantContext.require();
        Map<String, Object> t = new LinkedHashMap<>(Rows.one(jdbc.sql(LIST_SQL.replace("t.id, t.ticket_no", "t.id, t.description, t.property_id, t.raised_by, t.ticket_no")
                + " where t.society_id = :sid and t.id = :id").param("sid", sid).param("id", id).query().listOfRows(), "Ticket"));
        if (onlyRaisedBy != null && ((Number) t.get("raised_by")).longValue() != onlyRaisedBy) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not your ticket");
        }
        t.put("comments", jdbc.sql("""
                select c.id, c.body, c.is_internal, c.status_change, c.created_at, u.full_name as author,
                       exists(select 1 from society_users su where su.society_id = c.society_id and su.user_id = c.user_id and su.role <> 'MEMBER') as by_committee
                from ticket_comments c join users u on u.id = c.user_id
                where c.society_id = :sid and c.ticket_id = :id and (:all or not c.is_internal) order by c.created_at
                """).param("sid", sid).param("id", id).param("all", committee).query().listOfRows());
        return t;
    }

    private List<Long> memberPropertyIds() {
        return jdbc.sql("""
                select distinct pm.property_id from members m
                join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                where m.society_id = :sid and m.user_id = :u
                """).param("sid", TenantContext.require()).param("u", CurrentUser.id()).query(Long.class).list();
    }

    private static String label(String status) {
        return switch (status) {
            case "IN_PROGRESS" -> "In progress";
            case "ON_HOLD" -> "On hold";
            default -> status.charAt(0) + status.substring(1).toLowerCase();
        };
    }
}
