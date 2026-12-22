package bank.strata.core;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.core.context.SecurityContextHolder;

class SecurityPolicyTest {
    @Test
    void throttleExpiresWithoutBlockingSignOut() {
        var time = new java.util.concurrent.atomic.AtomicLong();
        var throttle = new LoginThrottle(2,time::get);
        assertTrue(throttle.allow("LOGIN"));
        assertTrue(throttle.allow("LOGIN"));
        assertFalse(throttle.allow("LOGIN"));
        assertTrue(throttle.allow("LOGIN_MFA"));
        assertTrue(throttle.allow("LOGOUT"));
        time.addAndGet(java.time.Duration.ofSeconds(60).toNanos());
        assertTrue(throttle.allow("LOGIN"));
    }

    @ParameterizedTest
    @ValueSource(strings={"short","           ","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹₹"})
    void passwordBounds(String password) {
        assertFalse(SecurityService.validPassword(password));
    }

    @Test
    void unicodePasswordsRespectTheByteLimit() {
        assertTrue(SecurityService.validPassword("₹".repeat(24)));
        assertFalse(SecurityService.validPassword(null));
    }

    @Test
    void tokensAndCodesHaveSeparateFormats() {
        String a=SimulationInbox.token(), b=SimulationInbox.token();
        assertNotEquals(a,b);
        assertTrue(a.matches("[A-Za-z0-9_-]{43}"));
        assertTrue(SecurityService.digest(a).matches("[0-9a-f]{64}"));
        assertNotEquals(SecurityService.digest(a),SecurityService.digest(b));
        assertNull(SecurityService.digest("1"));
        assertTrue(SimulationInbox.code().matches("[0-9]{6}"));
    }

    @Test
    void inboxUsesFreshReferencesOnly(@TempDir Path privatePath) throws Exception {
        var inbox = new SimulationInbox(privatePath,new byte[32]);
        String ref=SimulationInbox.token();
        inbox.deliver(ref,"012345","Sign in");
        assertTrue(inbox.read(ref+".msg").contains("012345"));
        assertFalse(new String(Files.readAllBytes(privatePath.resolve(ref+".msg")),
                java.nio.charset.StandardCharsets.ISO_8859_1).contains("012345"));
        assertThrows(IllegalStateException.class, () -> inbox.deliver(ref,"678901","Sign in"));
        assertThrows(IllegalArgumentException.class, () -> inbox.deliver("../escape","678901","Sign in"));
        String swapped = SimulationInbox.token()+".msg";
        Files.copy(privatePath.resolve(ref+".msg"), privatePath.resolve(swapped));
        assertThrows(IllegalStateException.class, () -> inbox.read(swapped));
    }

    @Test
    void noAuthenticatedCallerCannotSelectAnActor() {
        SecurityContextHolder.clearContext();
        var caller = new SessionCaller();
        assertThrows(BankException.class, () -> caller.credential(21));
        assertEquals("strata_owner.bank_gate.",caller.api());
    }
}
