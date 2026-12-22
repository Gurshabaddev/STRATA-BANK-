package bank.strata.core;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

public final class Ledger {
    private Ledger() {}

    public record Line(long account, String kind, BigDecimal balance) {}
    public record Movement(long journal, String operation, BigDecimal delta, OffsetDateTime postedAt) {}
    public record Receipt(long journal, String operation, long debit, long credit,
                          BigDecimal amount, Long reversalOf, OffsetDateTime postedAt) {}
    public record Event(long actor, String operation, long subject, String outcome, Long result,
                        OffsetDateTime occurredAt) {}
    public record Discrepancy(long account, BigDecimal stored, BigDecimal reconstructed) {}

    public record Trial(List<Line> lines, BigDecimal debits, BigDecimal credits) {
        public BigDecimal difference() { return debits.subtract(credits); }
        public boolean balanced() { return difference().signum() == 0; }
    }

    // Vault cash is an asset. Customer funds are the bank's liability.
    static Trial trial(List<Line> lines) {
        BigDecimal debits = BigDecimal.ZERO.setScale(2);
        BigDecimal credits = BigDecimal.ZERO.setScale(2);
        for (var line : lines) {
            switch (line.kind()) {
                case "VAULT" -> debits = debits.add(line.balance());
                case "CUSTOMER" -> credits = credits.add(line.balance());
                default -> throw new IllegalArgumentException("Unknown account type");
            }
        }
        return new Trial(List.copyOf(lines), debits, credits);
    }
}
