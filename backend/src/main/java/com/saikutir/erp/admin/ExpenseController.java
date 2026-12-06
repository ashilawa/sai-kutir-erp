package com.saikutir.erp.admin;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class ExpenseController {

    record VendorRequest(@NotBlank String name, String category, String phone, String email, String gstin, String pan, String address) {}
    record ExpenseRequest(Long vendorId, @NotNull Long expenseAccountId, @NotNull LocalDate expenseDate, String invoiceNo,
                          @NotBlank String description, @NotNull BigDecimal amount, BigDecimal cgst, BigDecimal sgst) {}
    record PayRequest(@NotNull LocalDate paidOn, @NotBlank String mode, String reference, Long bankAccountId) {}

    private final JdbcClient jdbc;
    private final AuditService audit;
    private final ApprovalPolicyService policies;

    public ExpenseController(JdbcClient jdbc, AuditService audit, ApprovalPolicyService policies) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.policies = policies;
    }

    @GetMapping("/vendors")
    public List<Map<String, Object>> vendors() {
        return jdbc.sql("select * from vendors where society_id = :sid order by name").param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/vendors")
    @Transactional
    public Map<String, Object> addVendor(@Valid @RequestBody VendorRequest r) {
        long id = jdbc.sql("""
                insert into vendors (society_id, name, category, phone, email, gstin, pan, address)
                values (:sid, :n, :c, :p, :e, :g, :pan, :a) returning id
                """)
            .param("sid", TenantContext.require()).param("n", r.name().trim()).param("c", r.category()).param("p", r.phone())
            .param("e", r.email()).param("g", r.gstin()).param("pan", r.pan()).param("a", r.address()).query(Long.class).single();
        audit.log("VENDOR_CREATED", "vendor", id, Map.of("name", r.name()));
        return Map.of("id", id);
    }

    @GetMapping("/expenses")
    public List<Map<String, Object>> expenses(@RequestParam(required = false) String status) {
        return jdbc.sql("""
                select e.id, e.expense_date, e.invoice_no, e.description, e.amount, e.cgst, e.sgst, e.total, e.status, e.paid_on,
                       e.payment_mode, v.name as vendor, a.name as category,
                       (select count(*) from approval_votes av where av.society_id = e.society_id and av.entity_type = 'expense' and av.entity_id = e.id) as approvals
                from expenses e
                join accounts a on a.society_id = e.society_id and a.id = e.expense_account_id
                left join vendors v on v.society_id = e.society_id and v.id = e.vendor_id
                where e.society_id = :sid and (cast(:st as text) is null or e.status = :st)
                order by e.expense_date desc, e.id desc limit 1000
                """).param("sid", TenantContext.require()).param("st", status).query().listOfRows();
    }

    @PostMapping("/expenses")
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody ExpenseRequest r) {
        BigDecimal cgst = r.cgst() == null ? BigDecimal.ZERO : r.cgst();
        BigDecimal sgst = r.sgst() == null ? BigDecimal.ZERO : r.sgst();
        if (r.amount().signum() <= 0) throw Rows.bad("Amount must be positive");
        long id = jdbc.sql("""
                insert into expenses (society_id, vendor_id, expense_account_id, expense_date, invoice_no, description, amount, cgst, sgst, total, created_by)
                select :sid, :v, a.id, :d, :inv, :desc, :amt, :cgst, :sgst, :total, :u
                from accounts a where a.society_id = :sid and a.id = :acc and a.account_type = 'EXPENSE'
                returning id
                """)
            .param("sid", TenantContext.require()).param("v", r.vendorId()).param("d", r.expenseDate())
            .param("inv", PropertyController.blankToNull(r.invoiceNo())).param("desc", r.description().trim())
            .param("amt", r.amount()).param("cgst", cgst).param("sgst", sgst).param("total", r.amount().add(cgst).add(sgst))
            .param("u", CurrentUser.id()).param("acc", r.expenseAccountId()).query(Long.class).optional()
            .orElseThrow(() -> Rows.bad("Choose an expense account"));
        audit.log("EXPENSE_CREATED", "expense", id, Map.of("amount", r.amount()));
        return Map.of("id", id);
    }

    /**
     * Approval follows the society's rules (default: Chairman / Treasurer / Admin, one approval). The journal is
     * posted only when the last required approver signs; posting happens inside the database transaction.
     */
    @PostMapping("/expenses/{id}/approve")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> approve(@PathVariable long id) {
        var e = Rows.one(jdbc.sql("select created_by, total, status from expenses where society_id = :sid and id = :id")
                .param("sid", TenantContext.require()).param("id", id).query().listOfRows(), "Expense");
        if (!"DRAFT".equals(e.get("status"))) throw Rows.bad("Only draft expenses can be approved");
        var outcome = policies.approve("EXPENSE", "expense", id,
                e.get("created_by") == null ? null : ((Number) e.get("created_by")).longValue(), (java.math.BigDecimal) e.get("total"));
        if (!outcome.finalised()) {
            audit.log("EXPENSE_APPROVAL_RECORDED", "expense", id, Map.of("approvals", outcome.approvals(), "required", outcome.required()));
            return ApprovalPolicyService.partial(outcome);
        }
        long entry = jdbc.sql("select approve_expense(:sid, :id, :u)")
                .param("sid", TenantContext.require()).param("id", id).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("EXPENSE_APPROVED", "expense", id, Map.of("journalEntry", entry));
        return Map.of("journalEntryId", entry);
    }

    @PostMapping("/expenses/{id}/pay")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','ADMIN','CHAIRMAN','TREASURER','ACCOUNTANT')")
    @Transactional
    public Map<String, Object> pay(@PathVariable long id, @Valid @RequestBody PayRequest r) {
        long entry = jdbc.sql("select pay_expense(:sid, :id, :d, :m, cast(:ref as text), cast(:bank as bigint), :u)")
                .param("sid", TenantContext.require()).param("id", id).param("d", r.paidOn()).param("m", r.mode())
                .param("ref", r.reference()).param("bank", r.bankAccountId()).param("u", CurrentUser.id()).query(Long.class).single();
        audit.log("EXPENSE_PAID", "expense", id, Map.of("journalEntry", entry));
        return Map.of("journalEntryId", entry);
    }
}
