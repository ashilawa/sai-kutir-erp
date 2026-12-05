package com.saikutir.erp.common;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.*;

/**
 * Society structure shared by the platform console and the society's own settings:
 * unit types, wings and ready-made charge-head templates.
 * Callers must already be inside a transaction whose tenant context is the given society.
 */
@Service
public class SocietyConfigService {

    public record UnitType(String code, String name, String category) {}

    private final JdbcClient jdbc;

    public SocietyConfigService(JdbcClient jdbc) { this.jdbc = jdbc; }

    /** Platform admins have no society session; switch the tenant for the current transaction only. */
    public void useSociety(long sid) {
        jdbc.sql("select set_config('app.current_society_id', :s, true)").param("s", String.valueOf(sid)).query().singleRow();
    }

    // ---------------------------------------------------------------- logo
    private static final java.util.Set<String> LOGO_TYPES = java.util.Set.of("image/png", "image/jpeg", "image/webp", "image/svg+xml");

    /** Stores (or with null removes) the society logo from a data URL such as "data:image/png;base64,...". */
    public void setLogo(long sid, String dataUrl) {
        if (dataUrl == null || dataUrl.isBlank()) {
            jdbc.sql("update societies set logo_data = null, logo_type = null, logo_updated_at = now() where id = :id").param("id", sid).update();
            return;
        }
        var m = java.util.regex.Pattern.compile("^data:([a-z/+.-]+);base64,(.+)$", java.util.regex.Pattern.DOTALL).matcher(dataUrl.trim());
        if (!m.matches() || !LOGO_TYPES.contains(m.group(1))) throw Rows.bad("Logo must be a PNG, JPG, WEBP or SVG image");
        byte[] bytes;
        try { bytes = java.util.Base64.getMimeDecoder().decode(m.group(2)); } catch (IllegalArgumentException e) { throw Rows.bad("Logo file is damaged"); }
        if (bytes.length > 512 * 1024) throw Rows.bad("Logo must be smaller than 500 KB");
        jdbc.sql("update societies set logo_data = :d, logo_type = :t, logo_updated_at = now() where id = :id")
            .param("d", bytes).param("t", m.group(1)).param("id", sid).update();
    }

    // ---------------------------------------------------------------- unit types
    public List<Map<String, Object>> unitTypes(long sid) {
        return jdbc.sql("""
                select t.*, (select count(*) from properties p where p.society_id = t.society_id and p.property_type = t.code) as unit_count
                from unit_types t where t.society_id = :sid order by t.sort_order, t.name
                """).param("sid", sid).query().listOfRows();
    }

    public long upsertUnitType(long sid, Long id, String name, String category, Boolean active) {
        if (name == null || name.isBlank()) throw Rows.bad("Unit type name is required");
        String cat = category == null ? "RESIDENTIAL" : category;
        if (!List.of("RESIDENTIAL", "COMMERCIAL", "OTHER").contains(cat)) throw Rows.bad("Category must be RESIDENTIAL, COMMERCIAL or OTHER");
        if (id == null) {
            String code = codeFor(name);
            int order = jdbc.sql("select coalesce(max(sort_order), 0) + 1 from unit_types where society_id = :sid").param("sid", sid).query(Integer.class).single();
            return jdbc.sql("""
                    insert into unit_types (society_id, code, name, category, sort_order) values (:sid, :code, :name, :cat, :ord)
                    on conflict (society_id, code) do update set name = excluded.name, category = excluded.category, is_active = true
                    returning id
                    """).param("sid", sid).param("code", code).param("name", name.trim()).param("cat", cat).param("ord", order)
                .query(Long.class).single();
        }
        int n = jdbc.sql("update unit_types set name = :name, category = :cat, is_active = coalesce(:a, is_active) where society_id = :sid and id = :id")
                .param("sid", sid).param("id", id).param("name", name.trim()).param("cat", cat).param("a", active).update();
        if (n == 0) throw Rows.bad("Unit type not found");
        return id;
    }

    public void deleteUnitType(long sid, long id) {
        long used = jdbc.sql("""
                select count(*) from properties p join unit_types t on t.society_id = p.society_id and t.code = p.property_type
                where t.society_id = :sid and t.id = :id
                """).param("sid", sid).param("id", id).query(Long.class).single();
        if (used > 0) throw Rows.bad("This type is used by " + used + " unit(s). Deactivate it instead.");
        jdbc.sql("delete from charge_rates where society_id = :sid and property_type = (select code from unit_types where society_id = :sid and id = :id)")
            .param("sid", sid).param("id", id).update();
        jdbc.sql("delete from unit_types where society_id = :sid and id = :id").param("sid", sid).param("id", id).update();
    }

