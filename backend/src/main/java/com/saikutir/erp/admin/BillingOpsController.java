package com.saikutir.erp.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.notify.NotificationService;
import com.saikutir.erp.notify.NotificationTemplates;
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
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * Billing operations: schemes (separate residential / commercial setups), notes, construction-cost settings,
 * meter readings, scheduler, proforma & posting, bulk ad-hoc bills, bill e-mails, outstanding, cancellation,
 * adjustments, deferments, reminders, receipt import, parking data and non-member billing.
 */
@RestController
@RequestMapping("/api/admin/billing")
public class BillingOpsController {

    static final String COMMITTEE = "hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')";
    /** Coarse gate; the society's approval rules decide who may approve adjustments. */
    static final String APPROVER = "hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')";
    static final String OWNERS = """
            coalesce(p.bill_to_name, (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name)
               from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
              where pm.society_id = p.society_id and pm.property_id = p.id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null))""";
    static final String UNIT = "coalesce(p.wing || '-', '') || p.unit_no";

    record SchemeRequest(@NotBlank String name, List<String> unitTypes, String frequency, Integer dueDays, String notes, Boolean active) {}
    record NotesRequest(String societyNotes, List<SchemeNote> schemes) {}
    record SchemeNote(@NotNull Long id, String notes) {}
    record CostRequest(BigDecimal societyCostPerSqft, List<TypeCost> unitTypes) {}
    record TypeCost(@NotBlank String code, BigDecimal costPerSqft) {}
    record UnitCost(BigDecimal cost) {}
    record Reading(@NotNull Long propertyId, BigDecimal previous, BigDecimal current) {}
    record ReadingsRequest(@NotNull Long cycleId, @NotNull Long headId, @NotNull List<Reading> readings) {}
    record ScheduleRequest(LocalDate autoGenerateOn, String generateMode) {}
    record PlanRequest(Long schemeId, @NotBlank String frequency, @NotNull LocalDate fromDate, Integer cycles, Integer billDay,
                       Integer dueDays, Boolean schedule, String generateMode) {}
    record AdhocLine(Long chargeHeadId, Long incomeAccountId, String description, @NotNull BigDecimal amount) {}
    record BulkAdhocRequest(@NotEmpty List<Long> propertyIds, @NotNull LocalDate billDate, @NotNull LocalDate dueDate,
                            @NotEmpty List<AdhocLine> items, String remarks) {}
    record EmailRequest(List<Long> billIds, Long cycleId) {}
    record CancelRequest(@NotBlank String reason) {}
    record AdjustmentRequest(@NotNull Long propertyId, Long billId, @NotBlank String kind, @NotNull Long accountId,
                             @NotNull BigDecimal amount, LocalDate date, @NotBlank String reason) {}
    record DefermentRequest(@NotNull Long propertyId, LocalDate fromDate, @NotNull LocalDate untilDate, BigDecimal amount,
                            Boolean waiveInterest, Boolean skipReminders, @NotBlank String reason) {}
    record ReminderRequest(BigDecimal minAmount, List<Long> propertyIds, String message, Boolean overdueOnly) {}
    record ImportRequest(@NotBlank String csv, Boolean commit, Long bankAccountId) {}
    record ParkingImportRequest(@NotBlank String csv, Boolean commit, Boolean replace) {}
    record PartyRequest(@NotBlank String name, String phone, String email, String gstin, String address, Boolean active) {}
    record NmItemRequest(@NotBlank String name, @NotNull BigDecimal rate, String unitLabel, @NotNull Long incomeAccountId,
                         BigDecimal gstRate, String hsnSac, Boolean active) {}
    record NmLine(Long itemId, @NotBlank String description, BigDecimal quantity, @NotNull BigDecimal rate,
                  BigDecimal gstRate, Long incomeAccountId) {}
    record NmBillRequest(@NotNull Long partyId, @NotNull LocalDate billDate, @NotNull LocalDate dueDate, @NotEmpty List<NmLine> items, String remarks) {}
    record NmReceiptRequest(@NotNull LocalDate date, @NotNull BigDecimal amount, @NotBlank String mode, String reference, Long bankAccountId) {}

    private final JdbcClient jdbc;
    private final ObjectMapper mapper;
    private final AuditService audit;
    private final NotificationService notify;
    private final BillScheduler scheduler;
    private final ApprovalPolicyService policies;

    public BillingOpsController(JdbcClient jdbc, ObjectMapper mapper, AuditService audit, NotificationService notify, BillScheduler scheduler,
                                ApprovalPolicyService policies) {
        this.policies = policies;
        this.scheduler = scheduler;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.audit = audit;
        this.notify = notify;
    }

    private static long sid() { return TenantContext.require(); }
    private static String blank(String s) { return s == null || s.isBlank() ? null : s.trim(); }

    // ================================================================ summary for the billing hub
    @GetMapping("/summary")
    public Map<String, Object> summary() {
        return jdbc.sql("""
                select (select count(*) from billing_schemes where society_id = :sid and is_active) as schemes,
                       (select count(*) from billing_cycles where society_id = :sid and auto_generate_on is not null and status in ('DRAFT','PROFORMA')) as scheduled,
                       (select count(distinct billing_cycle_id) from proforma_bills where society_id = :sid) as proforma_cycles,
                       (select count(*) from bills where society_id = :sid and status in ('OPEN','PARTIAL')) as unpaid_bills,
                       (select coalesce(sum(total - paid_amount), 0) from bills where society_id = :sid and status in ('OPEN','PARTIAL')) as outstanding,
                       (select count(*) from bills where society_id = :sid and status = 'PAID') as paid_bills,
                       (select count(*) from bills where society_id = :sid and status = 'CANCELLED') as cancelled_bills,
                       (select count(*) from bills where society_id = :sid and status <> 'CANCELLED') as all_bills,
                       (select count(*) from expenses where society_id = :sid and status = 'DRAFT')
                         + (select count(*) from bill_adjustments where society_id = :sid and status = 'PENDING') as pending_vouchers,
                       (select count(*) from bill_adjustments where society_id = :sid) as adjustments,
                       (select count(*) from bill_deferments where society_id = :sid and status = 'ACTIVE') as deferments,
                       (select count(*) from vehicles where society_id = :sid and is_active) as vehicles,
                       (select count(*) from non_member_bills where society_id = :sid and status in ('OPEN','PARTIAL')) as nm_open,
                       (select count(*) from non_member_items where society_id = :sid and is_active) as nm_items,
                       (select count(*) from payment_claims where society_id = :sid and status = 'PENDING') as upi_claims,
                       (select count(*) from bills where society_id = :sid and status <> 'CANCELLED' and emailed_at is null) as not_emailed
                """).param("sid", sid()).query().singleRow();
    }

