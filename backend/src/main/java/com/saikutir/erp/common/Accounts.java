package com.saikutir.erp.common;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

/** Shared rules for logins and members: mobile / email validation, finding or creating users, granting member access. */
@Service
public class Accounts {

    public static final List<String> ROLES = List.of("SUPER_ADMIN", "ADMIN", "CHAIRMAN", "SECRETARY", "TREASURER", "ACCOUNTANT", "AUDITOR", "COMMITTEE", "MEMBER");
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final String CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    private final JdbcClient jdbc;
    private final PasswordEncoder encoder;

    public Accounts(JdbcClient jdbc, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.encoder = encoder;
    }

    /** Indian mobile number as 10 digits (strips +91, spaces, dashes). Throws if not a valid mobile. */
    public static String mobile(String raw) {
        String d = raw == null ? "" : raw.replaceAll("\\D", "");
        if (d.length() > 10 && (d.startsWith("91") || d.startsWith("0"))) d = d.substring(d.length() - 10);
        if (!d.matches("[6-9]\\d{9}")) throw Rows.bad("Enter a valid 10-digit mobile number");
        return d;
    }

    public static String email(String raw) {
        String e = raw == null ? "" : raw.trim().toLowerCase();
        if (!EMAIL.matcher(e).matches()) throw Rows.bad("Enter a valid email address");
        return e;
    }

    public static String randomPassword() {
        SecureRandom r = new SecureRandom();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 10; i++) sb.append(CHARS.charAt(r.nextInt(CHARS.length())));
        return sb.append("#7").toString();
    }

    public Optional<Long> findUser(String email, String phone) {
        return jdbc.sql("select id from users where lower(email) = lower(:e) or (cast(:p as text) is not null and phone = :p) order by (lower(email) = lower(:e)) desc limit 1")
                .param("e", email == null ? "" : email).param("p", phone).query(Long.class).optional();
    }

    /** Result of finding-or-creating a login. {@code temporaryPassword} is set only when a new user was created. */
    public record UserRef(long id, String temporaryPassword) {}

    public UserRef ensureUser(String fullName, String email, String phone, String password) {
        Optional<Long> existing = findUser(email, phone);
        if (existing.isPresent()) {
            jdbc.sql("update users set phone = coalesce(phone, :p) where id = :id and not exists (select 1 from users x where x.phone = :p and x.id <> :id)")
                .param("p", phone).param("id", existing.get()).update();
            return new UserRef(existing.get(), null);
        }
        String temp = password != null && password.length() >= 8 ? null : randomPassword();
        long id = jdbc.sql("insert into users (email, password_hash, full_name, phone) values (:e, :h, :n, :p) returning id")
                .param("e", email).param("h", encoder.encode(temp != null ? temp : password)).param("n", fullName.trim()).param("p", phone)
                .query(Long.class).single();
        return new UserRef(id, temp);
    }

    /** Gives the user resident access to the society (keeps a higher committee role if they already have one). */
    public void grantMember(long sid, long userId) {
        jdbc.sql("""
                insert into society_users (society_id, user_id, role) values (:sid, :u, 'MEMBER')
                on conflict (society_id, user_id) do update set is_active = true
                """).param("sid", sid).param("u", userId).update();
    }

    /** Finds the member record for this person in the society (by login, email or mobile) or creates one. */
    public long ensureMember(long sid, String fullName, String email, String phone, Long userId) {
        Optional<Long> m = jdbc.sql("""
                select id from members where society_id = :sid
                  and ((cast(:u as bigint) is not null and user_id = :u) or lower(email) = lower(:e) or (cast(:p as text) is not null and regexp_replace(coalesce(phone,''), '\\D', '', 'g') like '%' || :p))
                order by (user_id is not null) desc, id limit 1
                """).param("sid", sid).param("u", userId).param("e", email == null ? "" : email).param("p", phone).query(Long.class).optional();
        if (m.isPresent()) {
            jdbc.sql("""
                    update members set user_id = coalesce(user_id, :u), phone = coalesce(nullif(phone, ''), :p), email = coalesce(nullif(email, ''), :e)
                    where society_id = :sid and id = :id
                    """).param("u", userId).param("p", phone).param("e", email).param("sid", sid).param("id", m.get()).update();
            return m.get();
        }
        return jdbc.sql("insert into members (society_id, user_id, full_name, phone, email) values (:sid, :u, :n, :p, :e) returning id")
                .param("sid", sid).param("u", userId).param("n", fullName.trim()).param("p", phone).param("e", email).query(Long.class).single();
    }

    /** Links a member to a unit unless an identical active link exists. */
    public void link(long sid, long propertyId, long memberId, String relation, boolean primary, java.time.LocalDate from) {
        jdbc.sql("""
                insert into property_members (society_id, property_id, member_id, relation, is_primary, from_date)
                select :sid, :p, :m, :rel, :prim, coalesce(cast(:d as date), current_date)
                where not exists (select 1 from property_members where society_id = :sid and property_id = :p and member_id = :m and to_date is null)
                """).param("sid", sid).param("p", propertyId).param("m", memberId).param("rel", relation)
            .param("prim", primary).param("d", from).update();
    }

    /** Removes resident access for logins that no longer have any current unit in the society. */
    public int revokeOrphanMembers(long sid) {
        return jdbc.sql("""
                update society_users su set is_active = false
                where su.society_id = :sid and su.role = 'MEMBER' and su.is_active
                  and not exists (select 1 from members m join property_members pm on pm.society_id = m.society_id and pm.member_id = m.id and pm.to_date is null
                                  where m.society_id = su.society_id and m.user_id = su.user_id)
                """).param("sid", sid).update();
    }
}
