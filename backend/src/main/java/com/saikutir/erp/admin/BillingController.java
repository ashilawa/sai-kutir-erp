package com.saikutir.erp.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api/admin/billing")
public class BillingController {

    record ChargeHeadRequest(@NotBlank String code, @NotBlank String name, String calcType, @NotNull Long incomeAccountId,
                             Boolean gstApplicable, BigDecimal gstRate, String hsnSac, Boolean recurring, Boolean active) {}
    record RateRequest(String propertyType, Long propertyId, @NotNull BigDecimal rate, LocalDate effectiveFrom) {}
    record CycleRequest(@NotBlank String name, @NotBlank String frequency, @NotNull LocalDate periodStart,
                        @NotNull LocalDate periodEnd, @NotNull LocalDate billDate, @NotNull LocalDate dueDate) {}
    record AdhocItem(Long chargeHeadId, Long incomeAccountId, String description, @NotNull BigDecimal amount, BigDecimal gstRate) {}
    record AdhocBillRequest(@NotNull Long propertyId, @NotNull LocalDate billDate, @NotNull LocalDate dueDate,
                            @NotEmpty List<AdhocItem> items, String remarks) {}

    private final JdbcClient jdbc;
    private final ObjectMapper mapper;
    private final AuditService audit;

    public BillingController(JdbcClient jdbc, ObjectMapper mapper, AuditService audit) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.audit = audit;
    }

    // ------------------------------------------------------------ charge heads & rates
    @GetMapping("/charge-heads")
    public List<Map<String, Object>> chargeHeads() {
        return jdbc.sql("""
                select ch.*, a.name as income_account_name from charge_heads ch
                join accounts a on a.society_id = ch.society_id and a.id = ch.income_account_id
                where ch.society_id = :sid order by ch.sort_order, ch.name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/charge-heads")
    @Transactional
    public Map<String, Object> createHead(@Valid @RequestBody ChargeHeadRequest r) {
        String calc = r.calcType() == null ? "FIXED" : r.calcType();
        if (!List.of("FIXED", "PER_SQFT").contains(calc)) throw Rows.bad("calcType must be FIXED or PER_SQFT");
        long id = jdbc.sql("""
                insert into charge_heads (society_id, code, name, calc_type, income_account_id, gst_applicable, gst_rate, hsn_sac, is_recurring)
                values (:sid, :code, :name, :calc, :acc, :gst, :rate, :hsn, :rec) returning id
                """)
            .param("sid", TenantContext.require()).param("code", r.code().trim().toUpperCase()).param("name", r.name().trim())
            .param("calc", calc).param("acc", r.incomeAccountId()).param("gst", Boolean.TRUE.equals(r.gstApplicable()))
            .param("rate", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate()).param("hsn", PropertyController.blankToNull(r.hsnSac()))
            .param("rec", r.recurring() == null || r.recurring()).query(Long.class).single();
        audit.log("CHARGE_HEAD_CREATED", "charge_head", id, Map.of("code", r.code()));
        return Map.of("id", id);
    }

    @PutMapping("/charge-heads/{id}")
    @Transactional
    public Map<String, Object> updateHead(@PathVariable long id, @Valid @RequestBody ChargeHeadRequest r) {
        int n = jdbc.sql("""
                update charge_heads set name = :name, calc_type = :calc, income_account_id = :acc, gst_applicable = :gst,
                       gst_rate = :rate, hsn_sac = :hsn, is_recurring = :rec, is_active = coalesce(:active, is_active)
                where society_id = :sid and id = :id
                """)
            .param("sid", TenantContext.require()).param("id", id).param("name", r.name().trim())
            .param("calc", r.calcType() == null ? "FIXED" : r.calcType()).param("acc", r.incomeAccountId())
            .param("gst", Boolean.TRUE.equals(r.gstApplicable())).param("rate", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate())
            .param("hsn", PropertyController.blankToNull(r.hsnSac())).param("rec", r.recurring() == null || r.recurring())
            .param("active", r.active()).update();
        if (n == 0) throw Rows.bad("Charge head not found");
        audit.log("CHARGE_HEAD_UPDATED", "charge_head", id, Map.of("code", r.code()));
        return Map.of("id", id);
    }

    @GetMapping("/charge-heads/{id}/rates")
    public List<Map<String, Object>> rates(@PathVariable long id) {
        return jdbc.sql("""
                select cr.id, cr.property_type, cr.property_id, p.unit_no, cr.rate, cr.effective_from, cr.effective_to
                from charge_rates cr left join properties p on p.society_id = cr.society_id and p.id = cr.property_id
                where cr.society_id = :sid and cr.charge_head_id = :h order by cr.effective_from desc, cr.id desc
                """).param("sid", TenantContext.require()).param("h", id).query().listOfRows();
    }

    @PostMapping("/charge-heads/{id}/rates")
    @Transactional
    public Map<String, Object> addRate(@PathVariable long id, @Valid @RequestBody RateRequest r) {
        if (r.propertyType() != null && r.propertyId() != null) throw Rows.bad("Choose either a property type or a single property, not both");
        long rid = jdbc.sql("""
                insert into charge_rates (society_id, charge_head_id, property_type, property_id, rate, effective_from)
                values (:sid, :h, :type, :p, :rate, coalesce(:from, date '2000-01-01')) returning id
                """)
            .param("sid", TenantContext.require()).param("h", id).param("type", PropertyController.blankToNull(r.propertyType()))
            .param("p", r.propertyId()).param("rate", r.rate()).param("from", r.effectiveFrom()).query(Long.class).single();
        audit.log("CHARGE_RATE_ADDED", "charge_head", id, Map.of("rate", r.rate()));
        return Map.of("id", rid);
    }

    @DeleteMapping("/charge-heads/{id}/rates/{rateId}")
    public Map<String, Object> deleteRate(@PathVariable long id, @PathVariable long rateId) {
        jdbc.sql("delete from charge_rates where society_id = :sid and charge_head_id = :h and id = :r")
            .param("sid", TenantContext.require()).param("h", id).param("r", rateId).update();
        return Map.of("status", "deleted");
    }

    // ------------------------------------------------------------------ cycles
    @GetMapping("/cycles")
    public List<Map<String, Object>> cycles() {
        return jdbc.sql("""
                select c.*, (select count(*) from bills b where b.society_id = c.society_id and b.billing_cycle_id = c.id and b.status <> 'CANCELLED') as bill_count,
                       (select coalesce(sum(total), 0) from bills b where b.society_id = c.society_id and b.billing_cycle_id = c.id and b.status <> 'CANCELLED') as billed_total
                from billing_cycles c where c.society_id = :sid order by c.period_start desc
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/cycles")
    @Transactional
    public Map<String, Object> createCycle(@Valid @RequestBody CycleRequest r) {
        if (!List.of("MONTHLY", "QUARTERLY").contains(r.frequency())) throw Rows.bad("frequency must be MONTHLY or QUARTERLY");
        if (r.periodEnd().isBefore(r.periodStart())) throw Rows.bad("Period end is before period start");
        long sid = TenantContext.require();
        Long fy = jdbc.sql("select id from financial_years where society_id = :sid and :d between start_date and end_date")
                .param("sid", sid).param("d", r.periodStart()).query(Long.class).optional().orElse(null);
        if (fy == null) throw Rows.bad("No financial year covers " + r.periodStart());
        long id = jdbc.sql("""
                insert into billing_cycles (society_id, financial_year_id, name, frequency, period_start, period_end, bill_date, due_date)
                values (:sid, :fy, :name, :freq, :ps, :pe, :bd, :dd) returning id
                """)
            .param("sid", sid).param("fy", fy).param("name", r.name().trim()).param("freq", r.frequency())
            .param("ps", r.periodStart()).param("pe", r.periodEnd()).param("bd", r.billDate()).param("dd", r.dueDate())
            .query(Long.class).single();
        audit.log("BILLING_CYCLE_CREATED", "billing_cycle", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    /** Creates one bill per active property, posts the accounting entries. Safe to run again: billed units are skipped. */
    @PostMapping("/cycles/{id}/generate")
    @PreAuthorize("hasAnyRole('CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> generate(@PathVariable long id) {
        int n = jdbc.sql("select generate_cycle_bills(:sid, :c, :u)")
                .param("sid", TenantContext.require()).param("c", id).param("u", CurrentUser.id())
                .query(Integer.class).single();
        audit.log("BILLS_GENERATED", "billing_cycle", id, Map.of("billsCreated", n));
        return Map.of("billsCreated", n);
    }

    // ------------------------------------------------------------------- bills
    @GetMapping("/bills")
    public List<Map<String, Object>> bills(@RequestParam(required = false) Long cycleId,
                                           @RequestParam(required = false) Long propertyId,
                                           @RequestParam(required = false) String status) {
        return jdbc.sql("""
                select b.id, b.bill_no, b.bill_type, b.bill_date, b.due_date, b.subtotal, b.cgst, b.sgst, b.total,
                       b.paid_amount, b.total - b.paid_amount as balance, b.status, b.billing_cycle_id,
                       p.id as property_id, coalesce(p.wing || '-', '') || p.unit_no as unit
                from bills b join properties p on p.society_id = b.society_id and p.id = b.property_id
                where b.society_id = :sid
                  and (cast(:cycle as bigint) is null or b.billing_cycle_id = :cycle)
                  and (cast(:prop as bigint) is null or b.property_id = :prop)
                  and (cast(:status as text) is null or b.status = :status)
                order by b.bill_date desc, b.id desc limit 1000
                """)
            .param("sid", TenantContext.require()).param("cycle", cycleId).param("prop", propertyId).param("status", status)
            .query().listOfRows();
    }

    @GetMapping("/bills/{id}")
    public Map<String, Object> bill(@PathVariable long id) {
        return billDetail(jdbc, TenantContext.require(), id, null);
    }

    @PostMapping("/bills/adhoc")
    @Transactional
    public Map<String, Object> adhoc(@Valid @RequestBody AdhocBillRequest r) throws JsonProcessingException {
        List<Map<String, Object>> items = new ArrayList<>();
        for (AdhocItem it : r.items()) {
            if (it.amount().signum() <= 0) throw Rows.bad("Item amounts must be positive");
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("charge_head_id", it.chargeHeadId());
            m.put("income_account_id", it.incomeAccountId());
            m.put("description", it.description());
            m.put("amount", it.amount());
            m.put("gst_rate", it.gstRate());
            items.add(m);
        }
        long id = jdbc.sql("select create_adhoc_bill(:sid, :p, :bd, :dd, cast(:items as jsonb), :u, :rem)")
                .param("sid", TenantContext.require()).param("p", r.propertyId()).param("bd", r.billDate()).param("dd", r.dueDate())
                .param("items", mapper.writeValueAsString(items)).param("u", CurrentUser.id()).param("rem", r.remarks())
                .query(Long.class).single();
        audit.log("ADHOC_BILL_CREATED", "bill", id, Map.of("propertyId", r.propertyId()));
        return Map.of("id", id);
    }

    /** Shared with the member portal. When onlyPropertyIds is given the bill must belong to one of them. */
    static Map<String, Object> billDetail(JdbcClient jdbc, long sid, long id, Collection<Long> onlyPropertyIds) {
        Map<String, Object> bill = Rows.one(jdbc.sql("""
                select b.*, b.total - b.paid_amount as balance, coalesce(p.wing || '-', '') || p.unit_no as unit, p.area_sqft,
                       s.name as society_name, ss.gstin
                from bills b
                join properties p on p.society_id = b.society_id and p.id = b.property_id
                join societies s on s.id = b.society_id
                join society_settings ss on ss.society_id = b.society_id
                where b.society_id = :sid and b.id = :id
                """).param("sid", sid).param("id", id).query().listOfRows(), "Bill");
        if (onlyPropertyIds != null && !onlyPropertyIds.contains(((Number) bill.get("property_id")).longValue())) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN, "Not your bill");
        }
        bill = new LinkedHashMap<>(bill);
        bill.put("items", jdbc.sql("""
                select description, quantity, rate, amount, gst_rate, cgst, sgst, hsn_sac
                from bill_items where society_id = :sid and bill_id = :id order by id
                """).param("sid", sid).param("id", id).query().listOfRows());
        return bill;
    }
}
