package com.saikutir.erp.admin;

import com.saikutir.erp.common.Accounts;
import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Resident onboarding from the standard upload sheet (Resident_Data_Upload.csv):
 * BLOCK, Flat, BHK, Sq Feet Area, Owner Name, PARKING, Owner Phone, Owner Secondary Phone, Owner Email,
 * Accommodation Type (SELF / LETOUT / VACANT), Tenant Name, Tenant Phone, Tenant Secondary Phone, Tenant Email,
 * Resident Type, Primary Owner Phone, Primary Tenant Phone.
 * Run with commit=false first to preview; commit=true imports everything in one transaction.
 */
@RestController
@RequestMapping("/api/admin/onboarding")
public class OnboardingController {

    public static final String TEMPLATE = "BLOCK,Flat,BHK,Sq Feet Area,Owner Name,PARKING,Owner Phone,Owner Secondary Phone,Owner Email,"
            + "Accommodation Type,Tenant Name,Tenant Phone,Tenant Secondary Phone,Tenant Email,Resident Type,Primary Owner Phone,Primary Tenant Phone";
    private static final Pattern REG = Pattern.compile("[A-Z]{2}\\s?\\d{1,2}\\s?[A-Z]{0,3}\\s?\\d{3,4}");

    record ImportRequest(@NotBlank String csv, Boolean commit) {}

    private final JdbcClient jdbc;
    private final Accounts accounts;
    private final AuditService audit;