    public void replaceUnitTypes(long sid, List<UnitType> types) {
        if (types == null || types.isEmpty()) return;
        int order = 1;
        for (UnitType t : types) {
            String code = t.code() == null || t.code().isBlank() ? codeFor(t.name()) : codeFor(t.code());
            jdbc.sql("""
                    insert into unit_types (society_id, code, name, category, sort_order) values (:sid, :code, :name, :cat, :ord)
                    on conflict (society_id, code) do update set name = excluded.name, category = excluded.category,
                        sort_order = excluded.sort_order, is_active = true
                    """).param("sid", sid).param("code", code).param("name", t.name().trim())
                .param("cat", t.category() == null ? "RESIDENTIAL" : t.category()).param("ord", order++).update();
        }
        List<String> keep = types.stream().map(t -> t.code() == null || t.code().isBlank() ? codeFor(t.name()) : codeFor(t.code())).toList();
        jdbc.sql("""
                update unit_types set is_active = false where society_id = :sid and code not in (:keep)
                """).param("sid", sid).param("keep", keep).update();
    }

    // ---------------------------------------------------------------- wings
    public List<Map<String, Object>> wings(long sid) {
        return jdbc.sql("""
                select w.*, (select count(*) from properties p where p.society_id = w.society_id and p.wing = w.name) as unit_count
                from wings w where w.society_id = :sid order by w.sort_order, w.name
                """).param("sid", sid).query().listOfRows();
    }

    public long addWing(long sid, String name, String description) {
        if (name == null || name.isBlank()) throw Rows.bad("Wing name is required");
        int order = jdbc.sql("select coalesce(max(sort_order), 0) + 1 from wings where society_id = :sid").param("sid", sid).query(Integer.class).single();
        return jdbc.sql("""
                insert into wings (society_id, name, description, sort_order) values (:sid, :n, :d, :o)
                on conflict (society_id, name) do update set description = excluded.description returning id
                """).param("sid", sid).param("n", name.trim()).param("d", description).param("o", order).query(Long.class).single();
    }

    public void deleteWing(long sid, long id) {
        long used = jdbc.sql("""
                select count(*) from properties p join wings w on w.society_id = p.society_id and w.name = p.wing
                where w.society_id = :sid and w.id = :id
                """).param("sid", sid).param("id", id).query(Long.class).single();
        if (used > 0) throw Rows.bad("This wing has " + used + " unit(s). Move or remove them first.");
        jdbc.sql("delete from wings where society_id = :sid and id = :id").param("sid", sid).param("id", id).update();
    }

    // ---------------------------------------------------------------- charge templates
    public static final Map<String, String> TEMPLATES = new LinkedHashMap<>();
    static {
        TEMPLATES.put("BASIC", "Basic residential — maintenance, sinking & repair fund, parking, non-occupancy");
        TEMPLATES.put("MH_CHS", "Maharashtra CHS (quarterly) — funds per sq ft, insurance, electricity, water, property tax, "
                + "maintenance by type, non-occupancy 10%, per-vehicle parking, interest with GST");
        TEMPLATES.put("COMMERCIAL", "Commercial complex — maintenance per sq ft, common electricity, sinking fund, GST on all heads");
    }

    private record Head(String code, String name, String calc, String basis, String account, boolean gst, boolean always,
                        String baseCode, String occupancy, Map<String, BigDecimal> rates, String description) {}

