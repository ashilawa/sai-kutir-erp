package com.saikutir.erp.admin;

import com.saikutir.erp.common.Accounts;
import org.springframework.security.access.prepost.PreAuthorize;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;

@RestController
@RequestMapping("/api/admin/properties")
public class PropertyController {

    record PropertyRequest(@NotBlank String unitNo, String wing, Integer floor, @NotBlank String propertyType,
                           @NotNull BigDecimal areaSqft, String occupancy, String status, String billToName,
                           java.time.LocalDate letOutFrom, java.time.LocalDate letOutUntil, String tenantName) {}
    record ChargesRequest(List<Long> excludedHeadIds) {}
    record NewOwner(@NotBlank String fullName, @NotBlank String phone, @NotBlank String email, String relation) {}
    record TransferRequest(@NotNull java.time.LocalDate effectiveDate, List<@Valid NewOwner> owners, String billToName, Boolean keepFamily) {}

    private final JdbcClient jdbc;
    @org.springframework.beans.factory.annotation.Autowired private Accounts accounts;
    private final AuditService audit;

    public PropertyController(JdbcClient jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @GetMapping
    public List<Map<String, Object>> list() {
        return jdbc.sql("""
                select p.id, p.unit_no, p.wing, p.floor, p.property_type, ut.name as unit_type_name, ut.category, p.bill_to_name, p.bhk,
                       p.area_sqft, p.occupancy, p.let_out_from, p.let_out_until, p.tenant_name, p.status, coalesce(b.balance, 0) as balance,
                       (select count(*) from vehicles v where v.society_id = p.society_id and v.property_id = p.id and v.is_active) as vehicles,
                       (select string_agg(m.full_name, ', ' order by m.full_name)
                          from property_members pm
                          join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = p.society_id and pm.property_id = p.id
                           and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null) as owners
                from properties p
                left join unit_types ut on ut.society_id = p.society_id and ut.code = p.property_type
                left join v_property_balance b on b.society_id = p.society_id and b.property_id = p.id
                where p.society_id = :sid
                order by p.wing nulls first, length(p.unit_no), p.unit_no
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable long id) {
        return Rows.one(jdbc.sql("""
                select p.*, ut.name as unit_type_name, ut.category from properties p
                left join unit_types ut on ut.society_id = p.society_id and ut.code = p.property_type
                where p.society_id = :sid and p.id = :id""")
                .param("sid", TenantContext.require()).param("id", id).query().listOfRows(), "Property");
    }

    @PostMapping
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody PropertyRequest r) {
        validate(r);
        ensureWing(r.wing());
        long id = jdbc.sql("""
                insert into properties (society_id, unit_no, wing, floor, property_type, area_sqft, occupancy, bill_to_name, let_out_from, let_out_until, tenant_name)
                values (:sid, :unit, :wing, :floor, :type, :area, :occ, :bt, :lf, :lu, :tn) returning id
                """).param("bt", blankToNull(r.billToName())).param("lf", r.letOutFrom()).param("lu", r.letOutUntil()).param("tn", blankToNull(r.tenantName()))
            .param("sid", TenantContext.require()).param("unit", r.unitNo().trim()).param("wing", blankToNull(r.wing()))
            .param("floor", r.floor()).param("type", r.propertyType()).param("area", r.areaSqft())
            .param("occ", blankToNull(r.occupancy())).query(Long.class).single();
        audit.log("PROPERTY_CREATED", "property", id, Map.of("unit", r.unitNo()));
        return Map.of("id", id);
    }

    @PutMapping("/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @Valid @RequestBody PropertyRequest r) {
        validate(r);
        ensureWing(r.wing());
        int n = jdbc.sql("""
                update properties set unit_no = :unit, wing = :wing, floor = :floor, property_type = :type,
                       area_sqft = :area, occupancy = :occ, status = coalesce(:status, status), bill_to_name = :bt,
                       let_out_from = :lf, let_out_until = :lu, tenant_name = :tn
                where society_id = :sid and id = :id
                """).param("bt", blankToNull(r.billToName())).param("lf", r.letOutFrom()).param("lu", r.letOutUntil()).param("tn", blankToNull(r.tenantName()))
            .param("sid", TenantContext.require()).param("id", id).param("unit", r.unitNo().trim())
            .param("wing", blankToNull(r.wing())).param("floor", r.floor()).param("type", r.propertyType())
            .param("area", r.areaSqft()).param("occ", blankToNull(r.occupancy())).param("status", blankToNull(r.status()))
            .update();
        if (n == 0) throw Rows.bad("Property not found");
        audit.log("PROPERTY_UPDATED", "property", id, Map.of("unit", r.unitNo()));
        return Map.of("id", id);
    }

    /** Charge heads billed to this unit; heads can be switched off for one unit (e.g. NOC waived, no parking). */
    @GetMapping("/{id}/charges")
    public List<Map<String, Object>> charges(@PathVariable long id) {
        return jdbc.sql("""
                select ch.id, ch.code, ch.name, ch.calc_type, ch.occupancy, bs.name as scheme_name,
                       (bs.id is null or p.property_type = any(bs.unit_types)) as in_scheme,
                       x.charge_head_id is not null as excluded
                from charge_heads ch
                join properties p on p.society_id = ch.society_id and p.id = :id
                left join billing_schemes bs on bs.society_id = ch.society_id and bs.id = ch.scheme_id
                left join property_charge_exclusions x on x.society_id = ch.society_id and x.property_id = p.id and x.charge_head_id = ch.id
                where ch.society_id = :sid and ch.is_active and ch.calc_type <> 'MANUAL'
                order by ch.sort_order, ch.id""").param("sid", TenantContext.require()).param("id", id).query().listOfRows();
    }

    @PutMapping("/{id}/charges")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> setCharges(@PathVariable long id, @RequestBody ChargesRequest r) {
        long sid = TenantContext.require();
        Rows.one(jdbc.sql("select id from properties where society_id = :sid and id = :id").param("sid", sid).param("id", id).query().listOfRows(), "Unit");
        List<Long> ids = r.excludedHeadIds() == null ? List.of() : r.excludedHeadIds();
        jdbc.sql("delete from property_charge_exclusions where society_id = :sid and property_id = :p").param("sid", sid).param("p", id).update();
        for (Long h : ids)
            jdbc.sql("""
                    insert into property_charge_exclusions (society_id, property_id, charge_head_id)
                    select :sid, :p, id from charge_heads where society_id = :sid and id = :h""")
                .param("sid", sid).param("p", id).param("h", h).update();
        audit.log("UNIT_CHARGES_UPDATED", "property", id, Map.of("excluded", ids.size()));
        return Map.of("excluded", ids.size());
    }

    /**
     * Change of ownership (flat sold / transferred). Ends every current owner, co-owner and family link on the
     * effective date, removes portal access of people who no longer have any unit, and links the new owners.
     * Bills and the unit's ledger stay with the unit, so arrears carry over to the new owner.
     */
    @PostMapping("/{id}/transfer")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER')")
    @Transactional
    public Map<String, Object> transfer(@PathVariable long id, @Valid @RequestBody TransferRequest r) {
        long sid = TenantContext.require();
        Rows.one(jdbc.sql("select id from properties where society_id = :sid and id = :id").param("sid", sid).param("id", id).query().listOfRows(), "Unit");
        List<NewOwner> owners = r.owners() == null ? List.of() : r.owners();
        if (owners.isEmpty() && (r.billToName() == null || r.billToName().isBlank())) {
            throw Rows.bad("Add the new owner, or a name to bill (e.g. the builder) until the new owner registers");
        }
        // Freeze the current billing name on this unit's existing bills before the owners change.
        jdbc.sql("""
                update bills b set billed_to = coalesce(p.bill_to_name, (select string_agg(m.full_name, ' & ' order by pm.is_primary desc, m.full_name)
                          from property_members pm join members m on m.society_id = pm.society_id and m.id = pm.member_id
                         where pm.society_id = b.society_id and pm.property_id = b.property_id and pm.relation in ('OWNER','CO_OWNER') and pm.to_date is null))
                from properties p where p.society_id = b.society_id and p.id = b.property_id
                  and b.society_id = :sid and b.property_id = :p and b.billed_to is null
                """).param("sid", sid).param("p", id).update();
        int ended = jdbc.sql("""
                update property_members set to_date = :d
                where society_id = :sid and property_id = :p and to_date is null
                  and (relation in ('OWNER','CO_OWNER','TENANT') or (relation = 'FAMILY' and not :keep))
                """).param("d", r.effectiveDate()).param("sid", sid).param("p", id).param("keep", Boolean.TRUE.equals(r.keepFamily())).update();
        boolean first = true;
        for (NewOwner o : owners) {
            String phone = Accounts.mobile(o.phone()), email = Accounts.email(o.email());
            long memberId = accounts.ensureMember(sid, o.fullName(), email, phone, null);
            accounts.link(sid, id, memberId, "CO_OWNER".equals(o.relation()) ? "CO_OWNER" : "OWNER", first, r.effectiveDate());
            first = false;
        }
        jdbc.sql("update properties set bill_to_name = :b where society_id = :sid and id = :id")
            .param("b", blankToNull(r.billToName())).param("sid", sid).param("id", id).update();
        int revoked = accounts.revokeOrphanMembers(sid);
        audit.log("OWNERSHIP_TRANSFERRED", "property", id, Map.of("ended", ended, "newOwners", owners.size(), "loginsRevoked", revoked));
        return Map.of("ended", ended, "newOwners", owners.size(), "loginsRevoked", revoked);
    }

    /**
     * Bulk import. CSV header: unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email
     * All-or-nothing: any bad row rolls back the whole file and the error names the row.
     */
    @PostMapping("/import")
    @Transactional
    public Map<String, Object> importCsv(@RequestParam("file") MultipartFile file) throws IOException {
        String text = new String(file.getBytes(), StandardCharsets.UTF_8).replace("﻿", "");
        String[] lines = text.split("\\r?\\n");
        if (lines.length < 2) throw Rows.bad("File has no data rows");
        List<String> header = Arrays.stream(splitCsv(lines[0])).map(h -> h.trim().toLowerCase()).toList();
        for (String required : List.of("unit_no", "type", "area_sqft")) {
            if (!header.contains(required)) throw Rows.bad("Missing column: " + required);
        }
        long sid = TenantContext.require();
        Map<String, String> types = new HashMap<>();
        for (var t : jdbc.sql("select code, name from unit_types where society_id = :sid and is_active").param("sid", sid).query().listOfRows()) {
            types.put(((String) t.get("code")).toUpperCase(), (String) t.get("code"));
            types.put(((String) t.get("name")).toUpperCase(), (String) t.get("code"));
        }
        int properties = 0, members = 0;
        for (int i = 1; i < lines.length; i++) {
            if (lines[i].isBlank()) continue;
            String[] cells = splitCsv(lines[i]);
            Map<String, String> row = new HashMap<>();
            for (int c = 0; c < header.size(); c++) row.put(header.get(c), c < cells.length ? cells[c].trim() : "");
            try {
                String type = types.get(row.getOrDefault("type", "").trim().toUpperCase());
                if (row.getOrDefault("unit_no", "").isEmpty()) throw new IllegalArgumentException("unit_no is empty");
                if (type == null) throw new IllegalArgumentException("type must be one of the society's unit types: " + String.join(", ", new TreeSet<>(types.values())));
                ensureWing(row.get("wing"));
                BigDecimal area = new BigDecimal(row.getOrDefault("area_sqft", "0").isEmpty() ? "0" : row.get("area_sqft"));
                String floor = row.getOrDefault("floor", "");
                long pid = jdbc.sql("""
                        insert into properties (society_id, unit_no, wing, floor, property_type, area_sqft)
                        values (:sid, :unit, :wing, :floor, :type, :area) returning id
                        """)
                    .param("sid", sid).param("unit", row.get("unit_no")).param("wing", blankToNull(row.get("wing")))
                    .param("floor", floor.isEmpty() ? null : Integer.valueOf(floor)).param("type", type).param("area", area)
                    .query(Long.class).single();
                properties++;
                String owner = row.getOrDefault("owner_name", "");
                if (!owner.isEmpty()) {
                    long mid = jdbc.sql("insert into members (society_id, full_name, phone, email) values (:sid, :n, :p, :e) returning id")
                        .param("sid", sid).param("n", owner).param("p", blankToNull(row.get("owner_phone")))
                        .param("e", blankToNull(row.get("owner_email"))).query(Long.class).single();
                    jdbc.sql("insert into property_members (society_id, property_id, member_id, relation, is_primary) values (:sid, :p, :m, 'OWNER', true)")
                        .param("sid", sid).param("p", pid).param("m", mid).update();
                    members++;
                }
            } catch (IllegalArgumentException | DataAccessException e) {
                String why = e instanceof DataAccessException ? "duplicate or invalid data" : e.getMessage();
                throw Rows.bad("Row " + (i + 1) + ": " + why);
            }
        }
        audit.log("PROPERTIES_IMPORTED", "property", null, Map.of("properties", properties, "members", members));
        return Map.of("properties", properties, "members", members);
    }

    private void validate(PropertyRequest r) {
        if (r.letOutFrom() != null && r.letOutUntil() != null && r.letOutUntil().isBefore(r.letOutFrom())) throw Rows.bad("'Let out until' must be after 'Let out from'");
        boolean known = jdbc.sql("select exists(select 1 from unit_types where society_id = :sid and code = :c)")
                .param("sid", TenantContext.require()).param("c", r.propertyType()).query(Boolean.class).single();
        if (!known) throw Rows.bad("Unknown unit type " + r.propertyType());
        if (r.areaSqft().signum() < 0) throw Rows.bad("Area cannot be negative");
    }

    /** Wings typed on a unit are added to the society's wing list automatically. */
    private void ensureWing(String wing) {
        if (wing == null || wing.isBlank()) return;
        jdbc.sql("insert into wings (society_id, name) values (:sid, :n) on conflict (society_id, name) do nothing")
            .param("sid", TenantContext.require()).param("n", wing.trim()).update();
    }

    static String blankToNull(String s) { return s == null || s.isBlank() ? null : s.trim(); }

    /** Minimal CSV splitter supporting double-quoted cells. */
    static String[] splitCsv(String line) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (ch == '"') {
                if (quoted && i + 1 < line.length() && line.charAt(i + 1) == '"') { cur.append('"'); i++; }
                else quoted = !quoted;
            } else if (ch == ',' && !quoted) { out.add(cur.toString()); cur.setLength(0); }
            else cur.append(ch);
        }
        out.add(cur.toString());
        return out.toArray(new String[0]);
    }
}
