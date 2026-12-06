package com.saikutir.erp.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.common.SocietyConfigService;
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
                             Boolean gstApplicable, BigDecimal gstRate, String hsnSac, Boolean recurring, Boolean active,
                             String rateBasis, Long baseHeadId, String occupancy, Boolean gstAlways, String description,
                             Integer sortOrder, Long schemeId, BigDecimal minRate, String meterUnit) {}
    record SlabRequest(@NotBlank String vehicleType, @NotNull Integer slotNo, @NotNull BigDecimal rate) {}
    record PreviewRequest(@NotNull Long propertyId, String frequency, LocalDate periodStart, LocalDate billDate) {}
    record TemplateRequest(@NotBlank String template) {}
    record GenerateRequest(List<Long> propertyIds) {}
    record InterestRequest(@NotBlank String method, BigDecimal ratePct, Integer graceDays, BigDecimal flatFee, BigDecimal minAmount, Boolean onInterest) {}
    record SaveTemplateRequest(@NotBlank String name, String description) {}

    static final List<String> CALC_TYPES = List.of("FIXED", "PER_SQFT", "PERCENT_OF_HEAD", "PARKING", "INTEREST", "MANUAL", "PCT_OF_COST", "METERED");
    record RateRequest(String propertyType, Long propertyId, @NotNull BigDecimal rate, LocalDate effectiveFrom) {}
    record CycleRequest(@NotBlank String name, @NotBlank String frequency, @NotNull LocalDate periodStart,
                        @NotNull LocalDate periodEnd, @NotNull LocalDate billDate, @NotNull LocalDate dueDate,
                        Long schemeId, LocalDate autoGenerateOn, String generateMode) {}
    record AdhocItem(Long chargeHeadId, Long incomeAccountId, String description, @NotNull BigDecimal amount, BigDecimal gstRate) {}
    record AdhocBillRequest(@NotNull Long propertyId, @NotNull LocalDate billDate, @NotNull LocalDate dueDate,
                            @NotEmpty List<AdhocItem> items, String remarks) {}

    private final JdbcClient jdbc;
    private final ObjectMapper mapper;
    private final AuditService audit;
    private final SocietyConfigService config;

    public BillingController(JdbcClient jdbc, ObjectMapper mapper, AuditService audit, SocietyConfigService config) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.audit = audit;
        this.config = config;
    }

    // ------------------------------------------------------------ charge heads & rates
    @GetMapping("/charge-heads")
    public List<Map<String, Object>> chargeHeads() {
        return jdbc.sql("""
                select ch.*, a.name as income_account_name, b.name as base_head_name,
                       (select bs.name from billing_schemes bs where bs.society_id = ch.society_id and bs.id = ch.scheme_id) as scheme_name,
                       (select count(*) from charge_rates cr where cr.society_id = ch.society_id and cr.charge_head_id = ch.id) as rate_count,
                       (select count(*) from parking_slabs ps where ps.society_id = ch.society_id and ps.charge_head_id = ch.id) as slab_count,
                       (select cast(json_agg(json_build_object('label', x.lbl, 'rate', x.rate, 'scope', x.ord) order by x.ord, x.lbl) as text) from (
                           select distinct on (coalesce(cr.property_id, 0), coalesce(cr.property_type, ''))
                                  case when cr.property_id is not null then (select coalesce(p.wing || '-', '') || p.unit_no from properties p where p.society_id = cr.society_id and p.id = cr.property_id)
                                       when cr.property_type is not null then coalesce((select ut.name from unit_types ut where ut.society_id = cr.society_id and ut.code = cr.property_type), cr.property_type)
                                       else 'All units' end as lbl,
                                  cr.rate, case when cr.property_id is not null then 2 when cr.property_type is not null then 1 else 0 end as ord
                           from charge_rates cr where cr.society_id = ch.society_id and cr.charge_head_id = ch.id and cr.effective_from <= current_date
                           order by coalesce(cr.property_id, 0), coalesce(cr.property_type, ''), cr.effective_from desc) x) as current_rates,
                       (select cast(json_agg(json_build_object('type', ps.vehicle_type, 'slot', ps.slot_no, 'rate', ps.rate) order by ps.vehicle_type, ps.slot_no) as text)
                          from parking_slabs ps where ps.society_id = ch.society_id and ps.charge_head_id = ch.id) as current_slabs
                from charge_heads ch
                join accounts a on a.society_id = ch.society_id and a.id = ch.income_account_id
                left join charge_heads b on b.society_id = ch.society_id and b.id = ch.base_head_id
                where ch.society_id = :sid order by ch.sort_order, ch.name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/charge-heads")
    @Transactional
    public Map<String, Object> createHead(@Valid @RequestBody ChargeHeadRequest r) {
        validate(r);
        long sid = TenantContext.require();
        int order = r.sortOrder() != null ? r.sortOrder()
                : jdbc.sql("select coalesce(max(sort_order), 0) + 1 from charge_heads where society_id = :sid and calc_type <> 'INTEREST'")
                      .param("sid", sid).query(Integer.class).single();
        long id = jdbc.sql("""
                insert into charge_heads (society_id, code, name, calc_type, income_account_id, gst_applicable, gst_rate, hsn_sac,
                                          is_recurring, rate_basis, base_head_id, occupancy, gst_always, description, sort_order,
                                          scheme_id, min_rate, meter_unit)
                values (:sid, :code, :name, :calc, :acc, :gst, :rate, :hsn, :rec, :basis, :base, :occ, :always, :descr, :ord,
                        :scheme, :min, :mu) returning id
                """)
            .param("scheme", r.schemeId()).param("min", r.minRate()).param("mu", PropertyController.blankToNull(r.meterUnit()))
            .param("sid", sid).param("code", SocietyConfigService.codeFor(r.code())).param("name", r.name().trim())
            .param("calc", calc(r)).param("acc", r.incomeAccountId()).param("gst", Boolean.TRUE.equals(r.gstApplicable()))
            .param("rate", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate()).param("hsn", PropertyController.blankToNull(r.hsnSac()))
            .param("rec", recurring(r)).param("basis", basis(r)).param("base", r.baseHeadId())
            .param("occ", PropertyController.blankToNull(r.occupancy())).param("always", Boolean.TRUE.equals(r.gstAlways()))
            .param("descr", PropertyController.blankToNull(r.description())).param("ord", order)
            .query(Long.class).single();
        audit.log("CHARGE_HEAD_CREATED", "charge_head", id, Map.of("code", r.code()));
        return Map.of("id", id);
    }

    @PutMapping("/charge-heads/{id}")
    @Transactional
    public Map<String, Object> updateHead(@PathVariable long id, @Valid @RequestBody ChargeHeadRequest r) {
        validate(r);
        if (r.baseHeadId() != null && r.baseHeadId() == id) throw Rows.bad("A charge cannot be a percentage of itself");
        int n = jdbc.sql("""
                update charge_heads set name = :name, calc_type = :calc, income_account_id = :acc, gst_applicable = :gst,
                       gst_rate = :rate, hsn_sac = :hsn, is_recurring = :rec, is_active = coalesce(:active, is_active),
                       rate_basis = :basis, base_head_id = :base, occupancy = :occ, gst_always = :always,
                       description = :descr, sort_order = coalesce(:ord, sort_order),
                       scheme_id = :scheme, min_rate = :min, meter_unit = :mu
                where society_id = :sid and id = :id
                """)
            .param("scheme", r.schemeId()).param("min", r.minRate()).param("mu", PropertyController.blankToNull(r.meterUnit()))
            .param("sid", TenantContext.require()).param("id", id).param("name", r.name().trim())
            .param("calc", calc(r)).param("acc", r.incomeAccountId())
            .param("gst", Boolean.TRUE.equals(r.gstApplicable())).param("rate", r.gstRate() == null ? BigDecimal.ZERO : r.gstRate())
            .param("hsn", PropertyController.blankToNull(r.hsnSac())).param("rec", recurring(r))
            .param("active", r.active()).param("basis", basis(r)).param("base", r.baseHeadId())
            .param("occ", PropertyController.blankToNull(r.occupancy())).param("always", Boolean.TRUE.equals(r.gstAlways()))
            .param("descr", PropertyController.blankToNull(r.description())).param("ord", r.sortOrder())
            .update();
        if (n == 0) throw Rows.bad("Charge head not found");
        audit.log("CHARGE_HEAD_UPDATED", "charge_head", id, Map.of("code", r.code()));
        return Map.of("id", id);
    }

    private static void validate(ChargeHeadRequest r) {
        String c = calc(r);
        if (!CALC_TYPES.contains(c)) throw Rows.bad("Unknown calculation type " + c);
        if ("PERCENT_OF_HEAD".equals(c) && r.baseHeadId() == null) throw Rows.bad("Choose the charge this percentage is based on");
        if (r.rateBasis() != null && !List.of("PER_MONTH", "PER_BILL").contains(r.rateBasis())) throw Rows.bad("Rate basis must be PER_MONTH or PER_BILL");
        if (r.occupancy() != null && !r.occupancy().isBlank() && !List.of("OWNER_OCCUPIED", "TENANTED", "VACANT").contains(r.occupancy()))
            throw Rows.bad("Invalid occupancy filter");
    }
    private static String calc(ChargeHeadRequest r) { return r.calcType() == null ? "FIXED" : r.calcType(); }
    private static String basis(ChargeHeadRequest r) { return r.rateBasis() == null ? "PER_MONTH" : r.rateBasis(); }
    private static boolean recurring(ChargeHeadRequest r) { return !"MANUAL".equals(calc(r)) && (r.recurring() == null || r.recurring()); }

    // ------------------------------------------------------------ parking slabs
    @GetMapping("/charge-heads/{id}/slabs")
    public List<Map<String, Object>> slabs(@PathVariable long id) {
        return jdbc.sql("select id, vehicle_type, slot_no, rate from parking_slabs where society_id = :sid and charge_head_id = :h order by vehicle_type, slot_no")
                .param("sid", TenantContext.require()).param("h", id).query().listOfRows();
    }

    /** Replaces all slabs of a parking head in one go (1st / 2nd / 3rd+ vehicle rates per vehicle type). */
    @PutMapping("/charge-heads/{id}/slabs")
    @Transactional
    public Map<String, Object> saveSlabs(@PathVariable long id, @RequestBody List<@Valid SlabRequest> slabs) {
        long sid = TenantContext.require();
        jdbc.sql("delete from parking_slabs where society_id = :sid and charge_head_id = :h").param("sid", sid).param("h", id).update();
        for (SlabRequest s : slabs) {
            if (!List.of("CAR", "TWO_WHEELER", "OTHER").contains(s.vehicleType())) throw Rows.bad("Invalid vehicle type");
            if (s.rate().signum() < 0 || s.slotNo() < 1 || s.slotNo() > 10) throw Rows.bad("Invalid slab");
            jdbc.sql("insert into parking_slabs (society_id, charge_head_id, vehicle_type, slot_no, rate) values (:sid, :h, :t, :n, :r)")
                .param("sid", sid).param("h", id).param("t", s.vehicleType()).param("n", s.slotNo()).param("r", s.rate()).update();
        }
        audit.log("PARKING_SLABS_SAVED", "charge_head", id, Map.of("slabs", slabs.size()));
        return Map.of("slabs", slabs.size());
    }

    // ------------------------------------------------------------ late-payment interest
    @GetMapping("/interest")
    public Map<String, Object> interest() {
        return jdbc.sql("""
                select interest_method, interest_rate_pct, grace_days, interest_flat_fee, interest_min_amount, interest_on_interest, due_days,
                       (select count(*) from charge_heads where society_id = :sid and calc_type = 'INTEREST' and is_active) as interest_heads
                from society_settings where society_id = :sid""").param("sid", TenantContext.require()).query().singleRow();
    }

    @PutMapping("/interest")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> setInterest(@Valid @RequestBody InterestRequest r) {
        long sid = TenantContext.require();
        if (!List.of("NONE", "CALENDAR_MONTH", "PER_30_DAYS", "DAILY", "CYCLE", "FLAT").contains(r.method())) throw Rows.bad("Unknown interest method");
        if (r.ratePct() != null && (r.ratePct().signum() < 0 || r.ratePct().compareTo(new BigDecimal("60")) > 0)) throw Rows.bad("Rate must be between 0 and 60% p.a.");
        if (r.graceDays() != null && (r.graceDays() < 0 || r.graceDays() > 90)) throw Rows.bad("Grace days must be 0-90");
        jdbc.sql("""
                update society_settings set interest_method = :m, interest_rate_pct = coalesce(:r, interest_rate_pct), grace_days = coalesce(:g, grace_days),
                       interest_flat_fee = coalesce(:f, interest_flat_fee), interest_min_amount = coalesce(:min, interest_min_amount),
                       interest_on_interest = coalesce(:oi, interest_on_interest)
                where society_id = :sid""")
            .param("sid", sid).param("m", r.method()).param("r", r.ratePct()).param("g", r.graceDays()).param("f", r.flatFee())
            .param("min", r.minAmount()).param("oi", r.onInterest()).update();
        // Interest posts through an "Interest on arrears" head; create one if the society has none.
        if (!"NONE".equals(r.method())) jdbc.sql("""
                insert into charge_heads (society_id, code, name, calc_type, rate_basis, income_account_id, gst_applicable, gst_rate, gst_always, sort_order, is_recurring)
                select :sid, 'INTEREST', 'Interest on Arrears', 'INTEREST', 'PER_BILL',
                       coalesce((select id from accounts where society_id = :sid and code = '4300'),
                                (select id from accounts where society_id = :sid and account_type = 'INCOME' and property_id is null order by code limit 1)),
                       false, 0, false, 999, true
                where not exists (select 1 from charge_heads where society_id = :sid and calc_type = 'INTEREST')
                on conflict (society_id, code) do nothing""").param("sid", sid).update();
        audit.log("INTEREST_RULES_UPDATED", "society", sid, Map.of("method", r.method()));
        return interest();
    }

    // ------------------------------------------------------------ templates & preview
    @GetMapping("/templates")
    public List<Map<String, Object>> templates() {
        List<Map<String, Object>> out = new ArrayList<>();
        SocietyConfigService.TEMPLATES.forEach((k, v) -> out.add(Map.of("code", k, "description", v, "builtIn", true)));
        jdbc.sql("""
                select t.id, t.name, t.description, jsonb_array_length(t.heads) as head_count, t.created_at, u.full_name as created_by_name,
                       (select string_agg(h->>'name', ', ') from jsonb_array_elements(t.heads) h) as head_names
                from charge_templates t left join users u on u.id = t.created_by where t.society_id = :sid order by t.created_at desc
                """).param("sid", TenantContext.require()).query().listOfRows().forEach(r -> {
            Map<String, Object> m = new LinkedHashMap<>(r);
            m.put("code", "SAVED:" + r.get("id"));
            m.put("builtIn", false);
            out.add(m);
        });
        return out;
    }

    /** Saves the society's current active charge heads (with today's default / unit-type rates and parking slabs) as a named template. */
    @PostMapping("/templates/save")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> saveTemplate(@Valid @RequestBody SaveTemplateRequest r) {
        long sid = TenantContext.require();
        String heads = jdbc.sql("""
                select coalesce(jsonb_agg(jsonb_build_object(
                    'code', ch.code, 'name', ch.name, 'calc_type', ch.calc_type, 'rate_basis', ch.rate_basis, 'account', a.code,
                    'gst_applicable', ch.gst_applicable, 'gst_rate', ch.gst_rate, 'gst_always', ch.gst_always, 'hsn_sac', ch.hsn_sac,
                    'base', bh.code, 'occupancy', ch.occupancy, 'sort_order', ch.sort_order, 'description', ch.description,
                    'is_recurring', ch.is_recurring, 'min_rate', ch.min_rate, 'meter_unit', ch.meter_unit, 'scheme', bs.name,
                    'rates', (select coalesce(jsonb_agg(jsonb_build_object('type', x.property_type, 'rate', x.rate)), '[]'::jsonb) from (
                                select distinct on (cr.property_type) cr.property_type, cr.rate from charge_rates cr
                                where cr.society_id = ch.society_id and cr.charge_head_id = ch.id and cr.property_id is null
                                  and coalesce(cr.effective_from, date '1900-01-01') <= current_date
                                  and (cr.effective_to is null or cr.effective_to >= current_date)
                                order by cr.property_type, cr.effective_from desc nulls last) x),
                    'slabs', (select coalesce(jsonb_agg(jsonb_build_object('type', ps.vehicle_type, 'slot', ps.slot_no, 'rate', ps.rate)), '[]'::jsonb)
                              from parking_slabs ps where ps.society_id = ch.society_id and ps.charge_head_id = ch.id)
                  ) order by ch.sort_order, ch.id), '[]'::jsonb)::text
                from charge_heads ch
                join accounts a on a.society_id = ch.society_id and a.id = ch.income_account_id
                left join charge_heads bh on bh.society_id = ch.society_id and bh.id = ch.base_head_id
                left join billing_schemes bs on bs.society_id = ch.society_id and bs.id = ch.scheme_id
                where ch.society_id = :sid and ch.is_active
                """).param("sid", sid).query(String.class).single();
        if ("[]".equals(heads)) throw Rows.bad("There are no active charge heads to save");
        long id = jdbc.sql("""
                insert into charge_templates (society_id, name, description, heads, created_by) values (:sid, :n, :d, cast(:h as jsonb), :u)
                on conflict (society_id, name) do update set description = excluded.description, heads = excluded.heads, created_at = now()
                returning id""")
            .param("sid", sid).param("n", r.name().trim()).param("d", r.description()).param("h", heads).param("u", CurrentUser.id())
            .query(Long.class).single();
        audit.log("CHARGE_TEMPLATE_SAVED", "charge_template", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @DeleteMapping("/templates/{id}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    public Map<String, Object> deleteTemplate(@PathVariable long id) {
        int n = jdbc.sql("delete from charge_templates where society_id = :sid and id = :id").param("sid", TenantContext.require()).param("id", id).update();
        if (n == 0) throw Rows.bad("Template not found");
        audit.log("CHARGE_TEMPLATE_DELETED", "charge_template", id, Map.of());
        return Map.of("status", "ok");
    }

    @SuppressWarnings("unchecked")
    private int applySaved(long sid, long templateId) throws JsonProcessingException {
        String raw = jdbc.sql("select heads::text from charge_templates where society_id = :sid and id = :id").param("sid", sid).param("id", templateId)
            .query(String.class).optional().orElseThrow(() -> Rows.bad("Template not found"));
        List<Map<String, Object>> heads = mapper.readValue(raw, List.class);
        Map<String, Long> ids = new HashMap<>();
        for (Map<String, Object> h : heads) {
            long headId = jdbc.sql("""
                    insert into charge_heads (society_id, code, name, calc_type, rate_basis, income_account_id, gst_applicable, gst_rate, gst_always,
                                              hsn_sac, occupancy, sort_order, description, is_recurring, min_rate, meter_unit, scheme_id)
                    values (:sid, :code, :name, :calc, :basis, (select id from accounts where society_id = :sid and code = :acc),
                            :gst, :rate, :always, :hsn, :occ, :ord, :descr, :rec, :min, :mu,
                            (select id from billing_schemes where society_id = :sid and name = :scheme))
                    on conflict (society_id, code) do update set name = excluded.name, calc_type = excluded.calc_type, rate_basis = excluded.rate_basis,
                        income_account_id = excluded.income_account_id, gst_applicable = excluded.gst_applicable, gst_rate = excluded.gst_rate,
                        gst_always = excluded.gst_always, hsn_sac = excluded.hsn_sac, occupancy = excluded.occupancy, sort_order = excluded.sort_order,
                        description = excluded.description, is_recurring = excluded.is_recurring, min_rate = excluded.min_rate,
                        meter_unit = excluded.meter_unit, scheme_id = excluded.scheme_id, is_active = true
                    returning id""")
                .param("sid", sid).param("code", h.get("code")).param("name", h.get("name")).param("calc", h.get("calc_type"))
                .param("basis", h.get("rate_basis")).param("acc", h.get("account")).param("gst", Boolean.TRUE.equals(h.get("gst_applicable")))
                .param("rate", num(h.get("gst_rate"))).param("always", Boolean.TRUE.equals(h.get("gst_always"))).param("hsn", h.get("hsn_sac"))
                .param("occ", h.get("occupancy")).param("ord", h.get("sort_order") == null ? 0 : ((Number) h.get("sort_order")).intValue())
                .param("descr", h.get("description")).param("rec", !Boolean.FALSE.equals(h.get("is_recurring"))).param("min", num(h.get("min_rate")))
                .param("mu", h.get("meter_unit")).param("scheme", h.get("scheme")).query(Long.class).single();
            ids.put((String) h.get("code"), headId);
            List<Map<String, Object>> rates = (List<Map<String, Object>>) h.getOrDefault("rates", List.of());
            if (!rates.isEmpty()) {
                jdbc.sql("delete from charge_rates where society_id = :sid and charge_head_id = :h and property_id is null").param("sid", sid).param("h", headId).update();
                for (Map<String, Object> rt : rates)
                    jdbc.sql("insert into charge_rates (society_id, charge_head_id, property_type, rate) values (:sid, :h, :t, :r)")
                        .param("sid", sid).param("h", headId).param("t", rt.get("type")).param("r", num(rt.get("rate"))).update();
            }
            List<Map<String, Object>> slabs = (List<Map<String, Object>>) h.getOrDefault("slabs", List.of());
            if (!slabs.isEmpty()) {
                jdbc.sql("delete from parking_slabs where society_id = :sid and charge_head_id = :h").param("sid", sid).param("h", headId).update();
                for (Map<String, Object> sl : slabs)
                    jdbc.sql("insert into parking_slabs (society_id, charge_head_id, vehicle_type, slot_no, rate) values (:sid, :h, :t, :n, :r)")
                        .param("sid", sid).param("h", headId).param("t", sl.get("type")).param("n", ((Number) sl.get("slot")).intValue())
                        .param("r", num(sl.get("rate"))).update();
            }
        }
        for (Map<String, Object> h : heads) {
            Long base = h.get("base") == null ? null : ids.getOrDefault((String) h.get("base"),
                jdbc.sql("select id from charge_heads where society_id = :sid and code = :c").param("sid", sid).param("c", h.get("base")).query(Long.class).optional().orElse(null));
            jdbc.sql("update charge_heads set base_head_id = :b where society_id = :sid and id = :id").param("sid", sid).param("b", base).param("id", ids.get((String) h.get("code"))).update();
        }
        return heads.size();
    }

    private static BigDecimal num(Object o) { return o == null ? null : new BigDecimal(o.toString()); }

    @PostMapping("/templates/apply")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> applyTemplate(@Valid @RequestBody TemplateRequest r) throws JsonProcessingException {
        int n = r.template().startsWith("SAVED:") ? applySaved(TenantContext.require(), Long.parseLong(r.template().substring(6)))
                : config.applyTemplate(TenantContext.require(), r.template());
        audit.log("CHARGE_TEMPLATE_APPLIED", "charge_head", null, Map.of("template", r.template()));
        return Map.of("heads", n);
    }

    /** Shows exactly what a unit's bill would contain, without saving anything. */
    @PostMapping("/preview")
    public Map<String, Object> preview(@Valid @RequestBody PreviewRequest r) throws JsonProcessingException {
        long sid = TenantContext.require();
        String freq = r.frequency() != null ? r.frequency()
                : jdbc.sql("""
                    select coalesce((select bs.frequency from billing_schemes bs where bs.society_id = :sid and bs.id = scheme_for_property(:sid, :p)),
                                    (select billing_frequency from society_settings where society_id = :sid))
                    """).param("sid", sid).param("p", r.propertyId()).query(String.class).single();
        int months = "QUARTERLY".equals(freq) ? 3 : 1;
        LocalDate start = r.periodStart() != null ? r.periodStart() : LocalDate.now().withDayOfMonth(1);
        LocalDate billDate = r.billDate() != null ? r.billDate() : start;
        String json = jdbc.sql("select cast(compute_bill_items(:sid, :p, :ps, :m, :bd) as text)")
                .param("sid", sid).param("p", r.propertyId()).param("ps", start).param("m", months).param("bd", billDate)
                .query(String.class).single();
        List<Map<String, Object>> items = mapper.readValue(json, mapper.getTypeFactory().constructCollectionType(List.class, Map.class));
        boolean whole = jdbc.sql("select round_to_rupee from society_settings where society_id = :sid").param("sid", sid).query(Boolean.class).single();
        BigDecimal sub = BigDecimal.ZERO, gst = BigDecimal.ZERO;
        for (Map<String, Object> it : items) {
            BigDecimal amt = new BigDecimal(String.valueOf(it.get("amount")));
            BigDecimal rate = new BigDecimal(String.valueOf(it.getOrDefault("gst_rate", 0)));
            BigDecimal half = amt.multiply(rate).divide(new BigDecimal(200), whole ? 0 : 2, java.math.RoundingMode.HALF_UP);
            it.put("cgst", half);
            it.put("sgst", half);
            sub = sub.add(amt);
            gst = gst.add(half.multiply(new BigDecimal(2)));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("frequency", freq);
        out.put("items", items);
        out.put("subtotal", sub);
        out.put("gst", gst);
        out.put("total", sub.add(gst));
        return out;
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
                       (select count(*) from proforma_bills pb where pb.society_id = c.society_id and pb.billing_cycle_id = c.id) as proforma_count,
                       (select coalesce(sum(total), 0) from proforma_bills pb where pb.society_id = c.society_id and pb.billing_cycle_id = c.id) as proforma_total,
                       (select count(*) from cycle_units(c.society_id, c.id)) as unit_count,
                       (select bs.name from billing_schemes bs where bs.society_id = c.society_id and bs.id = c.scheme_id) as scheme_name,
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
                insert into billing_cycles (society_id, financial_year_id, name, frequency, period_start, period_end, bill_date, due_date,
                                            scheme_id, auto_generate_on, generate_mode)
                values (:sid, :fy, :name, :freq, :ps, :pe, :bd, :dd, :scheme, :auto, :mode) returning id
                """)
            .param("scheme", r.schemeId()).param("auto", r.autoGenerateOn())
            .param("mode", "PROFORMA".equals(r.generateMode()) ? "PROFORMA" : "FINAL")
            .param("sid", sid).param("fy", fy).param("name", r.name().trim()).param("freq", r.frequency())
            .param("ps", r.periodStart()).param("pe", r.periodEnd()).param("bd", r.billDate()).param("dd", r.dueDate())
            .query(Long.class).single();
        audit.log("BILLING_CYCLE_CREATED", "billing_cycle", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    /** Creates one bill per active property, posts the accounting entries. Safe to run again: billed units are skipped. */
    @PostMapping("/cycles/{id}/generate")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> generate(@PathVariable long id, @RequestBody(required = false) GenerateRequest r) {
        List<Long> only = r == null ? null : r.propertyIds();
        int n = only == null ? jdbc.sql("select generate_cycle_bills(:sid, :c, :u)")
                .param("sid", TenantContext.require()).param("c", id).param("u", CurrentUser.id())
                .query(Integer.class).single()
            : jdbc.sql("select generate_cycle_bills_for(:sid, :c, :u, cast(:p as bigint[]))")
                .param("sid", TenantContext.require()).param("c", id).param("u", CurrentUser.id())
                .param("p", only.toArray(new Long[0])).query(Integer.class).single();
        audit.log("BILLS_GENERATED", "billing_cycle", id, Map.of("billsCreated", n));
        return Map.of("billsCreated", n);
    }

    // ------------------------------------------------------------------- bills
    @GetMapping("/bills")
    public List<Map<String, Object>> bills(@RequestParam(required = false) Long cycleId,
                                           @RequestParam(required = false) Long propertyId,
                                           @RequestParam(required = false) String status,
                                           @RequestParam(required = false) Long schemeId) {
        return jdbc.sql("""
                select b.id, b.bill_no, b.bill_type, b.bill_date, b.due_date, b.subtotal, b.cgst, b.sgst, b.total,
                       b.paid_amount, b.total - b.paid_amount as balance, b.status, b.billing_cycle_id, b.remarks,
                       b.emailed_at, b.cancelled_at, b.cancel_reason, c.name as cycle_name,
                       p.id as property_id, coalesce(p.wing || '-', '') || p.unit_no as unit, p.wing, p.property_type,
                       (select ut.name from unit_types ut where ut.society_id = p.society_id and ut.code = p.property_type) as unit_type_name,
                       coalesce(b.billed_to, p.bill_to_name, (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name)
                          from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = b.society_id and pm.property_id = b.property_id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null)) as owner_names,
                       (select string_agg(pa.receipt_no, ', ') from payment_allocations al join payments pa on pa.society_id = al.society_id and pa.id = al.payment_id
                         where al.society_id = b.society_id and al.bill_id = b.id) as receipts
                from bills b join properties p on p.society_id = b.society_id and p.id = b.property_id
                left join billing_cycles c on c.society_id = b.society_id and c.id = b.billing_cycle_id
                where b.society_id = :sid
                  and (cast(:cycle as bigint) is null or b.billing_cycle_id = :cycle)
                  and (cast(:prop as bigint) is null or b.property_id = :prop)
                  and (cast(:status as text) is null or b.status = :status or (:status = 'UNPAID' and b.status in ('OPEN','PARTIAL')))
                  and (cast(:scheme as bigint) is null or c.scheme_id = :scheme or scheme_for_property(b.society_id, b.property_id) = :scheme)
                order by b.bill_date desc, p.wing nulls first, p.unit_no, b.id desc limit 2000
                """)
            .param("sid", TenantContext.require()).param("cycle", cycleId).param("prop", propertyId).param("status", status)
            .param("scheme", schemeId).query().listOfRows();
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
                       p.property_type, ut.name as unit_type_name, ut.category as unit_category, p.wing, p.unit_no,
                       case when s.logo_data is not null then extract(epoch from s.logo_updated_at)::bigint end as logo_version,
                       s.name as society_name, s.registration_no, s.address, s.city, s.state, s.pincode, s.email as society_email,
                       s.phone as society_phone, ss.gstin, ss.pan, ss.sac_code, coalesce((select bs.notes from billing_schemes bs where bs.society_id = b.society_id and bs.id = coalesce(c.scheme_id, scheme_for_property(b.society_id, b.property_id))), ss.bill_notes) as bill_notes, s.brand_color, ss.upi_vpa,
                       ss.gst_monthly_threshold, ss.interest_rate_pct, ss.gst_registered,
                       c.period_start, c.period_end, c.name as cycle_name,
                       coalesce(b.billed_to, p.bill_to_name, (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name)
                          from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = b.society_id and pm.property_id = b.property_id
                           and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null)) as owner_names
                from bills b
                join properties p on p.society_id = b.society_id and p.id = b.property_id
                left join unit_types ut on ut.society_id = p.society_id and ut.code = p.property_type
                left join billing_cycles c on c.society_id = b.society_id and c.id = b.billing_cycle_id
                join societies s on s.id = b.society_id
                join society_settings ss on ss.society_id = b.society_id
                where b.society_id = :sid and b.id = :id
                """).param("sid", sid).param("id", id).query().listOfRows(), "Bill");
        long propertyId = ((Number) bill.get("property_id")).longValue();
        if (onlyPropertyIds != null && !onlyPropertyIds.contains(propertyId)) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN, "Not your bill");
        }
        bill = new LinkedHashMap<>(bill);
        bill.put("items", jdbc.sql("""
                select bi.description, bi.quantity, bi.rate, bi.amount, bi.gst_rate, bi.cgst, bi.sgst, bi.hsn_sac, bi.basis,
                       case when ch.id is null then (bi.cgst + bi.sgst) > 0
                            else ch.gst_applicable and (ss.gst_registered or (bi.cgst + bi.sgst) > 0) end as taxable,
                       case when ch.id is null then null when not ch.gst_applicable then 'NONE' when ch.gst_always then 'ALWAYS' else 'THRESHOLD' end as gst_treatment
                from bill_items bi
                left join charge_heads ch on ch.society_id = bi.society_id and ch.id = bi.charge_head_id
                join society_settings ss on ss.society_id = bi.society_id
                where bi.society_id = :sid and bi.bill_id = :id order by bi.id
                """).param("sid", sid).param("id", id).query().listOfRows());
        bill.put("bank", jdbc.sql("""
                select display_name, bank_name, account_number, ifsc, branch, upi_vpa from bank_accounts
                where society_id = :sid and is_active order by is_default desc, id limit 1
                """).param("sid", sid).query().listOfRows().stream().findFirst().orElse(null));
        // Balance brought forward: everything on the unit's ledger before this bill (positive = arrears, negative = advance).
        Object entry = bill.get("journal_entry_id");
        BigDecimal previous = jdbc.sql("""
                select coalesce(sum(l.debit - l.credit), 0) from journal_lines l
                join journal_entries e on e.society_id = l.society_id and e.id = l.entry_id
                where l.society_id = :sid and l.property_id = :p
                  and (e.entry_date < :d or (e.entry_date = :d and e.id < coalesce(cast(:e as bigint), 0)))
                """).param("sid", sid).param("p", propertyId).param("d", bill.get("bill_date"))
                .param("e", entry == null ? null : ((Number) entry).longValue()).query(BigDecimal.class).single();
        bill.put("previous_balance", previous);
        bill.put("total_payable", previous.add((BigDecimal) bill.get("total")));
        bill.put("last_receipt", jdbc.sql("""
                select receipt_no, payment_date, amount, mode, reference_no from payments
                where society_id = :sid and property_id = :p and status <> 'CANCELLED' and payment_date <= :d
                order by payment_date desc, id desc limit 1
                """).param("sid", sid).param("p", propertyId).param("d", bill.get("bill_date")).query().listOfRows()
                .stream().findFirst().orElse(null));
        return bill;
    }
}
