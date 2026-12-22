package bank.strata.core;

import static bank.strata.core.Ledger.*;

import java.math.BigDecimal;
import java.sql.CallableStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** The expected actor must match the session. Oracle receives only the session digest in the running app. */
@Service
public final class CoreBank {
    private final DatabaseCaller caller;
    private static final Pattern REJECTION = Pattern.compile("ORA-20001: ([A-Z_]+)");
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final TransactionTemplate failedAttempt;

    CoreBank(JdbcTemplate jdbc, PlatformTransactionManager manager, DatabaseCaller caller) {
        this.caller = caller;
        this.jdbc = jdbc;
        this.transaction = new TransactionTemplate(manager);
        this.failedAttempt = new TransactionTemplate(manager);
        failedAttempt.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public long open(long actor, long customer, String key) {
        return command(actor, key, "OPEN", customer, null, null);
    }

    public long setFrozen(long actor, long account, boolean frozen, String key) {
        return command(actor, key, frozen ? "FREEZE" : "ACTIVATE", account, null, null);
    }

    public long deposit(long actor, long account, BigDecimal amount, String key) {
        return command(actor, key, "DEPOSIT", account, null, amount);
    }

    public long withdraw(long actor, long account, BigDecimal amount, String key) {
        return command(actor, key, "WITHDRAW", account, null, amount);
    }

    // Used to exercise the lower-level ledger. The runtime database gate rejects direct TRANSFER.
    long transfer(long actor, long source, long target, BigDecimal amount, String key) {
        return command(actor, key, "TRANSFER", source, target, amount);
    }

    public long requestReversal(long actor, long journal, String key) {
        return command(actor, key, "REQUEST_REVERSAL", journal, null, null);
    }

    public long approveReversal(long actor, long journal, String key) {
        return command(actor, key, "APPROVE_REVERSAL", journal, null, null);
    }

    public BigDecimal balance(long actor, long account) {
        return read(actor, "BALANCE", account, (r, i) -> r.getBigDecimal(1)).get(0);
    }

    public List<Movement> history(long actor, long account) {
        return read(actor, "HISTORY", account, (r, i) -> new Movement(r.getLong(1), r.getString(2),
                r.getBigDecimal(3), r.getObject(4, OffsetDateTime.class)));
    }

    public Receipt receipt(long actor, long journal) {
        return read(actor, "RECEIPT", journal, (r, i) -> new Receipt(r.getLong(1), r.getString(2),
                r.getLong(3), r.getLong(4), r.getBigDecimal(5), nullableId(r, 6),
                r.getObject(7, OffsetDateTime.class))).get(0);
    }

    public Trial trialBalance(long actor) {
        return trial(read(actor, "TRIAL", 0, (r, i) ->
                new Line(r.getLong(1), r.getString(2), r.getBigDecimal(3))));
    }

    public List<Discrepancy> reconcile(long actor) {
        return read(actor, "RECONCILE", 0, (r, i) ->
                new Discrepancy(r.getLong(1), r.getBigDecimal(2), r.getBigDecimal(3)));
    }

    public List<Event> audit(long actor) {
        return read(actor, "AUDIT", 0, (r, i) -> new Event(r.getLong(1), r.getString(2),
                r.getLong(3), r.getString(4), nullableId(r, 5), r.getObject(6, OffsetDateTime.class)));
    }

    public record Device(String browser, OffsetDateTime signedAt) {}

    public List<Device> devices(long actor) {
        return read(actor,"DEVICES",0,(r,i) -> new Device(r.getString(1),r.getObject(2,OffsetDateTime.class)));
    }

    private static Long nullableId(ResultSet row, int column) throws SQLException {
        long id = row.getLong(column);
        return row.wasNull() ? null : id;
    }

    private long command(long actor, String key, String operation, long subject, Long target, BigDecimal amount) {
        return execute(actor, operation, subject, () -> {
            if (key == null || !key.matches("[A-Za-z0-9_.:-]{1,80}")) {
                throw new BankException("INVALID_KEY");
            }
            BigDecimal value = switch (operation) {
                case "TRANSFER", "DEPOSIT", "WITHDRAW" -> Money.posting(amount);
                default -> null;
            };
            return jdbc.execute((ConnectionCallback<Long>) connection -> {
                try (CallableStatement stmt = connection.prepareCall(
                        "begin " + caller.api() + "submit(?,?,?,?,?,?,?); end;")) {
                    stmt.setQueryTimeout(30);
                    stmt.setObject(1, caller.credential(actor));
                    stmt.setString(2, key);
                    stmt.setString(3, operation);
                    stmt.setLong(4, subject);
                    stmt.setObject(5, target, Types.NUMERIC);
                    stmt.setBigDecimal(6, value);
                    stmt.registerOutParameter(7, Types.NUMERIC);
                    stmt.execute();
                    return stmt.getLong(7);
                }
            });
        });
    }

    private <T> List<T> read(long actor, String operation, long subject, RowMapper<T> mapper) {
        return execute(actor, operation, subject, () -> jdbc.execute((ConnectionCallback<List<T>>) connection -> {
            try (var stmt = connection.prepareCall("begin " + caller.api() + "report(?,?,?,?); end;")) {
                stmt.setQueryTimeout(30);
                stmt.setObject(1, caller.credential(actor));
                stmt.setString(2, operation);
                stmt.setLong(3, subject);
                stmt.registerOutParameter(4, Types.REF_CURSOR);
                stmt.execute();
                var results = new ArrayList<T>();
                try (var rows = (ResultSet) stmt.getObject(4)) {
                    while (rows.next()) results.add(mapper.mapRow(rows, results.size()));
                }
                return List.copyOf(results);
            }
        }));
    }

    // Successful audit events are part of the posting. Record refusals outside the rolled-back transaction.
    private <T> T execute(long actor, String operation, long subject, Supplier<T> action) {
        try {
            return transaction.execute(status -> action.get());
        } catch (RuntimeException failure) {
            RuntimeException translated = translate(failure);
            String reason = translated instanceof BankException ? translated.getMessage() : "FAILED";
            try {
                failedAttempt.executeWithoutResult(status ->
                        jdbc.update("begin " + caller.api() + "log_failure(?,?,?,?); end;",
                                caller.auditCredential(actor), operation, subject, reason));
            } catch (RuntimeException auditError) {
                auditError.addSuppressed(failure);
                throw auditError;
            }
            throw translated;
        }
    }

    private static RuntimeException translate(RuntimeException error) {
        if (error instanceof DataAccessException db) {
            var match = REJECTION.matcher(String.valueOf(db.getMostSpecificCause().getMessage()));
            if (match.find()) return new BankException(match.group(1));
        }
        return error;
    }
}
