package com.saikutir.erp.admin;

import com.saikutir.erp.common.Accounts;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Committee logins and access roles, plus approval of resident sign-ups and family access requests.
 * <ul>
 *   <li>Super admin: everything, including granting / removing Super admin.</li>
 *   <li>Admin: everything except granting or removing Super admin.</li>
 *   <li>Chairman / Secretary / Treasurer: run the society, approve residents; cannot change access roles.</li>
 *   <li>Accountant: billing, receipts, expenses. Auditor: read-only. Member: own units only.</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/admin")
public class AccessController {

    record UserRequest(@NotBlank String fullName, @NotBlank String email, @NotBlank String phone, @NotBlank String role,
                       String designation, String password) {}
    record UserUpdate(String role, String designation, Boolean active) {}
    record ApproveRequest(Long propertyId, String relation) {}
    record RejectRequest(String note) {}
    record CommitteeRequest(@NotBlank String fullName, @NotBlank String email, String phone, @NotBlank String title, @NotBlank String role) {}
    record CommitteeUpdate(String title, String role, Integer order) {}
    record PolicyRequest(java.util.List<String> approverRoles, Boolean makerChecker, Integer approvalsRequired, java.math.BigDecimal thresholdAmount) {}

    static final String MANAGE = "hasAnyRole('SUPER_ADMIN','ADMIN')";
    /** Coarse gate only: the society's approval rules (ApprovalPolicyService) decide who may actually approve. */
    static final String APPROVE = "hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')";

    private final JdbcClient jdbc;
    private final Accounts accounts;
    private final AuditService audit;
    private final ApprovalPolicyService policies;

