package bank.strata.core;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.function.LongSupplier;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = {
        "spring.datasource.username=STRATA_REGRESSION",
        "spring.datasource.password=${STRATA_REGRESSION_PASSWORD}"})
class CoreBankIT {
    @org.springframework.boot.test.context.TestConfiguration
    static class LedgerOnly {
        @org.springframework.context.annotation.Bean
        @org.springframework.context.annotation.Primary
        DatabaseCaller fixtureActor() {
            return new DatabaseCaller() {
                public String api() { return "strata_owner.bank_core."; }
                public Object credential(long actor) { return actor; }
                public Object auditCredential(long actor) { return actor; }
            };
        }
    }
    @Autowired CoreBank bank;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactions;

    static final long ALICE = 1, BOB = 2, TELLER = 10, MANAGER = 11, SECOND_MANAGER = 12,
            OTHER_TELLER = 13, OTHER_MANAGER = 14, AUDITOR = 20, ADMIN = 21;
    static String key() { return UUID.randomUUID().toString(); }
    static BigDecimal amount(String value) { return new BigDecimal(value).setScale(2); }
    static void same(String expected, BigDecimal actual) {
        assertEquals(0, amount(expected).compareTo(actual), () -> "Expected " + expected + ", got " + actual);
    }
    static void rejected(String code, Runnable action) {
        var failure = assertThrows(BankException.class, action::run);
        assertEquals(code, failure.getMessage());
    }
    long open(long customer) { return bank.open(TELLER, customer, key()); }
    long funded(String cash) {
        long account = open(101);
        bank.deposit(TELLER, account, amount(cash), key());
        return account;
    }

    @Test
    void fictionalCashAndTransferDemo() {
        var initial = bank.trialBalance(AUDITOR);
        var creation = key();
        long a = bank.open(TELLER, 101, creation), b = open(102);
        assertEquals(a, bank.open(TELLER, 101, creation));
        same("0", bank.balance(ALICE, a));
        bank.deposit(TELLER, a, amount("10000"), key());
        long payment = bank.transfer(ALICE, a, b, amount("2500"), key());
        bank.withdraw(TELLER, b, amount("500"), key());
        same("7500", bank.balance(ALICE, a));
        same("2000", bank.balance(BOB, b));
        var receipt = bank.receipt(BOB, payment);
        assertEquals(payment, receipt.journal());
        assertEquals(a, receipt.debit());
        assertEquals(b, receipt.credit());
        same("2500", receipt.amount());
        assertNull(receipt.reversalOf());
        assertEquals(List.of("DEPOSIT","TRANSFER"), bank.history(ALICE, a).stream()
                .map(Ledger.Movement::operation).toList());
        same("-2500", bank.history(ALICE, a).get(1).delta());
        var after = bank.trialBalance(AUDITOR);
        assertTrue(after.balanced());
        same("9500", after.debits().subtract(initial.debits()));
        same("9500", after.credits().subtract(initial.credits()));
        assertTrue(bank.reconcile(AUDITOR).isEmpty());
        System.out.println("STRATA BANK SIMULATION | INR 10000 deposited, 2500 transferred, 500 withdrawn"
                + " | A = " + bank.balance(ALICE, a) + " | B = " + bank.balance(BOB, b)
                + " | vault change = " + after.debits().subtract(initial.debits())
                + " | trial difference = " + after.difference());
    }

    @Test
    void exactPaiseAndNoOverdraft() {
        long a = funded("0.30"), b = open(102);
        bank.transfer(ALICE, a, b, amount("0.10"), key());
        bank.withdraw(TELLER, a, amount("0.20"), key());
        rejected("INSUFFICIENT", () -> bank.withdraw(TELLER, a, amount("0.01"), key()));
        rejected("INSUFFICIENT", () -> bank.transfer(ALICE, a, b, amount("0.01"), key()));
        same("0", bank.balance(ALICE, a));
        same("0.10", bank.balance(BOB, b));
        assertEquals(3, bank.history(ALICE, a).size());
    }