    // ================================================================ schemes
    @GetMapping("/schemes")
    public List<Map<String, Object>> schemes() {
        return jdbc.sql("""
                select bs.id, bs.name, array_to_string(bs.unit_types, ',') as unit_types_csv, bs.frequency, bs.due_days, bs.notes, bs.is_active,
                       (select string_agg(ut.name, ', ' order by ut.name) from unit_types ut where ut.society_id = bs.society_id and ut.code = any (bs.unit_types)) as unit_type_names,
                       (select count(*) from properties p where p.society_id = bs.society_id and p.status = 'ACTIVE' and p.property_type = any (bs.unit_types)) as unit_count,
                       (select count(*) from charge_heads ch where ch.society_id = bs.society_id and ch.scheme_id = bs.id) as head_count,
                       (select count(*) from billing_cycles c where c.society_id = bs.society_id and c.scheme_id = bs.id) as cycle_count
                from billing_schemes bs where bs.society_id = :sid order by bs.id
                """).param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/schemes")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> createScheme(@Valid @RequestBody SchemeRequest r) {
        checkScheme(null, r);
        long id = jdbc.sql("""
                insert into billing_schemes (society_id, name, unit_types, frequency, due_days, notes)
                values (:sid, :n, string_to_array(:ut, ','), :f, :d, :notes) returning id
                """).param("sid", sid()).param("n", r.name().trim()).param("ut", String.join(",", r.unitTypes()))
            .param("f", freq(r.frequency())).param("d", r.dueDays() == null ? 15 : r.dueDays()).param("notes", blank(r.notes()))
            .query(Long.class).single();
        audit.log("BILLING_SCHEME_CREATED", "billing_scheme", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @PutMapping("/schemes/{id}")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> updateScheme(@PathVariable long id, @Valid @RequestBody SchemeRequest r) {
        checkScheme(id, r);
        int n = jdbc.sql("""
                update billing_schemes set name = :n, unit_types = string_to_array(:ut, ','), frequency = :f, due_days = :d,
                       notes = :notes, is_active = coalesce(:a, is_active) where society_id = :sid and id = :id
                """).param("sid", sid()).param("id", id).param("n", r.name().trim()).param("ut", String.join(",", r.unitTypes()))
            .param("f", freq(r.frequency())).param("d", r.dueDays() == null ? 15 : r.dueDays()).param("notes", blank(r.notes()))
            .param("a", r.active()).update();
        if (n == 0) throw Rows.bad("Scheme not found");
        audit.log("BILLING_SCHEME_UPDATED", "billing_scheme", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @DeleteMapping("/schemes/{id}")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> deleteScheme(@PathVariable long id) {
        long used = jdbc.sql("select count(*) from billing_cycles where society_id = :sid and scheme_id = :id").param("sid", sid()).param("id", id).query(Long.class).single();
        if (used > 0) throw Rows.bad("This scheme already has billing cycles. Deactivate it instead.");
        jdbc.sql("update charge_heads set scheme_id = null where society_id = :sid and scheme_id = :id").param("sid", sid()).param("id", id).update();
        jdbc.sql("delete from billing_schemes where society_id = :sid and id = :id").param("sid", sid()).param("id", id).update();
        return Map.of("status", "deleted");
    }

    private void checkScheme(Long id, SchemeRequest r) {
        if (r.unitTypes() == null || r.unitTypes().isEmpty()) throw Rows.bad("Choose the unit types billed under this scheme");
        for (String code : r.unitTypes()) {
            String other = jdbc.sql("select name from billing_schemes where society_id = :sid and is_active and :c = any (unit_types) and id <> coalesce(cast(:id as bigint), -1)")
                    .param("sid", sid()).param("c", code).param("id", id).query(String.class).optional().orElse(null);
            if (other != null) throw Rows.bad("Unit type " + code + " is already billed under scheme \"" + other + "\"");
        }
    }
    private static String freq(String f) { return "MONTHLY".equals(f) ? "MONTHLY" : "QUARTERLY"; }

    // ================================================================ billing notes
    @GetMapping("/notes")
    public Map<String, Object> notes() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("societyNotes", jdbc.sql("select bill_notes from society_settings where society_id = :sid").param("sid", sid()).query(String.class).optional().orElse(null));
        out.put("schemes", jdbc.sql("select id, name, notes from billing_schemes where society_id = :sid order by id").param("sid", sid()).query().listOfRows());
        return out;
    }

    @PutMapping("/notes")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> saveNotes(@RequestBody NotesRequest r) {
        jdbc.sql("update society_settings set bill_notes = :n where society_id = :sid").param("n", blank(r.societyNotes())).param("sid", sid()).update();
        if (r.schemes() != null) for (SchemeNote s : r.schemes()) {
            jdbc.sql("update billing_schemes set notes = :n where society_id = :sid and id = :id").param("n", blank(s.notes())).param("sid", sid()).param("id", s.id()).update();
        }
        audit.log("BILLING_NOTES_SAVED", "society_settings", null, Map.of());
        return Map.of("status", "ok");
    }

    // ================================================================ construction cost (for % of cost funds)
    @GetMapping("/cost-settings")
    public Map<String, Object> costSettings() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("societyCostPerSqft", jdbc.sql("select construction_cost_per_sqft from society_settings where society_id = :sid").param("sid", sid()).query(BigDecimal.class).optional().orElse(null));
        out.put("unitTypes", jdbc.sql("""
                select ut.code, ut.name, ut.construction_cost_per_sqft,
                       (select count(*) from properties p where p.society_id = ut.society_id and p.property_type = ut.code) as unit_count
                from unit_types ut where ut.society_id = :sid order by ut.name""").param("sid", sid()).query().listOfRows());
        out.put("units", jdbc.sql("""
                select p.id, %s as unit, p.area_sqft, p.construction_cost, construction_cost(p.society_id, p.id) as effective_cost
                from properties p where p.society_id = :sid order by p.wing nulls first, p.unit_no""".formatted(UNIT))
                .param("sid", sid()).query().listOfRows());
        return out;
    }

    @PutMapping("/cost-settings")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> saveCost(@RequestBody CostRequest r) {
        jdbc.sql("update society_settings set construction_cost_per_sqft = :c where society_id = :sid").param("c", r.societyCostPerSqft()).param("sid", sid()).update();
        if (r.unitTypes() != null) for (TypeCost t : r.unitTypes()) {
            jdbc.sql("update unit_types set construction_cost_per_sqft = :c where society_id = :sid and code = :code")
                .param("c", t.costPerSqft()).param("sid", sid()).param("code", t.code()).update();
        }
        audit.log("CONSTRUCTION_COST_SAVED", "society_settings", null, Map.of());
        return Map.of("status", "ok");
    }

    @PutMapping("/units/{id}/construction-cost")
    @PreAuthorize(COMMITTEE)
    public Map<String, Object> unitCost(@PathVariable long id, @RequestBody UnitCost r) {
        jdbc.sql("update properties set construction_cost = :c where society_id = :sid and id = :id").param("c", r.cost()).param("sid", sid()).param("id", id).update();
        return Map.of("status", "ok");
    }

    // ================================================================ meter readings
    @GetMapping("/meter-readings")
    public List<Map<String, Object>> readings(@RequestParam long cycleId, @RequestParam long headId) {
        return jdbc.sql("""
                select p.id as property_id, %s as unit, %s as owner_names, mr.current_reading, mr.reading_date,
                       coalesce(mr.previous_reading, (select pr.current_reading from meter_readings pr
                           join billing_cycles pc on pc.society_id = pr.society_id and pc.id = pr.billing_cycle_id
                          where pr.society_id = p.society_id and pr.property_id = p.id and pr.charge_head_id = :h and pr.billing_cycle_id <> :c
                          order by pc.period_start desc limit 1), 0) as previous_reading
                from cycle_units(:sid, :c) u join properties p on p.society_id = :sid and p.id = u.property_id
                left join meter_readings mr on mr.society_id = p.society_id and mr.property_id = p.id and mr.billing_cycle_id = :c and mr.charge_head_id = :h
                order by p.wing nulls first, p.unit_no
                """.formatted(UNIT, OWNERS)).param("sid", sid()).param("c", cycleId).param("h", headId).query().listOfRows();
    }

    @PutMapping("/meter-readings")
    @Transactional
    public Map<String, Object> saveReadings(@Valid @RequestBody ReadingsRequest r) {
        int saved = 0;
        for (Reading x : r.readings()) {
            if (x.current() == null) {
                jdbc.sql("delete from meter_readings where society_id = :sid and billing_cycle_id = :c and property_id = :p and charge_head_id = :h")
                    .param("sid", sid()).param("c", r.cycleId()).param("p", x.propertyId()).param("h", r.headId()).update();
                continue;
            }
            BigDecimal prev = x.previous() == null ? BigDecimal.ZERO : x.previous();
            if (x.current().compareTo(prev) < 0) throw Rows.bad("Current reading is below the previous reading for one of the units");
            jdbc.sql("""
                    insert into meter_readings (society_id, billing_cycle_id, property_id, charge_head_id, previous_reading, current_reading, created_by)
                    values (:sid, :c, :p, :h, :prev, :cur, :u)
                    on conflict (society_id, billing_cycle_id, property_id, charge_head_id)
                    do update set previous_reading = excluded.previous_reading, current_reading = excluded.current_reading, reading_date = current_date
                    """).param("sid", sid()).param("c", r.cycleId()).param("p", x.propertyId()).param("h", r.headId())
                .param("prev", prev).param("cur", x.current()).param("u", CurrentUser.id()).update();
            saved++;
        }
        audit.log("METER_READINGS_SAVED", "billing_cycle", r.cycleId(), Map.of("readings", saved));
        return Map.of("saved", saved);
    }

    // ================================================================ scheduler
    @PutMapping("/cycles/{id}/schedule")
    @Transactional
    public Map<String, Object> schedule(@PathVariable long id, @RequestBody ScheduleRequest r) {
        int n = jdbc.sql("""
                update billing_cycles set auto_generate_on = :d, generate_mode = :m, auto_run_at = null, auto_run_result = null
                where society_id = :sid and id = :id and status in ('DRAFT','PROFORMA')
                """).param("d", r.autoGenerateOn()).param("m", "PROFORMA".equals(r.generateMode()) ? "PROFORMA" : "FINAL")
            .param("sid", sid()).param("id", id).update();
        if (n == 0) throw Rows.bad("Only cycles whose bills are not yet posted can be scheduled");
        audit.log("BILLING_CYCLE_SCHEDULED", "billing_cycle", id, Map.of("on", String.valueOf(r.autoGenerateOn())));
        return Map.of("status", "ok");
    }

    @PostMapping("/scheduler/run")
    public Map<String, Object> runScheduler() {
        return Map.of("cyclesProcessed", scheduler.runFor(sid()));
    }

    /** Creates the next N cycles (months or quarters) for a scheme, optionally scheduled to generate on their bill date. */
    @PostMapping("/cycles/plan")
    @Transactional
    public Map<String, Object> plan(@Valid @RequestBody PlanRequest r) {
        int months = "MONTHLY".equals(r.frequency()) ? 1 : 3, count = r.cycles() == null ? 4 : Math.min(r.cycles(), 24);
        int billDay = r.billDay() == null ? 1 : Math.max(1, Math.min(r.billDay(), 28)), due = r.dueDays() == null ? 15 : r.dueDays();
        String schemeName = r.schemeId() == null ? null
                : jdbc.sql("select name from billing_schemes where society_id = :sid and id = :id").param("sid", sid()).param("id", r.schemeId()).query(String.class).single();
        LocalDate start = r.fromDate().withDayOfMonth(1);
        int created = 0;
        List<String> skipped = new ArrayList<>();
        DateTimeFormatter mon = DateTimeFormatter.ofPattern("MMM yyyy");
        for (int i = 0; i < count; i++) {
            LocalDate ps = start.plusMonths((long) i * months), pe = ps.plusMonths(months).minusDays(1);
            String name = (months == 1 ? ps.format(mon) : "Q " + ps.format(DateTimeFormatter.ofPattern("MMM")) + "–" + pe.format(mon))
                    + (schemeName == null ? "" : " · " + schemeName);
            boolean exists = jdbc.sql("select count(*) from billing_cycles where society_id = :sid and name = :n").param("sid", sid()).param("n", name).query(Long.class).single() > 0;
            Long fy = jdbc.sql("select id from financial_years where society_id = :sid and :d between start_date and end_date").param("sid", sid()).param("d", ps).query(Long.class).optional().orElse(null);
            if (exists || fy == null) { skipped.add(name + (fy == null ? " (no financial year)" : " (exists)")); continue; }
            LocalDate bill = ps.withDayOfMonth(billDay);
            jdbc.sql("""
                    insert into billing_cycles (society_id, financial_year_id, name, frequency, period_start, period_end, bill_date, due_date,
                                                scheme_id, auto_generate_on, generate_mode)
                    values (:sid, :fy, :n, :f, :ps, :pe, :bd, :dd, :scheme, :auto, :mode)
                    """).param("sid", sid()).param("fy", fy).param("n", name).param("f", months == 1 ? "MONTHLY" : "QUARTERLY")
                .param("ps", ps).param("pe", pe).param("bd", bill).param("dd", bill.plusDays(due)).param("scheme", r.schemeId())
                .param("auto", Boolean.TRUE.equals(r.schedule()) ? bill : null).param("mode", "PROFORMA".equals(r.generateMode()) ? "PROFORMA" : "FINAL").update();
            created++;
        }
        audit.log("BILLING_CYCLES_PLANNED", "billing_cycle", null, Map.of("created", created));
        return Map.of("created", created, "skipped", skipped);
    }

    @DeleteMapping("/cycles/{id}")
    @Transactional
    public Map<String, Object> deleteCycle(@PathVariable long id) {
        long bills = jdbc.sql("select count(*) from bills where society_id = :sid and billing_cycle_id = :id and status <> 'CANCELLED'").param("sid", sid()).param("id", id).query(Long.class).single();
        if (bills > 0) throw Rows.bad("This cycle has " + bills + " bill(s) that are not cancelled; cancel them first");
        // cancelled bills stay in the register (and the ledger) but no longer belong to the cycle
        jdbc.sql("update bills set billing_cycle_id = null where society_id = :sid and billing_cycle_id = :id and status = 'CANCELLED'").param("sid", sid()).param("id", id).update();
        jdbc.sql("delete from proforma_bills where society_id = :sid and billing_cycle_id = :id").param("sid", sid()).param("id", id).update();
        jdbc.sql("delete from meter_readings where society_id = :sid and billing_cycle_id = :id").param("sid", sid()).param("id", id).update();
        jdbc.sql("delete from billing_cycles where society_id = :sid and id = :id").param("sid", sid()).param("id", id).update();
        audit.log("BILLING_CYCLE_DELETED", "billing_cycle", id, Map.of());
        return Map.of("status", "deleted");
    }

    // ================================================================ proforma & post
    @PostMapping("/cycles/{id}/proforma")
    @Transactional
    public Map<String, Object> proforma(@PathVariable long id) {
        int n = jdbc.sql("select generate_proforma_bills(:sid, :c, :u)").param("sid", sid()).param("c", id).param("u", CurrentUser.id()).query(Integer.class).single();
        audit.log("PROFORMA_GENERATED", "billing_cycle", id, Map.of("bills", n));
        return Map.of("proformaBills", n);
    }

    @GetMapping("/cycles/{id}/proforma")
    public List<Map<String, Object>> proformaList(@PathVariable long id) {
        return jdbc.sql("""
                select pb.id, pb.property_id, %s as unit, %s as owner_names, pb.subtotal, pb.gst, pb.total, cast(pb.items as text) as items_json,
                       (select ut.name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name
                from proforma_bills pb join properties p on p.society_id = pb.society_id and p.id = pb.property_id
                where pb.society_id = :sid and pb.billing_cycle_id = :c order by p.wing nulls first, p.unit_no
                """.formatted(UNIT, OWNERS)).param("sid", sid()).param("c", id).query().listOfRows();
    }

    @DeleteMapping("/cycles/{id}/proforma")
    @Transactional
    public Map<String, Object> discardProforma(@PathVariable long id) {
        jdbc.sql("delete from proforma_bills where society_id = :sid and billing_cycle_id = :c").param("sid", sid()).param("c", id).update();
        jdbc.sql("update billing_cycles set status = 'DRAFT' where society_id = :sid and id = :c and status = 'PROFORMA'").param("sid", sid()).param("c", id).update();
        return Map.of("status", "discarded");
    }

    @PostMapping("/cycles/{id}/post")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> post(@PathVariable long id) {
        int n = jdbc.sql("select post_proforma_bills(:sid, :c, :u)").param("sid", sid()).param("c", id).param("u", CurrentUser.id()).query(Integer.class).single();
        audit.log("BILLS_POSTED", "billing_cycle", id, Map.of("bills", n));
        return Map.of("billsPosted", n);
    }

    // ================================================================ bulk ad-hoc bills
    @PostMapping("/bills/adhoc-bulk")
    @Transactional
    public Map<String, Object> adhocBulk(@Valid @RequestBody BulkAdhocRequest r) throws JsonProcessingException {
        List<Map<String, Object>> items = new ArrayList<>();
        for (AdhocLine it : r.items()) {
            if (it.amount().signum() <= 0) throw Rows.bad("Item amounts must be positive");
            if (it.chargeHeadId() == null && it.incomeAccountId() == null) throw Rows.bad("Each line needs a charge head or an account");
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("charge_head_id", it.chargeHeadId());
            m.put("income_account_id", it.incomeAccountId());
            m.put("description", blank(it.description()));
            m.put("amount", it.amount());
            items.add(m);
        }
        String json = mapper.writeValueAsString(items);
        int n = 0;
        for (Long p : r.propertyIds()) {
            jdbc.sql("select create_adhoc_bill(:sid, :p, :bd, :dd, cast(:items as jsonb), :u, :rem)")
                .param("sid", sid()).param("p", p).param("bd", r.billDate()).param("dd", r.dueDate()).param("items", json)
                .param("u", CurrentUser.id()).param("rem", blank(r.remarks())).query(Long.class).single();
            n++;
        }
        audit.log("ADHOC_BILLS_CREATED", "bill", null, Map.of("bills", n));
        return Map.of("billsCreated", n);
    }

    // ================================================================ bill e-mails
    @PostMapping("/bills/email")
    @Transactional
    public Map<String, Object> emailBills(@RequestBody EmailRequest r) {
        long sid = sid();
        List<Map<String, Object>> bills = jdbc.sql("""
                select b.id, b.bill_no, b.bill_date, b.due_date, b.total, b.total - b.paid_amount as balance, %s as unit, s.name as society,
                       c.name as cycle_name,
                       (select string_agg(distinct m.email, ',') from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = b.society_id and pm.property_id = b.property_id and pm.to_date is null
                           and pm.relation in ('OWNER','CO_OWNER') and coalesce(m.email, '') <> '') as emails,
                       (select string_agg(distinct m.phone, ',') from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = b.society_id and pm.property_id = b.property_id and pm.to_date is null
                           and pm.relation in ('OWNER','CO_OWNER') and coalesce(m.phone, '') <> '') as phones
                from bills b join properties p on p.society_id = b.society_id and p.id = b.property_id
                join societies s on s.id = b.society_id
                left join billing_cycles c on c.society_id = b.society_id and c.id = b.billing_cycle_id
                where b.society_id = :sid and b.status <> 'CANCELLED'
                  and ((cast(:c as bigint) is not null and b.billing_cycle_id = :c) or b.id in (:ids))
                """.formatted(UNIT)).param("sid", sid).param("c", r.cycleId())
                .param("ids", r.billIds() == null || r.billIds().isEmpty() ? List.of(-1L) : r.billIds()).query().listOfRows();
        boolean smsOn = smsEnabled(sid) && notify.smsReady();
        if (!notify.emailReady() && !smsOn) {
            return Map.of("notConfigured", true, "bills", bills.size(),
                    "withEmail", bills.stream().filter(b -> b.get("emails") != null).count());
        }
        int sent = 0, failed = 0, noEmail = 0, smsQueued = 0;
        for (Map<String, Object> b : bills) {
            String emails = notify.emailReady() ? (String) b.get("emails") : null;
            String phones = smsOn ? (String) b.get("phones") : null;
            if (emails == null && phones == null) { noEmail++; continue; }
            long billId = ((Number) b.get("id")).longValue();
            if (emails != null) {
                String body = """
                        Dear member,

                        Your maintenance bill %s for unit %s%s has been raised.

                        Bill date : %s
                        Due date  : %s
                        Bill total: Rs. %s
                        Balance   : Rs. %s

                        Please sign in to the society portal to view the full bill and pay by UPI.

                        — %s""".formatted(b.get("bill_no"), b.get("unit"), b.get("cycle_name") == null ? "" : " (" + b.get("cycle_name") + ")",
                        b.get("bill_date"), b.get("due_date"), b.get("total"), b.get("balance"), b.get("society"));
                for (String to : emails.split(","))
                    notify.email(to.trim(), "[" + b.get("society") + "] Maintenance bill " + b.get("bill_no"), body, "BILL", "bill", billId);
            }
            if (phones != null) {
                for (String ph : phones.split(",")) {
                    String m10 = mobile10(ph);
                    if (m10 == null) continue;
                    notify.sms(m10, NotificationTemplates.billSms((String) b.get("society"), (String) b.get("bill_no"), b.get("total"), b.get("due_date")), "BILL", "bill", billId);
                    smsQueued++;
                }
            }
            sent++;
            jdbc.sql("update bills set emailed_at = now() where society_id = :sid and id = :id").param("sid", sid).param("id", billId).update();
        }
        audit.log("BILLS_EMAILED", "bill", null, Map.of("sent", sent, "failed", failed));
        return Map.of("sent", sent, "failed", failed, "noEmail", noEmail, "bills", bills.size(), "queued", true, "sms", smsQueued);
    }

    // ================================================================ outstanding (with ageing)
    @GetMapping("/outstanding")
    public List<Map<String, Object>> outstanding() {
        return jdbc.sql("""
                with dues as (
                  select b.property_id,
                         sum(b.total - b.paid_amount) as due,
                         sum(case when current_date - b.due_date <= 0 then b.total - b.paid_amount else 0 end) as not_due,
                         sum(case when current_date - b.due_date between 1 and 30 then b.total - b.paid_amount else 0 end) as d30,
                         sum(case when current_date - b.due_date between 31 and 90 then b.total - b.paid_amount else 0 end) as d90,
                         sum(case when current_date - b.due_date between 91 and 180 then b.total - b.paid_amount else 0 end) as d180,
                         sum(case when current_date - b.due_date > 180 then b.total - b.paid_amount else 0 end) as d180p,
                         count(*) as open_bills, min(b.due_date) as oldest_due
                  from bills b where b.society_id = :sid and b.status in ('OPEN','PARTIAL') group by b.property_id)
                select p.id as property_id, %s as unit, p.wing, %s as owner_names,
                       (select ut.name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name,
                       coalesce(d.due, 0) as due, coalesce(d.not_due, 0) as not_due, coalesce(d.d30, 0) as d30, coalesce(d.d90, 0) as d90,
                       coalesce(d.d180, 0) as d180, coalesce(d.d180p, 0) as d180p, coalesce(d.open_bills, 0) as open_bills, d.oldest_due,
                       (select coalesce(sum(l.debit - l.credit), 0) from journal_lines l where l.society_id = p.society_id and l.property_id = p.id) as ledger_balance,
                       (select max(payment_date) from payments pa where pa.society_id = p.society_id and pa.property_id = p.id and pa.status <> 'CANCELLED' and pa.mode <> 'ADJUSTMENT') as last_payment,
                       (select max(sent_at) from payment_reminders r where r.society_id = p.society_id and r.property_id = p.id) as last_reminder,
                       exists (select 1 from bill_deferments df where df.society_id = p.society_id and df.property_id = p.id and df.status = 'ACTIVE'
                                 and current_date between df.from_date and df.until_date) as deferred
                from properties p left join dues d on d.property_id = p.id
                where p.society_id = :sid and p.status = 'ACTIVE'
                order by coalesce(d.due, 0) desc, p.wing nulls first, p.unit_no
                """.formatted(UNIT, OWNERS)).param("sid", sid()).query().listOfRows();
    }

    // ================================================================ cancellation
    @PostMapping("/bills/{id}/cancel")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> cancel(@PathVariable long id, @Valid @RequestBody CancelRequest r) {
        jdbc.sql("select cancel_bill(:sid, :b, :u, :r)").param("sid", sid()).param("b", id).param("u", CurrentUser.id()).param("r", r.reason().trim())
            .query(Object.class).optional();
        audit.log("BILL_CANCELLED", "bill", id, Map.of("reason", r.reason()));
        return Map.of("status", "CANCELLED");
    }

    // ================================================================ adjustments & vouchers
    @GetMapping("/adjustments")
    public List<Map<String, Object>> adjustments(@RequestParam(defaultValue = "ALL") String status) {
        return jdbc.sql("""
                select a.*, %s as unit, %s as owner_names, ac.name as account_name, b.bill_no,
                       cu.full_name as created_by_name, du.full_name as decided_by_name,
                       (select count(*) from approval_votes av where av.society_id = a.society_id and av.entity_type = 'bill_adjustment' and av.entity_id = a.id) as approvals,
                       (select receipt_no from payments pa where pa.society_id = a.society_id and pa.id = a.payment_id) as credit_note_no,
                       (select bill_no from bills db where db.society_id = a.society_id and db.id = a.debit_bill_id) as debit_bill_no
                from bill_adjustments a join properties p on p.society_id = a.society_id and p.id = a.property_id
                join accounts ac on ac.society_id = a.society_id and ac.id = a.account_id
                left join bills b on b.society_id = a.society_id and b.id = a.bill_id
                left join users cu on cu.id = a.created_by left join users du on du.id = a.decided_by
                where a.society_id = :sid and (:st = 'ALL' or a.status = :st) order by a.created_at desc
                """.formatted(UNIT, OWNERS)).param("sid", sid()).param("st", status).query().listOfRows();
    }

    @PostMapping("/adjustments")
    @Transactional
    public Map<String, Object> addAdjustment(@Valid @RequestBody AdjustmentRequest r) {
        if (!List.of("CREDIT", "DEBIT").contains(r.kind())) throw Rows.bad("Kind must be CREDIT or DEBIT");
        if (r.amount().signum() <= 0) throw Rows.bad("Amount must be positive");
        long id = jdbc.sql("""
                insert into bill_adjustments (society_id, property_id, bill_id, kind, account_id, amount, adj_date, reason, created_by)
                values (:sid, :p, :b, :k, :a, :amt, coalesce(:d, current_date), :r, :u) returning id
                """).param("sid", sid()).param("p", r.propertyId()).param("b", r.billId()).param("k", r.kind()).param("a", r.accountId())
            .param("amt", r.amount()).param("d", r.date()).param("r", r.reason().trim()).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("ADJUSTMENT_CREATED", "bill_adjustment", id, Map.of("kind", r.kind(), "amount", r.amount()));
        return Map.of("id", id, "status", "PENDING");
    }

    @PostMapping("/adjustments/{id}/approve")
    @PreAuthorize(APPROVER)
    @Transactional
    public Map<String, Object> approveAdjustment(@PathVariable long id) {
        var a = Rows.one(jdbc.sql("select created_by, amount, status from bill_adjustments where society_id = :sid and id = :id")
                .param("sid", sid()).param("id", id).query().listOfRows(), "Adjustment");
        if (!"PENDING".equals(a.get("status"))) throw Rows.bad("Adjustment already decided");
        var outcome = policies.approve("ADJUSTMENT", "bill_adjustment", id,
                a.get("created_by") == null ? null : ((Number) a.get("created_by")).longValue(), (BigDecimal) a.get("amount"));
        if (!outcome.finalised()) {
            audit.log("ADJUSTMENT_APPROVAL_RECORDED", "bill_adjustment", id, Map.of("approvals", outcome.approvals(), "required", outcome.required()));
            return ApprovalPolicyService.partial(outcome);
        }
        jdbc.sql("select approve_adjustment(:sid, :a, :u)").param("sid", sid()).param("a", id).param("u", CurrentUser.id()).query(Object.class).optional();
        audit.log("ADJUSTMENT_APPROVED", "bill_adjustment", id, Map.of());
        return Map.of("status", "APPROVED");
    }

    @PostMapping("/adjustments/{id}/reject")
    @PreAuthorize(APPROVER)
    @Transactional
    public Map<String, Object> rejectAdjustment(@PathVariable long id) {
        policies.requireApprover("ADJUSTMENT");
        int n = jdbc.sql("update bill_adjustments set status = 'REJECTED', decided_by = :u, decided_at = now() where society_id = :sid and id = :id and status = 'PENDING'")
                .param("u", CurrentUser.id()).param("sid", sid()).param("id", id).update();
        if (n == 0) throw Rows.bad("Adjustment already decided");
        return Map.of("status", "REJECTED");
    }

    @GetMapping("/vouchers")
    public Map<String, Object> vouchers() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("expenses", jdbc.sql("""
                select e.id, e.expense_date, e.description, e.invoice_no, e.total, v.name as vendor_name, a.name as account_name, u.full_name as created_by_name
                from expenses e left join vendors v on v.society_id = e.society_id and v.id = e.vendor_id
                join accounts a on a.society_id = e.society_id and a.id = e.expense_account_id
                left join users u on u.id = e.created_by
                where e.society_id = :sid and e.status = 'DRAFT' order by e.expense_date""").param("sid", sid()).query().listOfRows());
        out.put("adjustments", adjustments("PENDING"));
        return out;
    }

    // ================================================================ deferments
    @GetMapping("/deferments")
    public List<Map<String, Object>> deferments() {
        return jdbc.sql("""
                select d.*, %s as unit, %s as owner_names, u.full_name as created_by_name,
                       (select coalesce(sum(b.total - b.paid_amount), 0) from bills b where b.society_id = d.society_id and b.property_id = d.property_id and b.status in ('OPEN','PARTIAL')) as current_due,
                       (d.status = 'ACTIVE' and current_date > d.until_date) as expired
                from bill_deferments d join properties p on p.society_id = d.society_id and p.id = d.property_id
                left join users u on u.id = d.created_by
                where d.society_id = :sid order by (d.status = 'ACTIVE') desc, d.until_date
                """.formatted(UNIT, OWNERS)).param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/deferments")
    @PreAuthorize(COMMITTEE)
    @Transactional
    public Map<String, Object> addDeferment(@Valid @RequestBody DefermentRequest r) {
        long id = jdbc.sql("""
                insert into bill_deferments (society_id, property_id, from_date, until_date, amount, waive_interest, skip_reminders, reason, created_by)
                values (:sid, :p, coalesce(:f, current_date), :t, :a, :wi, :sr, :r, :u) returning id
                """).param("sid", sid()).param("p", r.propertyId()).param("f", r.fromDate()).param("t", r.untilDate()).param("a", r.amount())
            .param("wi", r.waiveInterest() == null || r.waiveInterest()).param("sr", r.skipReminders() == null || r.skipReminders())
            .param("r", r.reason().trim()).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("DEFERMENT_ADDED", "bill_deferment", id, Map.of("propertyId", r.propertyId()));
        return Map.of("id", id);
    }

    @PostMapping("/deferments/{id}/end")
    @PreAuthorize(COMMITTEE)
    public Map<String, Object> endDeferment(@PathVariable long id) {
        jdbc.sql("update bill_deferments set status = 'ENDED' where society_id = :sid and id = :id").param("sid", sid()).param("id", id).update();
        return Map.of("status", "ENDED");
    }

    // ================================================================ payment reminders
    @GetMapping("/reminders")
    public List<Map<String, Object>> reminders() {
        return jdbc.sql("""
                select r.*, %s as unit, %s as owner_names, u.full_name as sent_by_name
                from payment_reminders r join properties p on p.society_id = r.society_id and p.id = r.property_id
                left join users u on u.id = r.sent_by
                where r.society_id = :sid order by r.sent_at desc limit 300
                """.formatted(UNIT, OWNERS)).param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/reminders")
    @Transactional
    public Map<String, Object> sendReminders(@RequestBody ReminderRequest r) {
        long sid = sid();
        BigDecimal min = r.minAmount() == null ? BigDecimal.ONE : r.minAmount();
        boolean overdue = r.overdueOnly() == null || r.overdueOnly();
        List<Map<String, Object>> units = jdbc.sql("""
                select p.id, %s as unit, s.name as society,
                       sum(b.total - b.paid_amount) as due,
                       (select string_agg(distinct m.email, ',') from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.to_date is null
                           and pm.relation in ('OWNER','CO_OWNER') and coalesce(m.email, '') <> '') as emails,
                       (select string_agg(distinct m.phone, ',') from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id and pm.to_date is null
                           and pm.relation in ('OWNER','CO_OWNER') and coalesce(m.phone, '') <> '') as phones
                from bills b join properties p on p.society_id = b.society_id and p.id = b.property_id join societies s on s.id = b.society_id
                where b.society_id = :sid and b.status in ('OPEN','PARTIAL') and (not :od or b.due_date < current_date)
                  and (cast(:all as boolean) or p.id in (:ids))
                  and not exists (select 1 from bill_deferments d where d.society_id = p.society_id and d.property_id = p.id and d.status = 'ACTIVE'
                                    and d.skip_reminders and current_date between d.from_date and d.until_date)
                group by p.id, p.wing, p.unit_no, s.name having sum(b.total - b.paid_amount) >= :min
                order by p.wing nulls first, p.unit_no
                """.formatted(UNIT)).param("sid", sid).param("od", overdue)
                .param("all", r.propertyIds() == null || r.propertyIds().isEmpty())
                .param("ids", r.propertyIds() == null || r.propertyIds().isEmpty() ? List.of(-1L) : r.propertyIds())
                .param("min", min).query().listOfRows();
        int emailed = 0;
        boolean smsOn = smsEnabled(sid) && notify.smsReady();
        for (Map<String, Object> u : units) {
            String msg = blank(r.message()) != null ? r.message().trim()
                    : "Your maintenance dues of Rs. " + u.get("due") + " for unit " + u.get("unit") + " are pending. Please pay at the earliest to avoid interest.";
            String emails = (String) u.get("emails"), status;
            long pid = ((Number) u.get("id")).longValue();
            if (emails == null) status = "NO_EMAIL";
            else if (!notify.emailReady()) status = "NOT_CONFIGURED";
            else {
                for (String to : emails.split(","))
                    notify.email(to.trim(), "[" + u.get("society") + "] Payment reminder – " + u.get("unit"), "Dear member,\n\n" + msg + "\n\n— " + u.get("society"), "REMINDER", "property", pid);
                status = "QUEUED";
                emailed++;
            }
            if (smsOn && u.get("phones") != null)
                for (String ph : ((String) u.get("phones")).split(",")) {
                    String m10 = mobile10(ph);
                    if (m10 != null) notify.sms(m10, NotificationTemplates.reminderSms((String) u.get("society"), (String) u.get("unit"), u.get("due")), "REMINDER", "property", pid);
                }
            jdbc.sql("insert into payment_reminders (society_id, property_id, amount_due, message, emailed_to, email_status, sent_by) values (:sid, :p, :a, :m, :e, :st, :u)")
                .param("sid", sid).param("p", u.get("id")).param("a", u.get("due")).param("m", msg).param("e", emails).param("st", status)
                .param("u", CurrentUser.id()).update();
        }
        audit.log("PAYMENT_REMINDERS_SENT", "payment_reminder", null, Map.of("units", units.size(), "emailed", emailed));
        return Map.of("reminded", units.size(), "emailed", emailed, "mailConfigured", notify.emailReady());
    }

    // ================================================================ import receipts (CSV)
    /** CSV header: unit,date,amount,mode,reference,remarks  — unit as "Wing-No" (e.g. Krishna-501), date as YYYY-MM-DD or DD/MM/YYYY. */
    @PostMapping("/receipts/import")
    @Transactional
    public Map<String, Object> importReceipts(@Valid @RequestBody ImportRequest r) {
        long sid = sid();
        List<Map<String, Object>> rows = new ArrayList<>();
        String[] lines = r.csv().replace("\r", "").split("\n");
        int ok = 0, bad = 0;
        BigDecimal total = BigDecimal.ZERO;
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i].trim();
            if (line.isEmpty() || (i == 0 && line.toLowerCase().startsWith("unit"))) continue;
            String[] c = line.split(",", -1);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("line", i + 1);
            row.put("unit", c.length > 0 ? c[0].trim() : "");
            try {
                if (c.length < 4) throw new IllegalArgumentException("Needs unit, date, amount, mode");
                Long pid = findUnit(c[0].trim());
                if (pid == null) throw new IllegalArgumentException("Unit not found");
                LocalDate d = parseDate(c[1].trim());
                BigDecimal amt = new BigDecimal(c[2].trim().replace("₹", "").replace(" ", ""));
                if (amt.signum() <= 0) throw new IllegalArgumentException("Amount must be positive");
                String mode = c[3].trim().toUpperCase();
                if (!List.of("CASH", "UPI", "NEFT", "CHEQUE", "OTHER").contains(mode)) throw new IllegalArgumentException("Mode must be CASH/UPI/NEFT/CHEQUE/OTHER");
                String ref = c.length > 4 ? blank(c[4]) : null, rem = c.length > 5 ? blank(c[5]) : null;
                row.put("date", d.toString()); row.put("amount", amt); row.put("mode", mode); row.put("reference", ref);
                if (ref != null && List.of("UPI", "NEFT").contains(mode) && jdbc.sql("select count(*) from payments where society_id = :sid and mode = :m and reference_no = :r and status <> 'CANCELLED'")
                        .param("sid", sid).param("m", mode).param("r", ref).query(Long.class).single() > 0)
                    throw new IllegalArgumentException("Reference already recorded");
                if (Boolean.TRUE.equals(r.commit())) {
                    String receipt = jdbc.sql("select receipt_no from payments where society_id = :sid and id = record_payment(:sid, :p, :d, :a, :m, :ref, :bank, :rem, :u)")
                            .param("sid", sid).param("p", pid).param("d", d).param("a", amt).param("m", mode).param("ref", ref)
                            .param("bank", "CASH".equals(mode) ? null : r.bankAccountId()).param("rem", rem == null ? "Imported" : rem).param("u", CurrentUser.id())
                            .query(String.class).single();
                    row.put("receiptNo", receipt);
                }
                row.put("status", "OK");
                ok++;
                total = total.add(amt);
            } catch (DateTimeParseException e) {
                row.put("status", "ERROR"); row.put("error", "Invalid date"); bad++;
            } catch (NumberFormatException e) {
                row.put("status", "ERROR"); row.put("error", "Invalid amount"); bad++;
            } catch (IllegalArgumentException e) {
                row.put("status", "ERROR"); row.put("error", e.getMessage()); bad++;
            }
            rows.add(row);
        }
        if (Boolean.TRUE.equals(r.commit()) && bad > 0) throw Rows.bad("Fix the " + bad + " row(s) with errors before importing");
        if (Boolean.TRUE.equals(r.commit())) audit.log("RECEIPTS_IMPORTED", "payment", null, Map.of("receipts", ok));
        return Map.of("rows", rows, "ok", ok, "errors", bad, "total", total, "committed", Boolean.TRUE.equals(r.commit()));
    }

    private Long findUnit(String text) {
        String t = text.trim();
        int dash = t.lastIndexOf('-');
        String wing = dash > 0 ? t.substring(0, dash).trim() : null, no = dash > 0 ? t.substring(dash + 1).trim() : t;
        List<Long> ids = jdbc.sql("""
                select id from properties where society_id = :sid and lower(unit_no) = lower(:no)
                  and (cast(:w as text) is null or lower(coalesce(wing, '')) = lower(:w) or lower(left(coalesce(wing, ''), length(:w))) = lower(:w))
                """).param("sid", sid()).param("no", no).param("w", wing).query(Long.class).list();
        return ids.size() == 1 ? ids.get(0) : null;
    }

    private static LocalDate parseDate(String s) {
        if (s.contains("/")) return LocalDate.parse(s, DateTimeFormatter.ofPattern("d/M/yyyy"));
        return LocalDate.parse(s);
    }

    // ================================================================ parking data
    @GetMapping("/parking-data")
    public List<Map<String, Object>> parkingData() {
        return jdbc.sql("""
                with v as (
                  select ve.*, row_number() over (partition by ve.property_id, ve.vehicle_type order by ve.created_at, ve.id) as seq
                  from vehicles ve where ve.society_id = :sid and ve.is_active)
                select v.id, v.property_id, %s as unit, %s as owner_names, v.vehicle_type, v.reg_no, v.make_model, v.parking_slot, v.is_billable,
                       case when v.is_billable then v.seq end as billing_seq,
                       (select ps.rate from parking_slabs ps join charge_heads ch on ch.society_id = ps.society_id and ch.id = ps.charge_head_id
                         where ps.society_id = v.society_id and ch.calc_type = 'PARKING' and ch.is_active and ps.vehicle_type = v.vehicle_type and ps.slot_no <= v.seq
                         order by ps.slot_no desc limit 1) as slab_rate
                from v join properties p on p.society_id = v.society_id and p.id = v.property_id
                order by p.wing nulls first, p.unit_no, v.vehicle_type, v.seq
                """.formatted(UNIT, OWNERS)).param("sid", sid()).query().listOfRows();
    }

    /**
     * Import vehicles / parking from a CSV with a header row. Recognised columns (any order, case-insensitive):
     * unit (e.g. Krishna-501) or wing + flat; type (car / two-wheeler / bike / scooter / other); reg no; make / model;
     * slot; billable (yes / no). A vehicle already on record (same number) is updated or moved to the unit in the file.
     * With replace, vehicles of the units in the file that are not listed are removed.
     */
    @PostMapping("/parking-data/import")
    @Transactional
    public Map<String, Object> importParking(@Valid @RequestBody ParkingImportRequest r) {
        long sid = sid();
        boolean commit = Boolean.TRUE.equals(r.commit()), replace = Boolean.TRUE.equals(r.replace());
        List<List<String>> table = OnboardingController.parseCsv(r.csv().strip());
        if (table.size() < 2) throw Rows.bad("The file needs a header row and at least one vehicle");
        List<String> head = table.get(0).stream().map(h -> h.trim().toLowerCase().replaceAll("[^a-z0-9]", "")).toList();
        int cUnit = col(head, "unit", "unitno", "flat", "flatno", "property"), cWing = col(head, "wing", "block", "building", "tower"),
            cType = col(head, "type", "vehicletype", "vehicle", "category"), cReg = col(head, "regno", "registration", "registrationno", "vehicleno", "vehiclenumber", "number", "reg"),
            cModel = col(head, "makemodel", "model", "make"), cSlot = col(head, "slot", "parkingslot", "parking", "slotno"), cBill = col(head, "billable", "charge", "chargeable");
        if (cUnit < 0 || cReg < 0) throw Rows.bad("The header must have at least a unit (or flat) column and a vehicle number column");
        List<Map<String, Object>> rows = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Map<Long, Set<String>> perUnit = new LinkedHashMap<>();
        int added = 0, updated = 0, bad = 0, removed = 0;
        for (int i = 1; i < table.size(); i++) {
            List<String> c = table.get(i);
            if (c.stream().allMatch(x -> x.isBlank())) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            String unitText = (cWing >= 0 && !cell(c, cWing).isBlank() ? cell(c, cWing) + "-" : "") + cell(c, cUnit);
            String reg = cell(c, cReg).toUpperCase().replaceAll("\\s+", " ").trim(), key = reg.replace(" ", "");
            row.put("line", i + 1); row.put("unit", unitText); row.put("reg_no", reg);
            try {
                Long pid = findUnit(unitText);
                if (pid == null) throw new IllegalArgumentException("Unit not found");
                if (reg.isEmpty()) throw new IllegalArgumentException("Vehicle number missing");
                if (!seen.add(key)) throw new IllegalArgumentException("Same vehicle twice in the file");
                String type = vehicleType(cType >= 0 ? cell(c, cType) : "");
                String model = cModel >= 0 ? blank(cell(c, cModel)) : null, slot = cSlot >= 0 ? blank(cell(c, cSlot)) : null;
                String bt = cBill >= 0 ? cell(c, cBill).trim().toLowerCase() : "";
                boolean billable = !(bt.startsWith("n") || bt.equals("0") || bt.equals("false"));
                row.put("vehicle_type", type); row.put("make_model", model); row.put("parking_slot", slot); row.put("billable", billable);
                perUnit.computeIfAbsent(pid, k -> new HashSet<>()).add(key);
                List<Map<String, Object>> ex = jdbc.sql("""
                        select v.id, v.property_id, coalesce(p.wing || '-', '') || p.unit_no as unit from vehicles v
                        join properties p on p.society_id = v.society_id and p.id = v.property_id
                        where v.society_id = :sid and v.is_active and upper(replace(v.reg_no, ' ', '')) = :k""").param("sid", sid).param("k", key).query().listOfRows();
                if (ex.isEmpty()) {
                    row.put("action", "ADD"); added++;
                    if (commit) jdbc.sql("""
                            insert into vehicles (society_id, property_id, vehicle_type, reg_no, make_model, parking_slot, is_billable)
                            values (:sid, :p, :t, :reg, :mm, :slot, :b)""").param("sid", sid).param("p", pid).param("t", type).param("reg", reg)
                            .param("mm", model).param("slot", slot).param("b", billable).update();
                } else {
                    Map<String, Object> old = ex.get(0);
                    boolean moved = ((Number) old.get("property_id")).longValue() != pid;
                    row.put("action", moved ? "MOVE" : "UPDATE");
                    if (moved) row.put("note", "Moved from " + old.get("unit"));
                    updated++;
                    if (commit) jdbc.sql("""
                            update vehicles set property_id = :p, vehicle_type = :t, reg_no = :reg, make_model = coalesce(:mm, make_model),
                                   parking_slot = coalesce(:slot, parking_slot), is_billable = :b
                            where society_id = :sid and id = :id""").param("sid", sid).param("id", ((Number) old.get("id")).longValue()).param("p", pid)
                            .param("t", type).param("reg", reg).param("mm", model).param("slot", slot).param("b", billable).update();
                }
            } catch (IllegalArgumentException e) {
                row.put("action", "ERROR"); row.put("error", e.getMessage()); bad++;
            }
            rows.add(row);
        }
        if (replace) {
            for (Map.Entry<Long, Set<String>> u : perUnit.entrySet()) {
                for (Map<String, Object> v : jdbc.sql("""
                        select v.id, v.reg_no, v.vehicle_type, coalesce(p.wing || '-', '') || p.unit_no as unit from vehicles v
                        join properties p on p.society_id = v.society_id and p.id = v.property_id
                        where v.society_id = :sid and v.property_id = :p and v.is_active""").param("sid", sid).param("p", u.getKey()).query().listOfRows()) {
                    if (u.getValue().contains(String.valueOf(v.get("reg_no")).toUpperCase().replace(" ", ""))) continue;
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("unit", v.get("unit")); row.put("reg_no", v.get("reg_no")); row.put("vehicle_type", v.get("vehicle_type"));
                    row.put("action", "REMOVE"); row.put("note", "Not in the file");
                    rows.add(row); removed++;
                    if (commit) jdbc.sql("update vehicles set is_active = false where society_id = :sid and id = :id").param("sid", sid).param("id", ((Number) v.get("id")).longValue()).update();
                }
            }
        }
        if (commit && bad > 0) throw Rows.bad("Fix the " + bad + " row(s) with errors before importing");
        if (commit) audit.log("PARKING_IMPORTED", "vehicle", null, Map.of("added", added, "updated", updated, "removed", removed));
        return Map.of("rows", rows, "added", added, "updated", updated, "removed", removed, "errors", bad, "committed", commit);
    }

    private static int col(List<String> head, String... names) {
        for (String n : names) { int i = head.indexOf(n); if (i >= 0) return i; }
        return -1;
    }

    private static String cell(List<String> row, int i) {
        return i >= 0 && i < row.size() ? row.get(i).trim() : "";
    }

    private static String vehicleType(String t) {
        String x = t.toLowerCase().replaceAll("[^a-z0-9]", "");
        if (x.isEmpty() || x.contains("car") || x.startsWith("4") || x.contains("four") || x.contains("suv") || x.contains("jeep")) return "CAR";
        if (x.startsWith("2") || x.contains("two") || x.contains("bike") || x.contains("scoot") || x.contains("motor") || x.contains("cycle") && !x.contains("bicycle")) return "TWO_WHEELER";
        if (x.equals("other") || x.contains("bicycle") || x.contains("ev")) return "OTHER";
        throw new IllegalArgumentException("Unknown vehicle type \"" + t + "\" (use car / two-wheeler / other)");
    }

    // ================================================================ non-member billing
    @GetMapping("/non-member/parties")
    public List<Map<String, Object>> parties() {
        return jdbc.sql("""
                select np.*, (select coalesce(sum(total - paid_amount), 0) from non_member_bills b where b.society_id = np.society_id and b.party_id = np.id and b.status in ('OPEN','PARTIAL')) as due,
                       (select count(*) from non_member_bills b where b.society_id = np.society_id and b.party_id = np.id) as bill_count
                from non_member_parties np where np.society_id = :sid order by np.name""").param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/non-member/parties")
    public Map<String, Object> addParty(@Valid @RequestBody PartyRequest r) {
        long id = jdbc.sql("insert into non_member_parties (society_id, name, phone, email, gstin, address) values (:sid, :n, :p, :e, :g, :a) returning id")
                .param("sid", sid()).param("n", r.name().trim()).param("p", blank(r.phone())).param("e", blank(r.email()))
                .param("g", blank(r.gstin())).param("a", blank(r.address())).query(Long.class).single();
        return Map.of("id", id);
    }

    @PutMapping("/non-member/parties/{id}")
    public Map<String, Object> updateParty(@PathVariable long id, @Valid @RequestBody PartyRequest r) {
        jdbc.sql("update non_member_parties set name = :n, phone = :p, email = :e, gstin = :g, address = :a, is_active = coalesce(:act, is_active) where society_id = :sid and id = :id")
            .param("sid", sid()).param("id", id).param("n", r.name().trim()).param("p", blank(r.phone())).param("e", blank(r.email()))
            .param("g", blank(r.gstin())).param("a", blank(r.address())).param("act", r.active()).update();
        return Map.of("id", id);
    }

    @GetMapping("/non-member/items")
    public List<Map<String, Object>> nmItems() {
        return jdbc.sql("""
                select i.*, a.name as account_name from non_member_items i join accounts a on a.society_id = i.society_id and a.id = i.income_account_id
                where i.society_id = :sid order by i.is_active desc, i.name""").param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/non-member/items")
    @PreAuthorize(COMMITTEE)
    public Map<String, Object> addItem(@Valid @RequestBody NmItemRequest r) {
        long id = jdbc.sql("insert into non_member_items (society_id, name, rate, unit_label, income_account_id, gst_rate, hsn_sac) values (:sid, :n, :r, :u, :a, :g, :h) returning id")
                .param("sid", sid()).param("n", r.name().trim()).param("r", r.rate()).param("u", blank(r.unitLabel())).param("a", r.incomeAccountId())
                .param("g", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate()).param("h", blank(r.hsnSac())).query(Long.class).single();
        return Map.of("id", id);
    }

    @PutMapping("/non-member/items/{id}")
    @PreAuthorize(COMMITTEE)
    public Map<String, Object> updateItem(@PathVariable long id, @Valid @RequestBody NmItemRequest r) {
        jdbc.sql("""
                update non_member_items set name = :n, rate = :r, unit_label = :u, income_account_id = :a, gst_rate = :g, hsn_sac = :h,
                       is_active = coalesce(:act, is_active) where society_id = :sid and id = :id""")
            .param("sid", sid()).param("id", id).param("n", r.name().trim()).param("r", r.rate()).param("u", blank(r.unitLabel()))
            .param("a", r.incomeAccountId()).param("g", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate()).param("h", blank(r.hsnSac()))
            .param("act", r.active()).update();
        return Map.of("id", id);
    }

    @GetMapping("/non-member/bills")
    public List<Map<String, Object>> nmBills() {
        return jdbc.sql("""
                select b.id, b.bill_no, b.bill_date, b.due_date, b.subtotal, b.cgst, b.sgst, b.total, b.paid_amount, b.total - b.paid_amount as balance,
                       b.status, b.remarks, cast(b.items as text) as items_json, np.name as party_name, np.phone as party_phone, np.email as party_email, np.gstin as party_gstin,
                       (select string_agg(r.mode || ' ' || r.amount || ' on ' || to_char(r.receipt_date, 'DD Mon YYYY'), '; ') from non_member_receipts r
                         where r.society_id = b.society_id and r.bill_id = b.id) as receipts
                from non_member_bills b join non_member_parties np on np.society_id = b.society_id and np.id = b.party_id
                where b.society_id = :sid order by b.bill_date desc, b.id desc""").param("sid", sid()).query().listOfRows();
    }

    @PostMapping("/non-member/bills")
    @Transactional
    public Map<String, Object> addNmBill(@Valid @RequestBody NmBillRequest r) throws JsonProcessingException {
        List<Map<String, Object>> items = new ArrayList<>();
        for (NmLine l : r.items()) {
            Long acc = l.incomeAccountId();
            BigDecimal gst = l.gstRate();
            String hsn = null;
            if (l.itemId() != null) {
                Map<String, Object> it = Rows.one(jdbc.sql("select * from non_member_items where society_id = :sid and id = :id").param("sid", sid()).param("id", l.itemId()).query().listOfRows(), "Item");
                if (acc == null) acc = ((Number) it.get("income_account_id")).longValue();
                if (gst == null) gst = (BigDecimal) it.get("gst_rate");
                hsn = (String) it.get("hsn_sac");
            }
            if (acc == null) throw Rows.bad("Choose an income account for \"" + l.description() + "\"");
            BigDecimal qty = l.quantity() == null ? BigDecimal.ONE : l.quantity();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("item_id", l.itemId());
            m.put("description", l.description().trim());
            m.put("quantity", qty);
            m.put("rate", l.rate());
            m.put("amount", qty.multiply(l.rate()).setScale(2, java.math.RoundingMode.HALF_UP));
            m.put("gst_rate", gst == null ? BigDecimal.ZERO : gst);
            m.put("income_account_id", acc);
            m.put("hsn_sac", hsn);
            items.add(m);
        }
        long id = jdbc.sql("select create_non_member_bill(:sid, :p, :d, :dd, cast(:items as jsonb), :u, :rem)")
                .param("sid", sid()).param("p", r.partyId()).param("d", r.billDate()).param("dd", r.dueDate())
                .param("items", mapper.writeValueAsString(items)).param("u", CurrentUser.id()).param("rem", blank(r.remarks()))
                .query(Long.class).single();
        audit.log("NON_MEMBER_BILL_CREATED", "non_member_bill", id, Map.of("partyId", r.partyId()));
        return Map.of("id", id);
    }

    @PostMapping("/non-member/bills/{id}/receipts")
    @Transactional
    public Map<String, Object> nmReceipt(@PathVariable long id, @Valid @RequestBody NmReceiptRequest r) {
        if (!List.of("CASH", "UPI", "NEFT", "CHEQUE", "OTHER").contains(r.mode())) throw Rows.bad("Invalid mode");
        long rid = jdbc.sql("select record_non_member_receipt(:sid, :b, :d, :a, :m, :ref, :bank, :u)")
                .param("sid", sid()).param("b", id).param("d", r.date()).param("a", r.amount()).param("m", r.mode())
                .param("ref", r.reference()).param("bank", "CASH".equals(r.mode()) ? null : r.bankAccountId()).param("u", CurrentUser.id())
                .query(Long.class).single();
        audit.log("NON_MEMBER_RECEIPT", "non_member_bill", id, Map.of("amount", r.amount()));
        return Map.of("id", rid);
    }

    private boolean smsEnabled(long sid) {
        return jdbc.sql("select sms_enabled from societies where id = :sid").param("sid", sid).query(Boolean.class).optional().orElse(false);
    }

    private static String mobile10(String raw) {
        String d = raw == null ? "" : raw.replaceAll("\\D", "");
        return d.length() >= 10 ? d.substring(d.length() - 10) : null;
    }
}