    public AccessController(JdbcClient jdbc, Accounts accounts, AuditService audit, ApprovalPolicyService policies) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.audit = audit;
        this.policies = policies;
    }

    // ---------------------------------------------------------------- users & roles
    @GetMapping("/users")
    public List<Map<String, Object>> users() {
        return jdbc.sql("""
                select u.id, u.full_name, u.email, u.phone, su.role, su.designation, su.is_active, u.last_login_at,
                       (select string_agg(coalesce(p.wing || '-', '') || p.unit_no, ', ') from members m
                          join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                          join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                         where m.society_id = su.society_id and m.user_id = u.id) as units
                from society_users su join users u on u.id = su.user_id
                where su.society_id = :sid
                order by array_position(array['SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT','AUDITOR','COMMITTEE','MEMBER'], su.role), u.full_name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/users")
    @PreAuthorize(MANAGE)
    @Transactional
    public Map<String, Object> addUser(@Valid @RequestBody UserRequest r) {
        long sid = TenantContext.require();
        String role = checkRole(r.role());
        if ("SUPER_ADMIN".equals(role)) requireSuperAdmin();
        String email = Accounts.email(r.email()), phone = Accounts.mobile(r.phone());
        Accounts.UserRef u = accounts.ensureUser(r.fullName(), email, phone, r.password());
        String current = jdbc.sql("select role from society_users where society_id = :sid and user_id = :u").param("sid", sid).param("u", u.id())
                .query(String.class).optional().orElse(null);
        if ("SUPER_ADMIN".equals(current)) requireSuperAdmin();
        jdbc.sql("""
                insert into society_users (society_id, user_id, role, designation) values (:sid, :u, :role, :d)
                on conflict (society_id, user_id) do update set role = excluded.role, designation = excluded.designation, is_active = true
                """).param("sid", sid).param("u", u.id()).param("role", role).param("d", blank(r.designation())).update();
        audit.log("USER_ADDED", "user", u.id(), Map.of("role", role));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("userId", u.id());
        out.put("temporaryPassword", u.temporaryPassword());
        return out;
    }

    @PutMapping("/users/{id}")
    @PreAuthorize(MANAGE)
    @Transactional
    public Map<String, Object> updateUser(@PathVariable long id, @RequestBody UserUpdate r) {
        long sid = TenantContext.require();
        Map<String, Object> cur = Rows.one(jdbc.sql("select role, is_active from society_users where society_id = :sid and user_id = :u for update")
                .param("sid", sid).param("u", id).query().listOfRows(), "User");
        String oldRole = (String) cur.get("role");
        String newRole = r.role() == null ? oldRole : checkRole(r.role());
        boolean newActive = r.active() == null ? (Boolean) cur.get("is_active") : r.active();
        boolean touchesSuper = "SUPER_ADMIN".equals(oldRole) || "SUPER_ADMIN".equals(newRole);
        if (touchesSuper && (!newRole.equals(oldRole) || !newActive)) requireSuperAdmin();
        if ("SUPER_ADMIN".equals(oldRole) && (!"SUPER_ADMIN".equals(newRole) || !newActive)) {
            long others = jdbc.sql("select count(*) from society_users where society_id = :sid and role = 'SUPER_ADMIN' and is_active and user_id <> :u")
                    .param("sid", sid).param("u", id).query(Long.class).single();
            if (others == 0) throw Rows.bad("The society must keep at least one active Super admin. Make someone else Super admin first.");
        }
        if (id == CurrentUser.id() && !newActive) throw Rows.bad("You cannot disable your own login");
        jdbc.sql("update society_users set role = :r, designation = coalesce(:d, designation), is_active = :a where society_id = :sid and user_id = :u")
            .param("r", newRole).param("d", r.designation() == null ? null : r.designation().trim()).param("a", newActive)
            .param("sid", sid).param("u", id).update();
        if (r.designation() != null && r.designation().isBlank()) {
            jdbc.sql("update society_users set designation = null where society_id = :sid and user_id = :u").param("sid", sid).param("u", id).update();
        }
        audit.log("USER_ACCESS_CHANGED", "user", id, Map.of("role", newRole, "active", newActive));
        return Map.of("status", "ok");
    }

    // ---------------------------------------------------------------- management committee
    @GetMapping("/committee")
    public List<Map<String, Object>> committee() {
        return jdbc.sql("""
                select u.id, u.full_name, u.email, u.phone, su.role, su.designation as title, su.is_active, su.committee_order, su.created_at, u.last_login_at,
                       (select string_agg(coalesce(p.wing || '-', '') || p.unit_no, ', ') from members m
                          join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                          join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                         where m.society_id = su.society_id and (m.user_id = u.id or lower(m.email) = lower(u.email))) as units
                from society_users su join users u on u.id = su.user_id
                where su.society_id = :sid and su.is_committee
                order by su.committee_order, array_position(array['Chairman','Vice Chairman','Secretary','Joint Secretary','Treasurer'], su.designation) nulls last, u.full_name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/committee")
    @PreAuthorize(MANAGE)
    @Transactional
    public Map<String, Object> addCommittee(@Valid @RequestBody CommitteeRequest r) {
        long sid = TenantContext.require();
        String role = checkRole(r.role());
        if ("MEMBER".equals(role)) throw Rows.bad("Choose an access role for the committee member");
        if ("SUPER_ADMIN".equals(role)) requireSuperAdmin();
        String email = Accounts.email(r.email());
        String phone = r.phone() == null || r.phone().isBlank() ? null : Accounts.mobile(r.phone());
        Accounts.UserRef u = accounts.ensureUser(r.fullName(), email, phone, null);
        String current = jdbc.sql("select role from society_users where society_id = :sid and user_id = :u").param("sid", sid).param("u", u.id())
                .query(String.class).optional().orElse(null);
        if ("SUPER_ADMIN".equals(current) && !"SUPER_ADMIN".equals(role)) requireSuperAdmin();
        jdbc.sql("""
                insert into society_users (society_id, user_id, role, designation, is_committee) values (:sid, :u, :role, :t, true)
                on conflict (society_id, user_id) do update set role = excluded.role, designation = excluded.designation, is_committee = true, is_active = true
                """).param("sid", sid).param("u", u.id()).param("role", role).param("t", r.title().trim()).update();
        // Link the login to their member record (if they own a unit) so they also see their own bills.
        jdbc.sql("update members set user_id = :u where society_id = :sid and user_id is null and lower(email) = lower(:e)")
            .param("u", u.id()).param("sid", sid).param("e", email).update();
        audit.log("COMMITTEE_MEMBER_ADDED", "user", u.id(), Map.of("title", r.title(), "role", role));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("userId", u.id());
        out.put("temporaryPassword", u.temporaryPassword());
        return out;
    }

    @PutMapping("/committee/{id}")
    @PreAuthorize(MANAGE)
    @Transactional
    public Map<String, Object> updateCommittee(@PathVariable long id, @RequestBody CommitteeUpdate r) {
        if (r.role() != null) updateUser(id, new UserUpdate(r.role(), r.title(), null));
        else if (r.title() != null) jdbc.sql("update society_users set designation = :t where society_id = :sid and user_id = :u")
                .param("t", r.title().trim()).param("sid", TenantContext.require()).param("u", id).update();
        if (r.order() != null) jdbc.sql("update society_users set committee_order = :o where society_id = :sid and user_id = :u")
                .param("o", r.order()).param("sid", TenantContext.require()).param("u", id).update();
        return Map.of("status", "ok");
    }

    /** Removes from the committee: the login keeps member access if they own a unit, otherwise it is disabled. */
    @DeleteMapping("/committee/{id}")
    @PreAuthorize(MANAGE)
    @Transactional
    public Map<String, Object> removeCommittee(@PathVariable long id) {
        long sid = TenantContext.require();
        boolean hasUnit = jdbc.sql("""
                select count(*) from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                where m.society_id = :sid and m.user_id = :u""").param("sid", sid).param("u", id).query(Long.class).single() > 0;
        updateUser(id, new UserUpdate("MEMBER", "", hasUnit));
        jdbc.sql("update society_users set is_committee = false where society_id = :sid and user_id = :u").param("sid", sid).param("u", id).update();
        audit.log("COMMITTEE_MEMBER_REMOVED", "user", id, Map.of());
        return Map.of("status", "removed", "keptMemberAccess", hasUnit);
    }

    // ---------------------------------------------------------------- approvals
    @GetMapping("/access-requests")
    public List<Map<String, Object>> requests(@RequestParam(defaultValue = "PENDING") String status) {
        return jdbc.sql("""
                select r.*, coalesce(p.wing || '-', '') || p.unit_no as unit, rb.full_name as requested_by_name, db.full_name as decided_by_name,
                       (select count(*) from approval_votes v where v.society_id = r.society_id and v.entity_type = 'access_request' and v.entity_id = r.id) as approvals,
                       (select string_agg(u.full_name, ', ') from approval_votes v join users u on u.id = v.user_id
                         where v.society_id = r.society_id and v.entity_type = 'access_request' and v.entity_id = r.id) as approved_by_names,
                       (select count(*) from society_users su2 where su2.society_id = r.society_id and su2.user_id = r.user_id and su2.is_active) > 0 as already_member,
                       (select count(*) from society_users su3 where su3.user_id = r.user_id and su3.is_active and su3.society_id <> r.society_id) as other_societies,
                       (select string_agg(m.full_name, ' & ') from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = r.society_id and pm.property_id = r.property_id and pm.to_date is null and pm.relation in ('OWNER','CO_OWNER')) as current_owners
                from access_requests r
                left join properties p on p.society_id = r.society_id and p.id = r.property_id
                left join users rb on rb.id = r.requested_by
                left join users db on db.id = r.decided_by
                where r.society_id = :sid and (:st = 'ALL' or r.status = :st)
                order by r.created_at desc limit 300
                """).param("sid", TenantContext.require()).param("st", status).query().listOfRows();
    }

    @GetMapping("/access-requests/count")
    public Map<String, Object> pendingCount() {
        return Map.of("pending", jdbc.sql("select count(*) from access_requests where society_id = :sid and status = 'PENDING'")
                .param("sid", TenantContext.require()).query(Long.class).single());
    }

    @PostMapping("/access-requests/{id}/approve")
    @PreAuthorize(APPROVE)
    @Transactional
    public Map<String, Object> approve(@PathVariable long id, @RequestBody(required = false) ApproveRequest body) {
        long sid = TenantContext.require();
        Map<String, Object> r = Rows.one(jdbc.sql("select * from access_requests where society_id = :sid and id = :id for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Request");
        if (!"PENDING".equals(r.get("status"))) throw Rows.bad("This request was already handled");
        Long propertyId = body != null && body.propertyId() != null ? body.propertyId()
                : r.get("property_id") == null ? null : ((Number) r.get("property_id")).longValue();
        if (propertyId == null) throw Rows.bad("Choose the unit this person belongs to");
        String relation = body != null && body.relation() != null ? body.relation() : (String) r.get("relation");
        if (!List.of("OWNER", "CO_OWNER", "FAMILY").contains(relation)) throw Rows.bad("Invalid relation");
        // Society approval rules: approver roles, maker / checker and number of approvals.
        Long maker = r.get("requested_by") != null ? ((Number) r.get("requested_by")).longValue()
                : r.get("user_id") != null ? ((Number) r.get("user_id")).longValue() : null;
        var outcome = policies.approve("FAMILY".equals(relation) ? "ACCESS_FAMILY" : "ACCESS_OWNER", "access_request", id, maker, null);
        if (!outcome.finalised()) {
            jdbc.sql("update access_requests set property_id = :p, relation = :rel where society_id = :sid and id = :id")
                .param("p", propertyId).param("rel", relation).param("sid", sid).param("id", id).update();
            audit.log("ACCESS_APPROVAL_RECORDED", "access_request", id, Map.of("approvals", outcome.approvals(), "required", outcome.required()));
            return ApprovalPolicyService.partial(outcome);
        }

        String name = (String) r.get("full_name"), email = (String) r.get("email"), phone = (String) r.get("phone");
        String temp = null;
        long userId;
        if (r.get("user_id") != null) {
            userId = ((Number) r.get("user_id")).longValue();
        } else {
            Accounts.UserRef u = accounts.ensureUser(name, email, phone, null);
            userId = u.id();
            temp = u.temporaryPassword();
        }
        long memberId = accounts.ensureMember(sid, name, email, phone, userId);
        accounts.link(sid, propertyId, memberId, relation, false, null);
        accounts.grantMember(sid, userId);
        jdbc.sql("""
                update access_requests set status = 'APPROVED', property_id = :p, relation = :rel, user_id = :u, decided_by = :by, decided_at = now()
                where society_id = :sid and id = :id
                """).param("p", propertyId).param("rel", relation).param("u", userId).param("by", CurrentUser.id())
            .param("sid", sid).param("id", id).update();
        audit.log("ACCESS_APPROVED", "access_request", id, Map.of("relation", relation, "propertyId", propertyId));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "APPROVED");
        out.put("email", email);
        out.put("temporaryPassword", temp);
        return out;
    }

    @PostMapping("/access-requests/{id}/reject")
    @PreAuthorize(APPROVE)
    @Transactional
    public Map<String, Object> reject(@PathVariable long id, @RequestBody(required = false) RejectRequest body) {
        String rel = jdbc.sql("select relation from access_requests where society_id = :sid and id = :id")
                .param("sid", TenantContext.require()).param("id", id).query(String.class).optional().orElse("OWNER");
        policies.requireApprover("FAMILY".equals(rel) ? "ACCESS_FAMILY" : "ACCESS_OWNER");
        int n = jdbc.sql("""
                update access_requests set status = 'REJECTED', note = :n, decided_by = :by, decided_at = now()
                where society_id = :sid and id = :id and status = 'PENDING'
                """).param("n", body == null ? null : blank(body.note())).param("by", CurrentUser.id())
            .param("sid", TenantContext.require()).param("id", id).update();
        if (n == 0) throw Rows.bad("This request was already handled");
        audit.log("ACCESS_REJECTED", "access_request", id, Map.of());
        return Map.of("status", "REJECTED");
    }

    // ---------------------------------------------------------------- approval rules
    @GetMapping("/approval-policies")
    public Map<String, Object> approvalPolicies() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("policies", policies.all());
        out.put("approverRoles", ApprovalPolicyService.APPROVER_CAPABLE);
        out.put("holders", jdbc.sql("select role, count(*) as n from society_users where society_id = :sid and is_active group by role")
                .param("sid", TenantContext.require()).query().listOfRows());
        return out;
    }

    @PutMapping("/approval-policies/{action}")
    @PreAuthorize(MANAGE)
    @Transactional
    public ApprovalPolicyService.Policy saveApprovalPolicy(@PathVariable String action, @RequestBody PolicyRequest r) {
        var p = policies.save(action, r.approverRoles(), Boolean.TRUE.equals(r.makerChecker()),
                r.approvalsRequired() == null ? 1 : r.approvalsRequired(), r.thresholdAmount());
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("roles", p.approverRoles());
        d.put("makerChecker", p.makerChecker());
        d.put("required", p.approvalsRequired());
        d.put("threshold", p.thresholdAmount());
        audit.log("APPROVAL_POLICY_CHANGED", "approval_policy", null, Map.of("action", action, "policy", d));
        return p;
    }

    // ---------------------------------------------------------------- helpers
    private static String checkRole(String role) {
        if (!Accounts.ROLES.contains(role)) throw Rows.bad("Invalid role");
        return role;
    }

    private void requireSuperAdmin() {
        String me = jdbc.sql("select role from society_users where society_id = :sid and user_id = :u and is_active")
                .param("sid", TenantContext.require()).param("u", CurrentUser.id()).query(String.class).optional().orElse("");
        if (!"SUPER_ADMIN".equals(me)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only a Super admin can grant or remove Super admin access");
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }
}