    @Test
    void vaultCannotBeUsedAsAnOrdinaryTransferDestination() {
        long a = open(101);
        long id = bank.deposit(TELLER, a, amount("30"), key());
        long vault = bank.receipt(ALICE, id).debit();
        rejected("DENIED", () -> bank.transfer(ALICE, a, vault, amount("10"), key()));
        rejected("DENIED", () -> bank.withdraw(TELLER, vault, amount("10"), key()));
        rejected("DENIED", () -> bank.setFrozen(MANAGER, vault, true, key()));
        rejected("DENIED", () -> bank.balance(ALICE, vault));
        same("30", bank.balance(ALICE, a));
    }

    @Test
    void rollbackDoesNotConsumeAKeyAndFailureIsAudited() {
        long a = open(101);
        String request = key();
        rejected("INSUFFICIENT", () -> bank.withdraw(TELLER, a, amount("50"), request));
        bank.deposit(TELLER, a, amount("50"), key());
        long out = bank.withdraw(TELLER, a, amount("50"), request);
        assertEquals(out, bank.withdraw(TELLER, a, amount("50"), request));
        assertEquals(List.of("INSUFFICIENT", "OK", "REPLAY"), bank.audit(AUDITOR).stream()
                .filter(e -> e.operation().equals("WITHDRAW") && e.subject() == a)
                .map(Ledger.Event::outcome).toList());
        same("0", bank.balance(ALICE, a));
    }

    @Test
    void badRequestsHaveNoFinancialEffectAndAreLogged() {
        long a = open(101);
        for (String value : List.of("-1", "0", "0.001", "100000000000000000")) {
            rejected("INVALID_AMOUNT", () -> bank.deposit(TELLER, a, new BigDecimal(value), key()));
        }
        rejected("INVALID_AMOUNT", () -> bank.deposit(TELLER, a, null, key()));
        rejected("INVALID_KEY", () -> bank.deposit(TELLER, a, amount("1"), " "));
        rejected("INVALID_KEY", () -> bank.deposit(TELLER, a, amount("1"), "x".repeat(81)));
        rejected("SAME_ACCOUNT", () -> bank.transfer(ALICE, a, a, amount("1"), key()));
        rejected("UNKNOWN_ACCOUNT", () -> bank.transfer(ALICE, a, 99999999, amount("1"), key()));
        assertTrue(bank.history(ALICE, a).isEmpty());
        assertTrue(bank.audit(ADMIN).stream().anyMatch(e -> e.subject() == a
                && e.outcome().equals("INVALID_AMOUNT") && e.actor() == TELLER));
    }

    @Test
    void freezeBlocksBothLegsUntilManagerReactivatesAccount() {
        long a = funded("100"), b = open(102);
        bank.setFrozen(MANAGER, a, true, key());
        rejected("FROZEN", () -> bank.transfer(ALICE, a, b, amount("80"), key()));
        rejected("FROZEN", () -> bank.deposit(TELLER, a, amount("10"), key()));
        rejected("FROZEN", () -> bank.withdraw(TELLER, a, amount("10"), key()));
        bank.setFrozen(MANAGER, a, false, key());
        bank.setFrozen(MANAGER, b, true, key());
        rejected("FROZEN", () -> bank.transfer(ALICE, a, b, amount("80"), key()));
        bank.setFrozen(MANAGER, b, false, key());
        bank.transfer(ALICE, a, b, amount("80"), key());
        same("20", bank.balance(ALICE, a));
    }

    @Test
    void idempotencyBindsActorOperationAmountsAndAccounts() {
        long a = funded("100"), b = open(102), c = open(102);
        String request = key();
        long posted = bank.transfer(ALICE, a, b, amount("20"), request);
        assertEquals(posted, bank.transfer(ALICE, a, b, new BigDecimal("20.0"), request));
        rejected("KEY_CONFLICT", () -> bank.transfer(ALICE, a, b, amount("25"), request));
        rejected("KEY_CONFLICT", () -> bank.transfer(ALICE, a, c, amount("20"), request));
        bank.withdraw(TELLER, b, amount("5"), request);
        rejected("KEY_CONFLICT", () -> bank.deposit(TELLER, b, amount("5"), request));
        same("80", bank.balance(ALICE, a));
        same("15", bank.balance(BOB, b));
        assertEquals(2, bank.history(ALICE, a).size());
    }

