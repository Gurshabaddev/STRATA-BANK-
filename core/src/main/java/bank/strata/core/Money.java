package bank.strata.core;

import java.math.BigDecimal;

final class Money {
    private Money() {}

    // Check the exponent before rescaling, including for scientific notation.
    static BigDecimal posting(BigDecimal value) {
        if (value == null || value.signum() <= 0 || value.scale() > 2
                || (long) value.precision() - value.scale() > 17) {
            throw new BankException("INVALID_AMOUNT");
        }
        return value.setScale(2);
    }
}
