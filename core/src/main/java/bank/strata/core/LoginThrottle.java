package bank.strata.core;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.function.LongSupplier;

/** Bounded work per endpoint on the loopback simulator, in addition to per-account Oracle counters. */
final class LoginThrottle {
    private final Map<String,ArrayDeque<Long>> recent = Map.of(
            "LOGIN",new ArrayDeque<>(),"LOGIN_MFA",new ArrayDeque<>(),"PASSWORD",new ArrayDeque<>());
    private final LongSupplier clock;
    private final int limit;

    LoginThrottle(int limit, LongSupplier clock) {
        this.limit=limit;
        this.clock=clock;
    }

    synchronized boolean allow(String operation) {
        var times=recent.get(operation);
        if (times==null) return true;
        long now=clock.getAsLong();
        while (!times.isEmpty() && now-times.getFirst()>=Duration.ofMinutes(1).toNanos()) times.removeFirst();
        if (times.size()>=limit) return false;
        times.addLast(now);
        return true;
    }
}
