package com.saikutir.erp.registers;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/** Due alerts (AMC renewals, investment maturities) for the dashboard and the sign-in reminder; alert settings. */
@RestController
@RequestMapping("/api/admin/due-alerts")
public class DueAlertController {

    record SettingsRequest(Integer days, Boolean email, Boolean whatsapp) {}

    private final DueAlertService alerts;
    private final JdbcClient jdbc;
    private final AuditService audit;

    public DueAlertController(DueAlertService alerts, JdbcClient jdbc, AuditService audit) {
        this.alerts = alerts;
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @GetMapping
    public Map<String, Object> list() {
        long sid = TenantContext.require();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("days", alerts.alertDays(sid));
        out.put("items", alerts.dueItems(sid));
        return out;
    }

    @GetMapping("/settings")
    public Map<String, Object> settings() {
        return alerts.settings(TenantContext.require());
    }

    @PutMapping("/settings")
    @Transactional
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    public Map<String, Object> save(@RequestBody SettingsRequest r) {
        long sid = TenantContext.require();
        if (r.days() != null && (r.days() < 7 || r.days() > 180)) throw Rows.bad("Alert window must be 7 to 180 days");
        if (Boolean.TRUE.equals(r.whatsapp())) throw Rows.bad("WhatsApp alerts need a WhatsApp Business API integration, which is not set up yet");
        jdbc.sql("""
                update society_settings set due_alert_days = coalesce(:d, due_alert_days), due_alert_email = coalesce(:e, due_alert_email),
                       due_alert_whatsapp = false
                where society_id = :sid""")
            .param("d", r.days()).param("e", r.email()).param("sid", sid).update();
        Map<String, Object> d = new HashMap<>();
        if (r.days() != null) d.put("days", r.days());
        if (r.email() != null) d.put("email", r.email());
        audit.log("DUE_ALERT_SETTINGS", "society_settings", sid, d);
        return alerts.settings(sid);
    }
}
