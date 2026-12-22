package bank.strata.core;

import static bank.strata.core.Ledger.*;
import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class LedgerTest {
    @Test
    void depositTransferAndWithdrawalBalance() {
        var totals = trial(List.of(new Line(1, "VAULT", new BigDecimal("95.00")),
                new Line(2, "CUSTOMER", new BigDecimal("70.00")),
                new Line(3, "CUSTOMER", new BigDecimal("25.00"))));
        assertTrue(totals.balanced());
        assertEquals(new BigDecimal("95.00"), totals.debits());
        assertEquals(totals.debits(), totals.credits());
    }

    @Test
    void onePaisaMismatchIsVisible() {
        var totals = trial(List.of(new Line(1, "VAULT", new BigDecimal("0.01"))));
        assertFalse(totals.balanced());
        assertEquals(new BigDecimal("0.01"), totals.difference());
    }

    @Test
    void invalidAccountTypeCannotSilentlyChangeTheSign() {
        assertThrows(IllegalArgumentException.class, () -> trial(List.of(new Line(1, "?", BigDecimal.ONE))));
    }
}
