package com.saikutir.erp.security;

import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Validates the bearer token. For society-scoped tokens the user's membership and the society's status are
 * re-checked against the database on EVERY request (so removing a user or suspending a society takes effect
 * immediately), and the role used is the one stored in the database, not the one in the token.
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    private final JwtService jwt;
    private final JdbcClient jdbc;

    public JwtAuthFilter(JwtService jwt, JdbcClient jdbc) {
        this.jwt = jwt;
        this.jdbc = jdbc;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        try {
            String header = req.getHeader("Authorization");
            if (header != null && header.startsWith("Bearer ")) {
                try {
                    authenticate(jwt.parse(header.substring(7)));
                } catch (Exception e) {
                    SecurityContextHolder.clearContext();
                    TenantContext.clear();
                }
            }
            chain.doFilter(req, res);
        } finally {
            TenantContext.clear();
            SecurityContextHolder.clearContext();
        }
    }

    private void authenticate(Claims claims) {
        long userId = Long.parseLong(claims.getSubject());
        boolean platformAdmin = Boolean.TRUE.equals(claims.get("pa", Boolean.class));
        Number sid = claims.get("sid", Number.class);

        // The user must still exist and be active, and the token must not have been revoked
        // (password change / reset / "sign out everywhere" bump users.token_version).
        Number tv = claims.get("tv", Number.class);
        boolean valid = jdbc.sql("select is_active and token_version = :tv from users where id = :id")
                .param("id", userId).param("tv", tv == null ? 0 : tv.intValue()).query(Boolean.class).optional().orElse(false);
        if (!valid) return;

        List<GrantedAuthority> authorities = new ArrayList<>();
        Long societyId = null;
        String role = null;

        if (sid != null) {
            Optional<String> r = jdbc.sql("""
                    select su.role from society_users su join societies s on s.id = su.society_id
                    where su.user_id = :u and su.society_id = :s and su.is_active and s.status = 'ACTIVE'
                    """).param("u", userId).param("s", sid.longValue()).query(String.class).optional();
            if (r.isEmpty()) return;               // membership revoked or society suspended
            societyId = sid.longValue();
            role = r.get();
            authorities.add(new SimpleGrantedAuthority("ROLE_" + role));
            authorities.add(new SimpleGrantedAuthority("ROLE_SOCIETY_USER"));
            TenantContext.set(societyId);
        }
        if (platformAdmin) authorities.add(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        authorities.add(new SimpleGrantedAuthority("ROLE_USER"));

        var principal = new AuthUser(userId, platformAdmin, societyId, role);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(principal, null, authorities));
    }
}
