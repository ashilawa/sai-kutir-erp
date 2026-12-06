package com.saikutir.erp.common;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.saikutir.erp.security.AuthUser;
import com.saikutir.erp.security.CurrentUser;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import java.util.Map;

@Service
public class AuditService {

    private final JdbcClient jdbc;
    private final ObjectMapper mapper;

    public AuditService(JdbcClient jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    public void log(String action, String entityType, Long entityId, Map<String, Object> details) {
        AuthUser u = CurrentUser.get();
        String json;
        try { json = mapper.writeValueAsString(details == null ? Map.of() : details); }
        catch (JsonProcessingException e) { json = "{}"; }
        jdbc.sql("""
                insert into audit_logs (society_id, user_id, action, entity_type, entity_id, details)
                values (cast(:sid as bigint), :uid, :action, :etype, cast(:eid as bigint), cast(:details as jsonb))
                """)
            .param("sid", u.societyId())
            .param("uid", u.userId())
            .param("action", action)
            .param("etype", entityType)
            .param("eid", entityId)
            .param("details", json)
            .update();
    }

    /** Sign-in / OTP / password events: platform-level rows (no society), written before anyone is authenticated. */
    public void logAuth(Long userId, String action, String ip, Map<String, Object> details) {
        Map<String, Object> d = new java.util.LinkedHashMap<>(details == null ? Map.of() : details);
        String json;
        try { json = mapper.writeValueAsString(d); }
        catch (JsonProcessingException e) { json = "{}"; }
        jdbc.sql("""
                insert into audit_logs (society_id, user_id, action, entity_type, entity_id, details, ip_address)
                values (null, cast(:uid as bigint), :action, 'auth', cast(:uid as bigint), cast(:details as jsonb), :ip)
                """).param("uid", userId).param("ip", ip).param("action", action).param("details", json).update();
    }
}