    @Test
    void reversalNeedsIndependentApprovalAndExactlyOffsetsOriginalOnce() {
        long a = funded("100"), b = open(102);
        long tx = bank.transfer(ALICE, a, b, amount("40"), key());
        rejected("NO_REQUEST", () -> bank.approveReversal(MANAGER, tx, key()));
        bank.requestReversal(MANAGER, tx, key());
        rejected("SELF_APPROVAL", () -> bank.approveReversal(MANAGER, tx, key()));
        rejected("DENIED", () -> bank.approveReversal(OTHER_MANAGER, tx, key()));
        String request = key();
        long undo = bank.approveReversal(SECOND_MANAGER, tx, request);
        assertEquals(undo, bank.approveReversal(SECOND_MANAGER, tx, request));
        var reversal = bank.receipt(ALICE, undo);
        assertEquals(tx, reversal.reversalOf());
        assertEquals(b, reversal.debit());
        assertEquals(a, reversal.credit());
        same("40", reversal.amount());
        rejected("ALREADY_REVERSED", () -> bank.approveReversal(SECOND_MANAGER, tx, key()));
        rejected("INVALID_REVERSAL", () -> bank.requestReversal(TELLER, undo, key()));
        same("100", bank.balance(ALICE, a));
        same("0", bank.balance(BOB, b));
    }

    @Test
    void cashReversalCannotOverdrawAndCanBeRetriedAfterFunding() {
        long a = open(101);
        long deposit = bank.deposit(TELLER, a, amount("25"), key());
        long withdrawal = bank.withdraw(TELLER, a, amount("10"), key());
        bank.requestReversal(TELLER, deposit, key());
        rejected("INSUFFICIENT", () -> bank.approveReversal(MANAGER, deposit, key()));
        bank.requestReversal(TELLER, withdrawal, key());
        bank.approveReversal(MANAGER, withdrawal, key());
        bank.approveReversal(MANAGER, deposit, key());
        same("0", bank.balance(ALICE, a));
        assertTrue(bank.reconcile(AUDITOR).isEmpty());
    }

    @Test
    void policyCapsAndCrossBranchVaultLiquidity() {
        long a = funded("300000"), b = bank.open(OTHER_TELLER, 103, key());
        rejected("LIMIT_EXCEEDED", () -> bank.transfer(ALICE, a, b, amount("100000.01"), key()));
        bank.transfer(ALICE, a, b, amount("100000"), key());
        bank.transfer(ALICE, a, b, amount("100000"), key());
        rejected("LIMIT_EXCEEDED", () -> bank.transfer(ALICE, a, b, amount("0.01"), key()));
        rejected("INSUFFICIENT", () -> bank.withdraw(OTHER_TELLER, b, amount("200000"), key()));
        same("200000", bank.balance(3, b));
        assertTrue(bank.trialBalance(AUDITOR).balanced());
    }

