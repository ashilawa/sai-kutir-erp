package com.saikutir.erp.admin;

import org.springframework.jdbc.core.simple.JdbcClient;

import java.util.Collection;
import java.util.List;
import java.util.Map;

/** Read helpers shared by the admin and member controllers. */
public final class BillView {
    private BillView() {}

    public static Map<String, Object> detail(JdbcClient jdbc, long sid, long id, Collection<Long> onlyPropertyIds) {
        return BillingController.billDetail(jdbc, sid, id, onlyPropertyIds);
    }

    public static List<Map<String, Object>> ledger(JdbcClient jdbc, long sid, long propertyId) {
        return ReportController.ledger(jdbc, sid, propertyId);
    }
}