    public OnboardingController(JdbcClient jdbc, Accounts accounts, AuditService audit) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.audit = audit;
    }

    @GetMapping("/residents/template")
    public Map<String, Object> template() {
        return Map.of("header", TEMPLATE,
                "sample", "Krishna,501,BHK2,843,Owner Name & Co-owner Name,MH43AB1234;2W:MH43CD5678,9876543210,,owner@example.com,SELF,,,,,,,");
    }

    @PostMapping("/residents")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> importResidents(@Valid @RequestBody ImportRequest r) {
        long sid = TenantContext.require();
        boolean commit = Boolean.TRUE.equals(r.commit());
        List<List<String>> table = parseCsv(r.csv());
        if (table.isEmpty()) throw Rows.bad("The file is empty");
        Map<String, Integer> col = new HashMap<>();
        List<String> header = table.get(0);
        for (int i = 0; i < header.size(); i++) col.put(header.get(i).trim().toLowerCase().replace("﻿", ""), i);
        for (String need : List.of("block", "flat")) if (!col.containsKey(need)) throw Rows.bad("Missing column \"" + need.toUpperCase() + "\". Use the resident upload template.");

        Map<String, String> typeCodes = new HashMap<>();
        jdbc.sql("select code, name from unit_types where society_id = :sid").param("sid", sid).query().listOfRows()
            .forEach(t -> { typeCodes.put(((String) t.get("code")).toLowerCase(), (String) t.get("code")); typeCodes.put(((String) t.get("name")).toLowerCase(), (String) t.get("code")); });
        String flatCode = typeCodes.getOrDefault("flat", typeCodes.values().stream().findFirst().orElse("FLAT"));

        List<Map<String, Object>> rows = new ArrayList<>();
        int units = 0, owners = 0, tenants = 0, vehicles = 0, errors = 0;
        for (int i = 1; i < table.size(); i++) {
            List<String> c = table.get(i);
            if (c.stream().allMatch(String::isBlank)) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            List<String> warn = new ArrayList<>();
            row.put("line", i + 1);
            String wing = get(c, col, "block"), flat = get(c, col, "flat");
            row.put("unit", (wing == null ? "" : wing + "-") + (flat == null ? "" : flat));
            if (flat == null) { row.put("status", "ERROR"); row.put("error", "Flat number is missing"); rows.add(row); errors++; continue; }

            String bhk = get(c, col, "bhk");
            String type = flatCode;
            if (bhk != null && typeCodes.containsKey(bhk.toLowerCase())) type = typeCodes.get(bhk.toLowerCase());
            String bhkLabel = bhk == null || bhk.equalsIgnoreCase("NA") || typeCodes.containsKey(bhk.toLowerCase()) ? null : bhk.replace('_', '.');
            BigDecimal area = num(get(c, col, "sq feet area"));
            String acc = Optional.ofNullable(get(c, col, "accommodation type")).orElse("").toUpperCase();
            String occ = switch (acc) { case "SELF" -> "OWNER_OCCUPIED"; case "LETOUT", "LET OUT", "RENTED" -> "TENANTED"; case "VACANT" -> "VACANT"; default -> null; };
            if (!acc.isEmpty() && occ == null) warn.add("Unknown accommodation type " + acc);
            if (area == null) warn.add("No area — add it before billing per sq ft");

            String ownerName = get(c, col, "owner name");
            String ownerPhone = phone(firstNonNull(get(c, col, "owner phone"), get(c, col, "primary owner phone")), warn, "owner");
            String ownerEmail = lowerEmail(get(c, col, "owner email"), warn, "owner");
            String tenantName = get(c, col, "tenant name");
            String tenantPhone = phone(firstNonNull(get(c, col, "tenant phone"), get(c, col, "primary tenant phone"), get(c, col, "tenant secondary phone")), warn, "tenant");
            String tenantEmail = lowerEmail(get(c, col, "tenant email"), warn, "tenant");
            if ("TENANTED".equals(occ) && tenantName == null) warn.add("Let out but no tenant name");
            if (ownerName == null) warn.add("No owner name");
            else if (ownerPhone == null || ownerEmail == null) warn.add("Owner needs mobile and email for a portal login");

            List<String[]> vehicleList = new ArrayList<>();
            String parking = get(c, col, "parking");
            if (parking != null) for (String tok : parking.split("[;,/|]")) {
                String t = tok.trim().toUpperCase();
                if (t.isEmpty()) continue;
                String vt = "CAR";
                if (t.startsWith("2W:") || t.startsWith("2W ")) { vt = "TWO_WHEELER"; t = t.substring(3).trim(); }
                else if (t.startsWith("4W:") || t.startsWith("4W ")) t = t.substring(3).trim();
                if (REG.matcher(t).matches()) vehicleList.add(new String[]{vt, t.replace(" ", "")});
                else warn.add("Parking value \"" + tok.trim() + "\" is not a vehicle number");
            }

            Long existing = jdbc.sql("select id from properties where society_id = :sid and coalesce(wing, '') = coalesce(:w, '') and unit_no = :u")
                    .param("sid", sid).param("w", wing).param("u", flat).query(Long.class).optional().orElse(null);
            boolean hasOwner = existing != null && jdbc.sql("select count(*) from property_members where society_id = :sid and property_id = :p and relation = 'OWNER' and to_date is null")
                    .param("sid", sid).param("p", existing).query(Long.class).single() > 0;
            row.put("action", existing == null ? "New unit" : "Update unit");
            row.put("type", type); row.put("bhk", bhkLabel); row.put("area", area); row.put("occupancy", occ);
            row.put("owner", ownerName); row.put("ownerPhone", ownerPhone); row.put("ownerEmail", ownerEmail);
            row.put("tenant", tenantName); row.put("vehicles", vehicleList.stream().map(v -> v[1]).toList());
            if (hasOwner && ownerName != null) warn.add("Unit already has an owner — use Change ownership to replace; owner not added");

            if (commit) {
                if (wing != null) jdbc.sql("insert into wings (society_id, name) values (:sid, :w) on conflict (society_id, name) do nothing").param("sid", sid).param("w", wing).update();
                long pid;
                if (existing == null) {
                    pid = jdbc.sql("insert into properties (society_id, unit_no, wing, property_type, area_sqft, occupancy, bhk) values (:sid, :u, :w, :t, :a, :o, :b) returning id")
                            .param("sid", sid).param("u", flat).param("w", wing).param("t", type).param("a", area == null ? BigDecimal.ZERO : area)
                            .param("o", occ).param("b", bhkLabel).query(Long.class).single();
                } else {
                    pid = existing;
                    jdbc.sql("update properties set area_sqft = coalesce(:a, area_sqft), occupancy = coalesce(:o, occupancy), bhk = coalesce(:b, bhk) where society_id = :sid and id = :id")
                        .param("a", area).param("o", occ).param("b", bhkLabel).param("sid", sid).param("id", pid).update();
                }
                units++;
                if (ownerName != null && !hasOwner) {
                    String[] names = ownerName.split("&");
                    for (int k = 0; k < names.length; k++) {
                        String nm = names[k].trim().replaceAll("\\s+", " ");
                        if (nm.isEmpty()) continue;
                        long mid = k == 0 ? accounts.ensureMember(sid, nm, ownerEmail, ownerPhone, null) : newMember(sid, nm);
                        accounts.link(sid, pid, mid, k == 0 ? "OWNER" : "CO_OWNER", k == 0, null);
                        owners++;
                    }
                }
                if (tenantName != null) {
                    boolean already = jdbc.sql("""
                            select count(*) from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                            where pm.society_id = :sid and pm.property_id = :p and pm.relation = 'TENANT' and pm.to_date is null and lower(m.full_name) = lower(:n)""")
                            .param("sid", sid).param("p", pid).param("n", tenantName).query(Long.class).single() > 0;
                    if (!already) {
                        long tid = jdbc.sql("insert into members (society_id, full_name, phone, email) values (:sid, :n, :p, :e) returning id")
                                .param("sid", sid).param("n", tenantName).param("p", tenantPhone).param("e", tenantEmail).query(Long.class).single();
                        accounts.link(sid, pid, tid, "TENANT", false, null);
                        tenants++;
                    }
                }
                for (String[] v : vehicleList) {
                    int n = jdbc.sql("""
                            insert into vehicles (society_id, property_id, vehicle_type, reg_no)
                            select :sid, :p, :t, :r where not exists (select 1 from vehicles where society_id = :sid and upper(reg_no) = :r and is_active)""")
                            .param("sid", sid).param("p", pid).param("t", v[0]).param("r", v[1]).update();
                    vehicles += n;
                }
            }
            row.put("warnings", warn);
            row.put("status", warn.isEmpty() ? "OK" : "WARN");
            rows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("rows", rows);
        out.put("committed", commit);
        out.put("errors", errors);
        out.put("units", commit ? units : rows.stream().filter(x -> !"ERROR".equals(x.get("status"))).count());
        out.put("owners", owners);
        out.put("tenants", tenants);
        out.put("vehicles", vehicles);
        if (commit) {
            if (errors > 0) throw Rows.bad("Fix the " + errors + " row(s) with errors before importing");
            audit.log("RESIDENTS_IMPORTED", "property", null, Map.of("units", units, "owners", owners, "tenants", tenants));
        }
        return out;
    }

    private long newMember(long sid, String name) {
        return jdbc.sql("insert into members (society_id, full_name) values (:sid, :n) returning id").param("sid", sid).param("n", name).query(Long.class).single();
    }

    private static String get(List<String> c, Map<String, Integer> col, String key) {
        Integer i = col.get(key);
        if (i == null || i >= c.size()) return null;
        String v = c.get(i).trim();
        return v.isEmpty() || v.equalsIgnoreCase("null") ? null : v;
    }

    private static String firstNonNull(String... v) { for (String s : v) if (s != null) return s; return null; }

    private static BigDecimal num(String s) {
        if (s == null) return null;
        try { return new BigDecimal(s.replace(",", "")); } catch (NumberFormatException e) { return null; }
    }

    /** Keeps a valid 10-digit Indian mobile; otherwise keeps the digits and warns (no login possible). */
    private static String phone(String raw, List<String> warn, String who) {
        if (raw == null) return null;
        String d = raw.replaceAll("\\D", "");
        if (d.length() > 10) d = d.substring(d.length() - 10);
        if (!d.matches("[6-9]\\d{9}")) { warn.add("The " + who + " mobile " + raw + " is not a valid Indian mobile"); return null; }
        return d;
    }

    private static String lowerEmail(String raw, List<String> warn, String who) {
        if (raw == null) return null;
        String e = raw.trim().toLowerCase();
        if (!e.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) { warn.add("The " + who + " email " + raw + " looks invalid"); return null; }
        return e;
    }

    /** Minimal CSV parser with quoted fields. */
    static List<List<String>> parseCsv(String text) {
        List<List<String>> out = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean q = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (q) {
                if (ch == '"' && i + 1 < text.length() && text.charAt(i + 1) == '"') { cur.append('"'); i++; }
                else if (ch == '"') q = false;
                else cur.append(ch);
            } else if (ch == '"') q = true;
            else if (ch == ',') { row.add(cur.toString()); cur.setLength(0); }
            else if (ch == '\n' || ch == '\r') {
                if (ch == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(cur.toString()); cur.setLength(0); out.add(row); row = new ArrayList<>();
            } else cur.append(ch);
        }
        if (cur.length() > 0 || !row.isEmpty()) { row.add(cur.toString()); out.add(row); }
        return out;
    }
}
