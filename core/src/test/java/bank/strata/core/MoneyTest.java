package bank.strata.core;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MoneyTest {
    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "0.001", "1.230", "100000000000000000", "1E1000000"})
    void invalidPostingsNeverRoundIntoTheLedger(String amount) {
        assertThrows(IllegalArgumentException.class, () -> Money.posting(new BigDecimal(amount)));
    }

    @Test
    void nullIsNotMoney() {
        assertThrows(IllegalArgumentException.class, () -> Money.posting(null));
    }

    @Test
    void exactAmountAndMaximumFitOracle() {
        assertEquals(new BigDecimal("100.00"), Money.posting(new BigDecimal("100")));
        assertEquals(new BigDecimal("0.30"), Money.posting(new BigDecimal("0.10").add(new BigDecimal("0.20"))));
        var maximum = new BigDecimal("99999999999999999.99");
        assertEquals(maximum, Money.posting(maximum));
    }
}