    @Test
    void permissionsApplyToReadsWritesAndBranches() {
        long a = funded("35"), b = open(102), tx = bank.history(ALICE, a).get(0).journal();
        rejected("DENIED", () -> bank.balance(BOB, a));
        rejected("DENIED", () -> bank.receipt(BOB, tx));
        rejected("DENIED", () -> bank.history(OTHER_TELLER, a));
        rejected("DENIED", () -> bank.deposit(OTHER_TELLER, a, amount("4"), key()));
        rejected("DENIED", () -> bank.open(TELLER, 103, key()));
        rejected("DENIED", () -> bank.setFrozen(OTHER_MANAGER, a, true, key()));
        rejected("DENIED", () -> bank.transfer(BOB, a, b, amount("3"), key()));
        rejected("DENIED", () -> bank.withdraw(ALICE, a, amount("5"), key()));
        rejected("DENIED", () -> bank.trialBalance(TELLER));
        rejected("DENIED", () -> bank.audit(MANAGER));
        rejected("DENIED", () -> bank.approveReversal(TELLER, tx, key()));
        rejected("DENIED", () -> bank.balance(99999, a));
        same("35", bank.balance(MANAGER, a));
        var events = bank.audit(AUDITOR);
        assertTrue(events.stream().anyMatch(e -> e.subject() == a && e.actor() == BOB
                && e.outcome().equals("DENIED") && e.operation().equals("BALANCE")));
        assertTrue(events.stream().anyMatch(e -> e.subject() == a && e.actor() == MANAGER
                && e.outcome().equals("OK") && e.operation().equals("BALANCE")));
    }

    @ParameterizedTest
    @ValueSource(longs = {10,11,20,21,30,31,32,33,34,35,36,37,38,39})
    void noPrivilegedOrUnimplementedRoleCanSpendCustomerMoney(long actor) {
        long a = funded("5"), b = open(102);
        rejected("DENIED", () -> bank.transfer(actor, a, b, amount("5"), key()));
        if (actor != TELLER) rejected("DENIED", () -> bank.deposit(actor, a, amount("5"), key()));
        same("5", bank.balance(ALICE, a));
    }

    @Test
    void applicationCannotBypassPackageOrChangeHistory() {
        for (var sql : List.of("update strata_owner.journals set amount=1 where 1=0",
                "delete from strata_owner.journals where 1=0",
                "delete from strata_owner.audit_logs where 1=0",
                "update strata_owner.accounts set balance=0 where 1=0",
                "select * from strata_owner.accounts where 1=0",
                "insert into strata_owner.journals(actor_id,request_key,operation,debit_id,credit_id,amount)"
                        + " select 1,'bypass','TRANSFER',1,2,1 from dual where 1=0")) {
            var ex = assertThrows(DataAccessException.class, () -> jdbc.execute(sql));
            var cause = assertInstanceOf(java.sql.SQLException.class, ex.getCause());
            assertTrue(cause.getErrorCode() == 942 || cause.getErrorCode() == 1031, cause::getMessage);
        }
    }

    @Test
    void rollbackAfterPostingDiscardsBalancesJournalReceiptAndKey() {
        long a = funded("100"), b = open(102);
        String request = key();
        Long rolledBack = new TransactionTemplate(transactions).execute(status -> {
            long result = bank.transfer(ALICE, a, b, amount("60"), request);
            same("40", bank.balance(ALICE, a));
            assertEquals(result, bank.receipt(ALICE, result).journal());
            status.setRollbackOnly();
            return result;
        });
        same("100", bank.balance(ALICE, a));
        same("0", bank.balance(BOB, b));
        assertTrue(bank.history(BOB, b).isEmpty());
        rejected("UNKNOWN_JOURNAL", () -> bank.receipt(ALICE, rolledBack));
        assertNotEquals(rolledBack, bank.transfer(ALICE, a, b, amount("60"), request));
    }