    /** Adds the template's heads and rates. Existing heads with the same code are updated, never duplicated. */
    public int applyTemplate(long sid, String template) {
        List<Head> heads = switch (template) {
            case "BASIC" -> List.of(
                head("MAINT", "Maintenance Charges", "FIXED", "PER_MONTH", "4000", false, false, null, null, Map.of("FLAT", "2500", "SHOP", "1500"), null),
                head("SINKING", "Sinking Fund", "PER_SQFT", "PER_MONTH", "2300", false, false, null, null, Map.of("*", "0.25"), null),
                head("REPAIR", "Repair Fund", "PER_SQFT", "PER_MONTH", "2310", false, false, null, null, Map.of("*", "0.75"), null),
                head("NONOCC", "Non-Occupancy Charges", "PERCENT_OF_HEAD", "PER_MONTH", "4200", true, true, "MAINT", "TENANTED", Map.of("*", "10"), "Only for tenanted units"),
                head("PARKING", "Parking Charges", "PARKING", "PER_MONTH", "4100", true, true, null, null, Map.of(), null));
            case "MH_CHS" -> List.of(
                head("SINKING", "Sinking Fund", "PER_SQFT", "PER_BILL", "2300", false, false, null, null, Map.of("*", "1.5623"), "Per sq ft per bill"),
                head("REPAIR", "Building Repair Fund", "PER_SQFT", "PER_BILL", "2310", false, false, null, null, Map.of("*", "4.6869"), "3 × sinking fund"),
                head("EDU", "Co-operative Education & Training Fund", "FIXED", "PER_BILL", "2320", false, false, null, null, Map.of("*", "30"), null),
                head("INSURANCE", "Building Insurance", "PER_SQFT", "PER_BILL", "4600", false, false, null, null, Map.of("*", "0.2395"), null),
                head("ELEC", "Electricity Charges", "FIXED", "PER_BILL", "4610", false, false, null, null, Map.of("*", "5600"), "Common-area electricity contribution"),
                head("WATER", "Water Charges", "FIXED", "PER_BILL", "4620", false, false, null, null, Map.of("FLAT", "493", "*", "804"), null),
                head("PTAX", "Property Tax", "FIXED", "PER_BILL", "4630", false, false, null, null, Map.of("*", "240"), null),
                head("MAINT", "Maintenance Charges", "FIXED", "PER_BILL", "4000", false, false, null, null, Map.of("FLAT", "12500", "*", "8000"), null),
                head("PARKING", "Car Parking Charges", "PARKING", "PER_BILL", "4100", true, true, null, null, Map.of(), "Per vehicle; set 1st / 2nd / 3rd vehicle rates"),
                head("NONOCC", "Non-Occupancy Charges", "PERCENT_OF_HEAD", "PER_BILL", "4200", true, true, "MAINT", "TENANTED", Map.of("*", "10"), "10% of maintenance, tenanted units only"),
                head("LEGAL", "Legal Charges", "MANUAL", "PER_BILL", "4640", false, false, null, null, Map.of(), "Raised through ad hoc bills when needed"));
            case "COMMERCIAL" -> List.of(
                head("MAINT", "Maintenance Charges", "PER_SQFT", "PER_MONTH", "4000", true, false, null, null, Map.of("*", "4"), null),
                head("ELEC", "Common Electricity", "PER_SQFT", "PER_MONTH", "4610", true, false, null, null, Map.of("*", "1"), null),
                head("SINKING", "Sinking Fund", "PER_SQFT", "PER_MONTH", "2300", false, false, null, null, Map.of("*", "0.25"), null),
                head("PARKING", "Parking Charges", "PARKING", "PER_MONTH", "4100", true, true, null, null, Map.of(), null));
            default -> throw Rows.bad("Unknown template " + template);
        };

        ensureAccount(sid, "2320", "Education & Training Fund", "LIABILITY", "Reserves & Surplus");
        ensureAccount(sid, "4600", "Building Insurance Contribution", "INCOME", "Indirect Incomes");
        ensureAccount(sid, "4610", "Electricity Charges Contribution", "INCOME", "Indirect Incomes");
        ensureAccount(sid, "4620", "Water Charges Contribution", "INCOME", "Indirect Incomes");
        ensureAccount(sid, "4630", "Property Tax Contribution", "INCOME", "Indirect Incomes");
        ensureAccount(sid, "4640", "Legal Charges Recovered", "INCOME", "Indirect Incomes");

        Set<String> types = new HashSet<>(jdbc.sql("select code from unit_types where society_id = :sid").param("sid", sid).query(String.class).list());
        int order = 1;
        for (Head h : heads) {
            Long base = h.baseCode() == null ? null : jdbc.sql("select id from charge_heads where society_id = :sid and code = :c")
                    .param("sid", sid).param("c", h.baseCode()).query(Long.class).optional().orElse(null);
            long headId = jdbc.sql("""
                    insert into charge_heads (society_id, code, name, calc_type, rate_basis, income_account_id, gst_applicable, gst_rate,
                                              gst_always, hsn_sac, base_head_id, occupancy, sort_order, description, is_recurring)
                    values (:sid, :code, :name, :calc, :basis, (select id from accounts where society_id = :sid and code = :acc),
                            :gst, :rate, :always, :hsn, :base, :occ, :ord, :descr, :rec)
                    on conflict (society_id, code) do update set name = excluded.name, calc_type = excluded.calc_type,
                        rate_basis = excluded.rate_basis, income_account_id = excluded.income_account_id,
                        gst_applicable = excluded.gst_applicable, gst_rate = excluded.gst_rate, gst_always = excluded.gst_always,
                        hsn_sac = excluded.hsn_sac, base_head_id = excluded.base_head_id, occupancy = excluded.occupancy,
                        sort_order = excluded.sort_order, description = excluded.description, is_recurring = excluded.is_recurring,
                        is_active = true
                    returning id
                    """)
                .param("sid", sid).param("code", h.code()).param("name", h.name()).param("calc", h.calc()).param("basis", h.basis())
                .param("acc", h.account()).param("gst", h.gst()).param("rate", h.gst() ? new BigDecimal("18") : BigDecimal.ZERO)
                .param("always", h.always()).param("hsn", h.gst() ? "999599" : null).param("base", base).param("occ", h.occupancy())
                .param("ord", order++).param("descr", h.description()).param("rec", !"MANUAL".equals(h.calc()))
                .query(Long.class).single();

            if (!h.rates().isEmpty()) {
                jdbc.sql("delete from charge_rates where society_id = :sid and charge_head_id = :h and property_id is null")
                    .param("sid", sid).param("h", headId).update();
                for (var e : h.rates().entrySet()) {
                    String type = "*".equals(e.getKey()) ? null : e.getKey();
                    if (type != null && !types.contains(type)) continue;
                    jdbc.sql("insert into charge_rates (society_id, charge_head_id, property_type, rate) values (:sid, :h, :t, :r)")
                        .param("sid", sid).param("h", headId).param("t", type).param("r", e.getValue()).update();
                }
            }
            if ("PARKING".equals(h.calc())) {
                boolean hasSlabs = jdbc.sql("select exists(select 1 from parking_slabs where society_id = :sid and charge_head_id = :h)")
                        .param("sid", sid).param("h", headId).query(Boolean.class).single();
                if (!hasSlabs) {
                    boolean quarterly = "PER_BILL".equals(h.basis());
                    Object[][] slabs = quarterly
                            ? new Object[][]{{"CAR", 1, "600"}, {"CAR", 2, "1200"}, {"CAR", 3, "1800"}, {"TWO_WHEELER", 1, "150"}, {"TWO_WHEELER", 2, "300"}, {"TWO_WHEELER", 3, "450"}}
                            : new Object[][]{{"CAR", 1, "200"}, {"CAR", 2, "400"}, {"CAR", 3, "600"}, {"TWO_WHEELER", 1, "50"}, {"TWO_WHEELER", 2, "100"}, {"TWO_WHEELER", 3, "150"}};
                    for (Object[] s : slabs) {
                        jdbc.sql("insert into parking_slabs (society_id, charge_head_id, vehicle_type, slot_no, rate) values (:sid, :h, :t, :n, :r)")
                            .param("sid", sid).param("h", headId).param("t", s[0]).param("n", s[1]).param("r", new BigDecimal((String) s[2])).update();
                    }
                }
            }
        }
        // The old generic "Parking Charges" head from the default seed is superseded by the per-vehicle one.
        return heads.size();
    }

    private void ensureAccount(long sid, String code, String name, String type, String group) {
        jdbc.sql("""
                insert into accounts (society_id, code, name, account_type, tally_group, is_system)
                values (:sid, :code, :name, :type, :grp, true) on conflict (society_id, code) do nothing
                """).param("sid", sid).param("code", code).param("name", name).param("type", type).param("grp", group).update();
    }

    private static Head head(String code, String name, String calc, String basis, String account, boolean gst, boolean always,
                             String baseCode, String occupancy, Map<String, String> rates, String description) {
        Map<String, BigDecimal> r = new LinkedHashMap<>();
        rates.forEach((k, v) -> r.put(k, new BigDecimal(v)));
        return new Head(code, name, calc, basis, account, gst, always, baseCode, occupancy, r, description);
    }

    public static String codeFor(String s) {
        String c = s.trim().toUpperCase().replaceAll("[^A-Z0-9]+", "_").replaceAll("^_+|_+$", "");
        if (c.isEmpty()) throw Rows.bad("Invalid name");
        return c.length() > 30 ? c.substring(0, 30) : c;
    }
}
