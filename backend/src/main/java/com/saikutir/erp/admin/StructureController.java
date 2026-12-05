package com.saikutir.erp.admin;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.common.SocietyConfigService;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** Society structure managed by the committee: unit types, wings and the vehicles registered to each unit. */
@RestController
@RequestMapping("/api/admin")
public class StructureController {

    record UnitTypeRequest(String name, String category, Boolean active) {}
    record WingRequest(@NotBlank String name, String description) {}
    record VehicleRequest(@NotBlank String vehicleType, @NotBlank String regNo, String makeModel, String parkingSlot,
                          Boolean billable, Boolean active) {}

    private final JdbcClient jdbc;
    private final SocietyConfigService config;
    private final AuditService audit;

    public StructureController(JdbcClient jdbc, SocietyConfigService config, AuditService audit) {
        this.jdbc = jdbc;
        this.config = config;
        this.audit = audit;
    }

    // ---------------------------------------------------------------- unit types
    @GetMapping("/unit-types")
    public List<Map<String, Object>> unitTypes() { return config.unitTypes(TenantContext.require()); }

    @PostMapping("/unit-types")
    @Transactional
    public Map<String, Object> addUnitType(@RequestBody UnitTypeRequest r) {
        long id = config.upsertUnitType(TenantContext.require(), null, r.name(), r.category(), true);
        audit.log("UNIT_TYPE_SAVED", "unit_type", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @PutMapping("/unit-types/{id}")
    @Transactional
    public Map<String, Object> updateUnitType(@PathVariable long id, @RequestBody UnitTypeRequest r) {
        config.upsertUnitType(TenantContext.require(), id, r.name(), r.category(), r.active());
        audit.log("UNIT_TYPE_SAVED", "unit_type", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @DeleteMapping("/unit-types/{id}")
    @Transactional
    public Map<String, Object> deleteUnitType(@PathVariable long id) {
        config.deleteUnitType(TenantContext.require(), id);
        audit.log("UNIT_TYPE_DELETED", "unit_type", id, Map.of());
        return Map.of("status", "deleted");
    }

    // ---------------------------------------------------------------- wings
    @GetMapping("/wings")
    public List<Map<String, Object>> wings() { return config.wings(TenantContext.require()); }

    @PostMapping("/wings")
    @Transactional
    public Map<String, Object> addWing(@Valid @RequestBody WingRequest r) {
        long id = config.addWing(TenantContext.require(), r.name(), r.description());
        audit.log("WING_SAVED", "wing", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @DeleteMapping("/wings/{id}")
    @Transactional
    public Map<String, Object> deleteWing(@PathVariable long id) {
        config.deleteWing(TenantContext.require(), id);
        audit.log("WING_DELETED", "wing", id, Map.of());
        return Map.of("status", "deleted");
    }

    // ---------------------------------------------------------------- vehicles
    @GetMapping("/vehicles")
    public List<Map<String, Object>> allVehicles() {
        return jdbc.sql("""
                select v.*, coalesce(p.wing || '-', '') || p.unit_no as unit from vehicles v
                join properties p on p.society_id = v.society_id and p.id = v.property_id
                where v.society_id = :sid order by p.wing nulls first, p.unit_no, v.vehicle_type, v.created_at
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @GetMapping("/properties/{pid}/vehicles")
    public List<Map<String, Object>> vehicles(@PathVariable long pid) {
        return vehiclesOf(jdbc, TenantContext.require(), pid);
    }

    /** Vehicles of one unit with their billing order (1st, 2nd, 3rd car ...). Shared with the member portal. */
    public static List<Map<String, Object>> vehiclesOf(JdbcClient jdbc, long sid, long pid) {
        return jdbc.sql("""
                select v.*, case when v.is_active and v.is_billable then
                         row_number() over (partition by v.vehicle_type, (v.is_active and v.is_billable) order by v.created_at, v.id) end as billing_seq
                from vehicles v where v.society_id = :sid and v.property_id = :p
                order by v.is_active desc, v.vehicle_type, v.created_at, v.id
                """).param("sid", sid).param("p", pid).query().listOfRows();
    }

    @PostMapping("/properties/{pid}/vehicles")
    @Transactional
    public Map<String, Object> addVehicle(@PathVariable long pid, @Valid @RequestBody VehicleRequest r) {
        validate(r);
        long id = jdbc.sql("""
                insert into vehicles (society_id, property_id, vehicle_type, reg_no, make_model, parking_slot, is_billable)
                values (:sid, :p, :t, :reg, :mm, :slot, :bill) returning id
                """).param("sid", TenantContext.require()).param("p", pid).param("t", r.vehicleType())
            .param("reg", r.regNo().trim().toUpperCase()).param("mm", PropertyController.blankToNull(r.makeModel()))
            .param("slot", PropertyController.blankToNull(r.parkingSlot())).param("bill", r.billable() == null || r.billable())
            .query(Long.class).single();
        audit.log("VEHICLE_ADDED", "vehicle", id, Map.of("propertyId", pid, "regNo", r.regNo()));
        return Map.of("id", id);
    }

    @PutMapping("/properties/{pid}/vehicles/{id}")
    @Transactional
    public Map<String, Object> updateVehicle(@PathVariable long pid, @PathVariable long id, @Valid @RequestBody VehicleRequest r) {
        validate(r);
        int n = jdbc.sql("""
                update vehicles set vehicle_type = :t, reg_no = :reg, make_model = :mm, parking_slot = :slot,
                       is_billable = coalesce(:bill, is_billable), is_active = coalesce(:active, is_active)
                where society_id = :sid and property_id = :p and id = :id
                """).param("sid", TenantContext.require()).param("p", pid).param("id", id).param("t", r.vehicleType())
            .param("reg", r.regNo().trim().toUpperCase()).param("mm", PropertyController.blankToNull(r.makeModel()))
            .param("slot", PropertyController.blankToNull(r.parkingSlot())).param("bill", r.billable()).param("active", r.active())
            .update();
        if (n == 0) throw Rows.bad("Vehicle not found");
        audit.log("VEHICLE_UPDATED", "vehicle", id, Map.of("propertyId", pid));
        return Map.of("id", id);
    }

    @DeleteMapping("/properties/{pid}/vehicles/{id}")
    @Transactional
    public Map<String, Object> removeVehicle(@PathVariable long pid, @PathVariable long id) {
        jdbc.sql("update vehicles set is_active = false where society_id = :sid and property_id = :p and id = :id")
            .param("sid", TenantContext.require()).param("p", pid).param("id", id).update();
        audit.log("VEHICLE_REMOVED", "vehicle", id, Map.of("propertyId", pid));
        return Map.of("status", "removed");
    }

    private static void validate(VehicleRequest r) {
        if (!List.of("CAR", "TWO_WHEELER", "OTHER").contains(r.vehicleType())) throw Rows.bad("Vehicle type must be CAR, TWO_WHEELER or OTHER");
    }
}
