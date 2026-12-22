package bank.strata.core;

/** Stable rejection code from the simulation. Database errors are never treated as successful payments. */
public final class BankException extends IllegalArgumentException {
    BankException(String code) {
        super(code);
    }
}