    // Every task uses its own thread and a real pooled Oracle connection.
    private List<String> race(LongSupplier... tasks) throws Exception {
        var start = new CyclicBarrier(tasks.length);
        var sessions = ConcurrentHashMap.<String>newKeySet();
        var pool = Executors.newFixedThreadPool(tasks.length);
        try {
            var calls = java.util.Arrays.stream(tasks).map(task -> pool.submit(() -> {
                try {
                    return new TransactionTemplate(transactions).execute(status -> {
                        sessions.add(jdbc.queryForObject("select sys_context('USERENV','SID') from dual", String.class));
                        try {
                            start.await(15, TimeUnit.SECONDS);
                        } catch (Exception failure) {
                            throw new AssertionError("Connections failed to reach the barrier", failure);
                        }
                        return Long.toString(task.getAsLong());
                    });
                }
                catch (BankException ex) { return ex.getMessage(); }
            })).toList();
            var results = new java.util.ArrayList<String>();
            for (var call : calls) results.add(call.get(30, TimeUnit.SECONDS));
            assertEquals(tasks.length, sessions.size(), "Each competitor needs a distinct Oracle session");
            assertTrue(bank.trialBalance(AUDITOR).balanced());
            assertTrue(bank.reconcile(AUDITOR).isEmpty());
            return results;
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void twoConcurrentDebitsCannotBothSpendEightyOfOneHundred() throws Exception {
        long a = funded("100"), b = open(102), c = open(102);
        var results = race(() -> bank.transfer(ALICE,a,b,amount("80"),key()),
                () -> bank.transfer(ALICE,a,c,amount("80"),key()));
        assertEquals(1, results.stream().filter("INSUFFICIENT"::equals).count());
        assertEquals(1, results.stream().filter(s -> s.matches("[0-9]+")).count());
        same("20", bank.balance(ALICE, a));
        same("80", bank.balance(BOB, b).add(bank.balance(BOB, c)));
    }

    @Test
    void concurrentRetriesReturnExactlyOneReceipt() throws Exception {
        long a = funded("100"), b = open(102);
        String request = key();
        var calls = IntStream.range(0, 8).mapToObj(i -> (LongSupplier)
                () -> bank.transfer(ALICE,a,b,amount("80"),request)).toArray(LongSupplier[]::new);
        var results = race(calls);
        assertEquals(1, results.stream().distinct().count());
        assertEquals(Long.parseLong(results.get(0)), bank.history(BOB, b).get(0).journal());
        assertEquals(1, bank.history(BOB,b).size());
        same("20", bank.balance(ALICE,a));
    }

    @Test
    void simultaneousWithdrawalsCannotOverdraw() throws Exception {
        long a = funded("100");
        var results = race(() -> bank.withdraw(TELLER, a, amount("80"), key()),
                () -> bank.withdraw(TELLER, a, amount("80"), key()));
        assertEquals(1, results.stream().filter("INSUFFICIENT"::equals).count());
        same("20", bank.balance(ALICE, a));
        assertEquals(2, bank.history(ALICE, a).size());
    }

    @Test
    void concurrentPaymentsCannotEvadeTheDailyCap() throws Exception {
        long a = funded("400000"), b = open(102);
        bank.transfer(ALICE, a, b, amount("100000"), key());
        var results = race(() -> bank.transfer(ALICE, a, b, amount("80000"), key()),
                () -> bank.transfer(ALICE, a, b, amount("70000"), key()));
        assertEquals(1, results.stream().filter("LIMIT_EXCEEDED"::equals).count());
        assertEquals(2, bank.history(BOB, b).size());
    }

    @Test
    void twoManagersCannotReverseOneJournalTwice() throws Exception {
        long a = funded("100"), b = open(102);
        long tx = bank.transfer(ALICE, a, b, amount("30"), key());
        bank.requestReversal(TELLER, tx, key());
        var results = race(() -> bank.approveReversal(MANAGER, tx, key()),
                () -> bank.approveReversal(SECOND_MANAGER, tx, key()));
        assertEquals(1, results.stream().filter("ALREADY_REVERSED"::equals).count());
        same("100", bank.balance(ALICE, a));
        same("0", bank.balance(BOB, b));
    }

    @Test
    void oppositeDirectionsUseTheSameLockOrder() throws Exception {
        long a = funded("100"), b = open(102);
        bank.deposit(TELLER,b,amount("100"),key());
        var results = race(() -> bank.transfer(ALICE,a,b,amount("30"),key()),
                () -> bank.transfer(BOB,b,a,amount("50"),key()));
        assertTrue(results.stream().allMatch(s -> s.matches("[0-9]+")));
        same("120", bank.balance(ALICE,a));
        same("80", bank.balance(BOB,b));
    }
}
