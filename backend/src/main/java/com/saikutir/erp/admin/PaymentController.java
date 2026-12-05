package com.saikutir.erp.admin;

import com.saikutir.erp.common.AuditService;
import com.saikutir.erp.common.Rows;
import com.saikutir.erp.security.CurrentUser;
import com.saikutir.erp.security.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class PaymentController {

    record PaymentRequest(@NotNull Long propertyId, @NotNull LocalDate paymentDate, @NotNull BigDecimal amount,
                          @NotBlank String mode, String referenceNo, Long bankAccountId, String remarks) {}
    record BankAccountRequest(@NotBlank String displayName, String bankName, String accountNumber, String ifsc,
                              String upiVpa, Boolean isDefault, String branch) {}
    record ConfirmClaim(Long bankAccountId) {}
    record RejectClaim(String note) {}

    private final JdbcClient jdbc;
    private final AuditService audit;

    public PaymentController(JdbcClient jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    // ----------------------------------------------------------------- receipts
    @GetMapping("/payments")
    public List<Map<String, Object>> payments(@RequestParam(required = false) Long propertyId,
                                              @RequestParam(required = false) LocalDate from,
                                              @RequestParam(required = false) LocalDate to) {
        return jdbc.sql("""
                select pay.id, pay.receipt_no, pay.payment_date, pay.amount, pay.allocated_amount,
                       pay.amount - pay.allocated_amount as advance, pay.mode, pay.reference_no, pay.status, pay.remarks,
                       p.id as property_id, coalesce(p.wing || '-', '') || p.unit_no as unit, ba.display_name as bank
                from payments pay
                join properties p on p.society_id = pay.society_id and p.id = pay.property_id
                left join bank_accounts ba on ba.society_id = pay.society_id and ba.id = pay.bank_account_id
                where pay.society_id = :sid
                  and (cast(:prop as bigint) is null or pay.property_id = :prop)
                  and (cast(:from as date) is null or pay.payment_date >= :from)
                  and (cast(:to as date) is null or pay.payment_date <= :to)
                order by pay.payment_date desc, pay.id desc limit 1000
                """)
            .param("sid", TenantContext.require()).param("prop", propertyId).param("from", from).param("to", to)
            .query().listOfRows();
    }

    @PostMapping("/payments")
    @Transactional
    public Map<String, Object> record(@Valid @RequestBody PaymentRequest r) {
        long id = recordPayment(r.propertyId(), r.paymentDate(), r.amount(), r.mode(), r.referenceNo(), r.bankAccountId(), r.remarks());
        audit.log("PAYMENT_RECORDED", "payment", id, Map.of("amount", r.amount(), "mode", r.mode()));
        return Map.of("id", id);
    }

    private long recordPayment(long propertyId, LocalDate date, BigDecimal amount, String mode, String ref, Long bank, String remarks) {
        if (!List.of("CASH", "UPI", "NEFT", "CHEQUE", "OTHER").contains(mode)) throw Rows.bad("Invalid payment mode");
        return jdbc.sql("""
                select record_payment(:sid, :p, :d, :a, :m, cast(:ref as text), cast(:bank as bigint), cast(:rem as text), :u)
                """)
            .param("sid", TenantContext.require()).param("p", propertyId).param("d", date).param("a", amount).param("m", mode)
            .param("ref", ref).param("bank", bank).param("rem", remarks).param("u", CurrentUser.id())
            .query(Long.class).single();
    }

    // ------------------------------------------------------------ bank accounts
    @GetMapping("/bank-accounts")
    public List<Map<String, Object>> bankAccounts() {
        return jdbc.sql("""
                select ba.id, ba.display_name, ba.bank_name, ba.account_number, ba.ifsc, ba.branch, ba.upi_vpa, ba.is_default, ba.is_active,
                       coalesce((select sum(l.debit - l.credit) from journal_lines l
                                  where l.society_id = ba.society_id and l.account_id = ba.ledger_account_id), 0) as balance
                from bank_accounts ba where ba.society_id = :sid order by ba.is_default desc, ba.display_name
                """).param("sid", TenantContext.require()).query().listOfRows();
    }

    @PostMapping("/bank-accounts")
    @Transactional
    public Map<String, Object> addBankAccount(@Valid @RequestBody BankAccountRequest r) {
        long sid = TenantContext.require();
        int next = jdbc.sql("select count(*) + 1 from accounts where society_id = :sid and code like '1100-%'")
                .param("sid", sid).query(Integer.class).single();
        long accountId = jdbc.sql("""
                insert into accounts (society_id, code, name, account_type, parent_id, tally_group)
                select :sid, '1100-' || :n, :name, 'ASSET', id, 'Bank Accounts' from accounts where society_id = :sid and code = '1100'
                returning id
                """).param("sid", sid).param("n", String.format("%02d", next)).param("name", r.displayName().trim())
            .query(Long.class).single();
        boolean first = jdbc.sql("select count(*) = 0 from bank_accounts where society_id = :sid").param("sid", sid)
                .query(Boolean.class).single();
        boolean makeDefault = first || Boolean.TRUE.equals(r.isDefault());
        if (makeDefault) jdbc.sql("update bank_accounts set is_default = false where society_id = :sid").param("sid", sid).update();
        long id = jdbc.sql("""
                insert into bank_accounts (society_id, display_name, bank_name, account_number, ifsc, upi_vpa, ledger_account_id, is_default, branch)
                values (:sid, :name, :bank, :acc, :ifsc, :upi, :ledger, :def, :branch) returning id
                """)
            .param("sid", sid).param("name", r.displayName().trim()).param("bank", PropertyController.blankToNull(r.bankName()))
            .param("acc", PropertyController.blankToNull(r.accountNumber())).param("ifsc", PropertyController.blankToNull(r.ifsc()))
            .param("upi", PropertyController.blankToNull(r.upiVpa())).param("ledger", accountId).param("def", makeDefault)
            .param("branch", PropertyController.blankToNull(r.branch()))
            .query(Long.class).single();
        audit.log("BANK_ACCOUNT_ADDED", "bank_account", id, Map.of("name", r.displayName()));
        return Map.of("id", id);
    }

    @PutMapping("/bank-accounts/{id}")
    @Transactional
    public Map<String, Object> updateBankAccount(@PathVariable long id, @Valid @RequestBody BankAccountRequest r) {
        long sid = TenantContext.require();
        if (Boolean.TRUE.equals(r.isDefault())) jdbc.sql("update bank_accounts set is_default = false where society_id = :sid and id <> :id")
                .param("sid", sid).param("id", id).update();
        int n = jdbc.sql("""
                update bank_accounts set display_name = :name, bank_name = :bank, account_number = :acc, ifsc = :ifsc, upi_vpa = :upi,
                       branch = :branch, is_default = coalesce(:def, is_default)
                where society_id = :sid and id = :id""")
            .param("sid", sid).param("id", id).param("name", r.displayName().trim()).param("bank", PropertyController.blankToNull(r.bankName()))
            .param("acc", PropertyController.blankToNull(r.accountNumber())).param("ifsc", PropertyController.blankToNull(r.ifsc()))
            .param("upi", PropertyController.blankToNull(r.upiVpa())).param("branch", PropertyController.blankToNull(r.branch()))
            .param("def", r.isDefault()).update();
        if (n == 0) throw Rows.bad("Bank account not found");
        jdbc.sql("update accounts set name = :name where society_id = :sid and id = (select ledger_account_id from bank_accounts where society_id = :sid and id = :id)")
            .param("sid", sid).param("id", id).param("name", r.displayName().trim()).update();
        audit.log("BANK_ACCOUNT_UPDATED", "bank_account", id, Map.of());
        return Map.of("status", "ok");
    }

    // ---------------------------------------------------- UPI payment claims (members)
    @GetMapping("/payment-claims")
    public List<Map<String, Object>> claims(@RequestParam(required = false) String status) {
        return jdbc.sql("""
                select c.id, c.amount, c.utr, c.paid_on, c.status, c.note, c.created_at, c.payment_id,
                       p.id as property_id, coalesce(p.wing || '-', '') || p.unit_no as unit, u.full_name as submitted_by
                from payment_claims c
                join properties p on p.society_id = c.society_id and p.id = c.property_id
                left join users u on u.id = c.submitted_by
                where c.society_id = :sid and (cast(:st as text) is null or c.status = :st)
                order by c.created_at desc limit 500
                """).param("sid", TenantContext.require()).param("st", status).query().listOfRows();
    }

    /** Accountant has matched the UTR against the bank statement: record the receipt. */
    @PostMapping("/payment-claims/{id}/confirm")
    @Transactional
    public Map<String, Object> confirm(@PathVariable long id, @RequestBody(required = false) ConfirmClaim body) {
        long sid = TenantContext.require();
        var c = Rows.one(jdbc.sql("select * from payment_claims where society_id = :sid and id = :id and status = 'PENDING' for update")
                .param("sid", sid).param("id", id).query().listOfRows(), "Pending claim");
        long payId = recordPayment(((Number) c.get("property_id")).longValue(), LocalDate.parse(String.valueOf(c.get("paid_on"))),
                (BigDecimal) c.get("amount"), "UPI", (String) c.get("utr"), body == null ? null : body.bankAccountId(), "Member UPI claim #" + id);
        jdbc.sql("update payment_claims set status = 'CONFIRMED', payment_id = :pay, reviewed_by = :u, reviewed_at = now() where society_id = :sid and id = :id")
            .param("pay", payId).param("u", CurrentUser.id()).param("sid", sid).param("id", id).update();
        audit.log("PAYMENT_CLAIM_CONFIRMED", "payment_claim", id, Map.of("paymentId", payId));
        return Map.of("paymentId", payId);
    }

    @PostMapping("/payment-claims/{id}/reject")
    @Transactional
    public Map<String, Object> reject(@PathVariable long id, @RequestBody(required = false) RejectClaim body) {
        int n = jdbc.sql("""
                update payment_claims set status = 'REJECTED', note = :note, reviewed_by = :u, reviewed_at = now()
                where society_id = :sid and id = :id and status = 'PENDING'
                """).param("note", body == null ? null : body.note()).param("u", CurrentUser.id())
            .param("sid", TenantContext.require()).param("id", id).update();
        if (n == 0) throw Rows.bad("Pending claim not found");
        audit.log("PAYMENT_CLAIM_REJECTED", "payment_claim", id, Map.of());
        return Map.of("status", "rejected");
    }
}
