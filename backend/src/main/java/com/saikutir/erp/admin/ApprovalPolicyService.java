package com.saikutir.erp.admin;

import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.sql.Array;
import java.util.*;

/**
 * Per-society approval rules for the four things that change who can see the books or what is in them:
 * resident access (owner / co-owner, and family), expenses, and bill adjustments (credit / debit notes).
 * <ul>
 *   <li>approver roles – which roles may approve or reject;</li>
 *   <li>maker / checker – the person who created the item may not approve it;</li>
 *   <li>approvals required (1–3) – distinct approvers needed, optionally only above an amount threshold.</li>
 * </ul>
 * Every approval is a row in approval_votes; the item is finalised when enough distinct approvers have signed.
 */
@Service
public class ApprovalPolicyService {

    public static final List<String> ACTIONS = List.of("ACCESS_OWNER", "ACCESS_FAMILY", "EXPENSE", "ADJUSTMENT");
    /** Roles that can ever approve (Auditor, Committee and Member are view-only by design). */
    public static final List<String> APPROVER_CAPABLE = List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "SECRETARY", "TREASURER", "ACCOUNTANT");

    public record Policy(String action, List<String> approverRoles, boolean makerChecker, int approvalsRequired, BigDecimal thresholdAmount, boolean custom) {}
    public record Outcome(boolean finalised, int approvals, int required) {}

    private static final Map<String, Policy> DEFAULTS = Map.of(
            "ACCESS_OWNER", new Policy("ACCESS_OWNER", List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "SECRETARY"), false, 1, null, false),
            "ACCESS_FAMILY", new Policy("ACCESS_FAMILY", List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "SECRETARY"), false, 1, null, false),
            "EXPENSE", new Policy("EXPENSE", List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "TREASURER"), false, 1, null, false),
            "ADJUSTMENT", new Policy("ADJUSTMENT", List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "SECRETARY", "TREASURER"), false, 1, null, false));

    private final JdbcClient jdbc;

    public ApprovalPolicyService(JdbcClient jdbc) { this.jdbc = jdbc; }

    public List<Policy> all() { return ACTIONS.stream().map(this::policy).toList(); }

    public Policy policy(String action) {
        return jdbc.sql("select * from approval_policies where society_id = :sid and action = :a")
                .param("sid", TenantContext.require()).param("a", action).query().listOfRows().stream().findFirst()
                .map(r -> new Policy(action, roles(r.get("approver_roles")), (Boolean) r.get("maker_checker"),
                        ((Number) r.get("approvals_required")).intValue(), (BigDecimal) r.get("threshold_amount"), true))
                .orElse(DEFAULTS.get(action));
    }

    public Policy save(String action, List<String> roles, boolean makerChecker, int required, BigDecimal threshold) {
        if (!ACTIONS.contains(action)) throw Rows.bad("Unknown approval type");
        List<String> clean = roles == null ? List.of() : roles.stream().filter(APPROVER_CAPABLE::contains).distinct().toList();
        if (clean.isEmpty()) throw Rows.bad("Choose at least one approver role");
        if (required < 1 || required > 3) throw Rows.bad("Approvals required must be 1, 2 or 3");
        if (threshold != null && threshold.signum() < 0) throw Rows.bad("Threshold cannot be negative");
        long sid = TenantContext.require();
        long approvers = jdbc.sql("select count(distinct user_id) from society_users where society_id = :sid and is_active and role in (:r)")
                .param("sid", sid).param("r", clean).query(Long.class).single();
        if (approvers < required)
            throw Rows.bad("Only " + approvers + " active user(s) hold these roles, fewer than the " + required + " approvals required");
        jdbc.sql("""
                insert into approval_policies (society_id, action, approver_roles, maker_checker, approvals_required, threshold_amount, updated_by, updated_at)
                values (:sid, :a, cast(:roles as text[]), :mc, :req, :th, :u, now())
                on conflict (society_id, action) do update set approver_roles = excluded.approver_roles, maker_checker = excluded.maker_checker,
                    approvals_required = excluded.approvals_required, threshold_amount = excluded.threshold_amount,
                    updated_by = excluded.updated_by, updated_at = now()
                """).param("sid", sid).param("a", action).param("roles", "{" + String.join(",", clean) + "}").param("mc", makerChecker)
            .param("req", required).param("th", threshold).param("u", CurrentUser.id()).update();
        return policy(action);
    }

    /** Throws 403 unless the current user's role may decide items of this type. */
    public Policy requireApprover(String action) {
        Policy p = policy(action);
        String role = CurrentUser.get().role();
        if (!p.approverRoles().contains(role))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Under this society's approval rules only " + label(p.approverRoles()) + " can decide this");
        return p;
    }

    /**
     * Records the current user's approval of an item and says whether it is now fully approved.
     * @param makerId who created the item (for maker / checker); null when not applicable
     * @param amount  the item's amount (for the threshold); null when not applicable
     */
    public Outcome approve(String action, String entityType, long entityId, Long makerId, BigDecimal amount) {
        Policy p = requireApprover(action);
        AuthUser me = CurrentUser.get();
        if (p.makerChecker() && makerId != null && makerId == me.userId())
            throw Rows.bad("Maker / checker rule: you created this, so another approver must approve it");
        int need = p.thresholdAmount() != null && amount != null && amount.compareTo(p.thresholdAmount()) <= 0 ? 1 : p.approvalsRequired();
        long sid = TenantContext.require();
        int added = jdbc.sql("""
                insert into approval_votes (society_id, entity_type, entity_id, user_id, role) values (:sid, :t, :id, :u, :r)
                on conflict (society_id, entity_type, entity_id, user_id) do nothing
                """).param("sid", sid).param("t", entityType).param("id", entityId).param("u", me.userId()).param("r", me.role()).update();
        int have = count(entityType, entityId);
        if (added == 0 && have < need) throw Rows.bad("You have already approved this; it needs " + (need - have) + " more approver(s)");
        return new Outcome(have >= need, have, need);
    }

    public int count(String entityType, long entityId) {
        return jdbc.sql("select count(*) from approval_votes where society_id = :sid and entity_type = :t and entity_id = :id")
                .param("sid", TenantContext.require()).param("t", entityType).param("id", entityId).query(Integer.class).single();
    }

    /** The JSON reply for an approval that still needs more approvers. */
    public static Map<String, Object> partial(Outcome o) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("status", "PENDING");
        m.put("approvals", o.approvals());
        m.put("required", o.required());
        m.put("message", "Approval recorded (" + o.approvals() + " of " + o.required() + "). Waiting for another approver.");
        return m;
    }

    private static List<String> roles(Object v) {
        try {
            if (v instanceof Array a) return Arrays.asList((String[]) a.getArray());
        } catch (Exception ignored) { }
        if (v instanceof String[] s) return Arrays.asList(s);
        return List.of();
    }

    private static String label(List<String> roles) {
        return String.join(", ", roles.stream().map(r -> r.charAt(0) + r.substring(1).toLowerCase().replace('_', ' ')).toList());
    }
}
