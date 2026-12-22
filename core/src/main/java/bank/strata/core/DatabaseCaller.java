package bank.strata.core;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

interface DatabaseCaller {
    String api();
    Object credential(long expectedActor);
    Object auditCredential(long expectedActor);
}

@Component
final class SessionCaller implements DatabaseCaller {
    public String api() { return "strata_owner.bank_gate."; }

    public Object credential(long expectedActor) {
        var user = current();
        if (user == null || user.actor() != expectedActor) throw new BankException("DENIED");
        return user.digest();
    }

    public Object auditCredential(long ignored) {
        var user = current();
        return user == null ? null : user.digest();
    }

    private LoginSession current() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.isAuthenticated() && auth.getPrincipal() instanceof LoginSession user
                ? user : null;
    }
}
