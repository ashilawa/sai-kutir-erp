package com.saikutir.erp.admin;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class MemberController {

    record MemberRequest(@NotBlank String fullName, String phone, String email,
                         Long propertyId, String relation, Boolean primary) {}
    record LinkRequest(Long memberId, String relation, Boolean primary) {}

    private static final String CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final PasswordEncoder encoder;

    public MemberController(JdbcClient jdbc, AuditService audit, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.encoder = encoder;
    }

    @GetMapping("/members")
    public List<Map<String, Object>> list() {
        return jdbc.sql("""
                select m.id, m.full_name, m.phone, m.email, m.user_id is not null as has_login,
                       (m.phone is null or m.phone = '' or m.email is null or m.email = '') as missing_contact,
                       (select string_agg(coalesce(p.wing || '-', '') || p.unit_no || ' (' || pm.relation || ')', ', ')
                          from property_members pm join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                         where pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null) as units,
                       (select cast(json_agg(json_build_object('property_id', p.id, 'unit', coalesce(p.wing || '-', '') || p.unit_no, 'wing', p.wing,
                                 'relation', pm.relation, 'primary', pm.is_primary, 'from', pm.from_date, 'link_id', pm.id,
                                 'type', (select ut.name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type),
                                 'occupancy', p.occupancy) order by p.wing, p.unit_no) as text)
                          from property_members pm join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                         where pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null) as links_json,
                       (select min(p.wing) from property_members pm join properties p on p.society_id = pm.society_id and p.id = pm.property_id
                         where pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null) as wing,
                       (select min(case pm.relation when 'OWNER' then 1 when 'CO_OWNER' then 2 when 'FAMILY' then 3 else 4 end)
                          from property_members pm where pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null) as rel_rank,
                       (select su.role from society_users su where su.society_id = m.society_id and su.user_id = m.user_id) as login_role,
                       (select su.designation from society_users su where su.society_id = m.society_id and su.user_id = m.user_id and su.is_committee) as committee_title,
                       (select u.last_login_at from users u where u.id = m.user_id) as last_login_at
                from members m where m.society_id = :sid order by m.full_name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @GetMapping("/properties/{id}/members")
    public List<Map<String, Object>> ofProperty(@PathVariable long id) {
        return jdbc.sql("""
                select pm.id as link_id, m.id, m.full_name, m.phone, m.email, pm.relation, pm.is_primary, pm.from_date, pm.to_date
                from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                where pm.society_id = :sid and pm.property_id = :p order by pm.to_date nulls first, pm.relation
                """).param("sid", TenantContext.require()).param("p", id).query().listOfRows();
    }

    @PostMapping("/members")
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody MemberRequest r) {
        long sid = TenantContext.require();
        String phone = com.saikutir.erp.common.Accounts.mobile(r.phone()), email = com.saikutir.erp.common.Accounts.email(r.email());
        boolean dup = jdbc.sql("select count(*) from members where society_id = :sid and (lower(email) = :e or regexp_replace(coalesce(phone,''), '\\D', '', 'g') like '%' || :p)")
            .param("sid", sid).param("e", email).param("p", phone).query(Long.class).single() > 0;
        if (dup && r.propertyId() == null) throw Rows.bad("A member with this mobile or email already exists");
        long id = dup
            ? jdbc.sql("select id from members where society_id = :sid and (lower(email) = :e or regexp_replace(coalesce(phone,''), '\\D', '', 'g') like '%' || :p) order by id limit 1")
                .param("sid", sid).param("e", email).param("p", phone).query(Long.class).single()
            : jdbc.sql("insert into members (society_id, full_name, phone, email) values (:sid, :n, :p, :e) returning id")
                .param("sid", sid).param("n", r.fullName().trim()).param("p", phone).param("e", email).query(Long.class).single();
        if (r.propertyId() != null) link(sid, r.propertyId(), id, r.relation(), r.primary());
        audit.log("MEMBER_CREATED", "member", id, Map.of("name", r.fullName()));
        return Map.of("id", id);
    }

    @PostMapping("/properties/{id}/members")
    @Transactional
    public Map<String, Object> linkExisting(@PathVariable long id, @RequestBody LinkRequest r) {
        if (r.memberId() == null) throw Rows.bad("memberId is required");
        link(TenantContext.require(), id, r.memberId(), r.relation(), r.primary());
        audit.log("MEMBER_LINKED", "property", id, Map.of("memberId", r.memberId(), "relation", String.valueOf(r.relation())));
        return Map.of("status", "linked");
    }

    record MemberUpdate(@NotBlank String fullName, String phone, String email) {}

    @PutMapping("/members/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @Valid @RequestBody MemberUpdate r) {
        String phone = com.saikutir.erp.common.Accounts.mobile(r.phone()), email = com.saikutir.erp.common.Accounts.email(r.email());
        int n = jdbc.sql("update members set full_name = :n, phone = :p, email = :e where society_id = :sid and id = :id")
            .param("n", r.fullName().trim()).param("p", phone).param("e", email).param("sid", TenantContext.require()).param("id", id).update();
        if (n == 0) throw Rows.bad("Member not found");
        audit.log("MEMBER_UPDATED", "member", id, Map.of());
        return Map.of("status", "ok");
    }

    /** Moves a person out of a unit (sold, transferred, family member left). Their portal access ends if they have no other unit. */
    @PostMapping("/properties/{id}/members/{linkId}/end")
    @Transactional
    public Map<String, Object> endLink(@PathVariable long id, @PathVariable long linkId, @RequestParam(required = false) java.time.LocalDate date) {
        long sid = TenantContext.require();
        int n = jdbc.sql("update property_members set to_date = coalesce(cast(:d as date), current_date) where society_id = :sid and property_id = :p and id = :l and to_date is null")
            .param("d", date).param("sid", sid).param("p", id).param("l", linkId).update();
        if (n == 0) throw Rows.bad("Link not found");
        jdbc.sql("""
                update society_users su set is_active = false
                where su.society_id = :sid and su.role = 'MEMBER' and su.is_active
                  and not exists (select 1 from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                                  where m.society_id = su.society_id and m.user_id = su.user_id)
                """).param("sid", sid).update();
        audit.log("MEMBER_UNLINKED", "property", id, Map.of("linkId", linkId));
        return Map.of("status", "ended");
    }

    /** Creates (or links) a login so the member can use the member portal. Returns a temporary password once. */
    @PostMapping("/members/{id}/login")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> createLogin(@PathVariable long id) {
        long sid = TenantContext.require();
        var m = Rows.one(jdbc.sql("select id, full_name, email, user_id from members where society_id = :sid and id = :id")
                .param("sid", sid).param("id", id).query().listOfRows(), "Member");
        if (m.get("user_id") != null) throw Rows.bad("This member already has a login");
        String email = (String) m.get("email");
        if (email == null || email.isBlank()) throw Rows.bad("Add an email address to the member first");

        String temp = null;
        var existing = jdbc.sql("select id from users where lower(email) = lower(:e)").param("e", email).query(Long.class).optional();
        long uid;
        if (existing.isPresent()) {
            uid = existing.get();
        } else {
            temp = randomPassword();
            uid = jdbc.sql("insert into users (email, password_hash, full_name, phone) select :e, :h, full_name, phone from members where society_id = :sid and id = :id returning id")
                .param("e", email).param("h", encoder.encode(temp)).param("sid", sid).param("id", id).query(Long.class).single();
        }
        jdbc.sql("insert into society_users (society_id, user_id, role) values (:sid, :u, 'MEMBER') on conflict (society_id, user_id) do nothing")
            .param("sid", sid).param("u", uid).update();
        jdbc.sql("update members set user_id = :u where society_id = :sid and id = :id").param("u", uid).param("sid", sid).param("id", id).update();
        audit.log("MEMBER_LOGIN_CREATED", "member", id, Map.of("email", email));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("email", email);
        out.put("temporaryPassword", temp);
        return out;
    }

    private void link(long sid, long propertyId, long memberId, String relation, Boolean primary) {
        String rel = relation == null || relation.isBlank() ? "OWNER" : relation;
        if (!List.of("OWNER", "CO_OWNER", "FAMILY").contains(rel)) throw Rows.bad("Invalid relation — use Owner, Co-owner or Family");
        jdbc.sql("""
                insert into property_members (society_id, property_id, member_id, relation, is_primary, from_date)
                values (:sid, :p, :m, :rel, :prim, current_date)
                """).param("sid", sid).param("p", propertyId).param("m", memberId).param("rel", rel)
            .param("prim", Boolean.TRUE.equals(primary)).update();
    }

    private static String randomPassword() {
        SecureRandom r = new SecureRandom();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append(CHARS.charAt(r.nextInt(CHARS.length())));
        return sb.append("#7").toString();
    }
}
