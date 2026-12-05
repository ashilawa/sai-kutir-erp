package com.saikutir.erp.admin;

import com.saikutir.erp.security.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;

/**
 * Bill scheduler: every morning (and at start-up) generates the cycles whose "generate automatically on" date has come,
 * either as final bills or as proforma bills for review, depending on the cycle's mode.
 */
@Component
public class BillScheduler {

    private static final Logger log = LoggerFactory.getLogger(BillScheduler.class);
    private final JdbcClient jdbc;
    private final TransactionTemplate tx;

    public BillScheduler(JdbcClient jdbc, TransactionTemplate tx) {
        this.jdbc = jdbc;
        this.tx = tx;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void onStart() { runDue(); }

    @Scheduled(cron = "0 15 6 * * *")
    public void daily() { runDue(); }

    /** @return number of cycles processed */
    public int runDue() {
        int done = 0;
        List<Long> societies = jdbc.sql("select id from societies where status = 'ACTIVE'").query(Long.class).list();
        for (Long sid : societies) {
            TenantContext.set(sid);
            try {
                done += runFor(sid);
            } finally {
                TenantContext.clear();
            }
        }
        return done;
    }

    /** Runs the due cycles of one society; the caller must have set the tenant context. */
    public int runFor(long sid) {
        int done = 0;
        {
            {
                List<Map<String, Object>> due = jdbc.sql("""
                        select id, name, generate_mode from billing_cycles
                        where society_id = :sid and auto_generate_on <= current_date and auto_run_at is null and status in ('DRAFT','PROFORMA')
                        order by period_start""").param("sid", sid).query().listOfRows();
                for (Map<String, Object> c : due) {
                    long id = ((Number) c.get("id")).longValue();
                    boolean proforma = "PROFORMA".equals(c.get("generate_mode"));
                    String result;
                    try {
                        Integer n = tx.execute(s -> jdbc.sql(proforma ? "select generate_proforma_bills(:sid, :c, null)" : "select generate_cycle_bills(:sid, :c, null)")
                                .param("sid", sid).param("c", id).query(Integer.class).single());
                        result = (proforma ? "Proforma ready: " : "Bills generated: ") + n;
                    } catch (Exception e) {
                        result = "Failed: " + rootMessage(e);
                        log.warn("Scheduled billing for cycle {} failed: {}", id, result);
                    }
                    String r = result;
                    tx.executeWithoutResult(s -> jdbc.sql("update billing_cycles set auto_run_at = now(), auto_run_result = :r where society_id = :sid and id = :c")
                            .param("r", r).param("sid", sid).param("c", id).update());
                    done++;
                }
            }
        }
        return done;
    }

    private static String rootMessage(Throwable e) {
        while (e.getCause() != null) e = e.getCause();
        String m = e.getMessage() == null ? e.toString() : e.getMessage();
        return m.length() > 200 ? m.substring(0, 200) : m;
    }
}
