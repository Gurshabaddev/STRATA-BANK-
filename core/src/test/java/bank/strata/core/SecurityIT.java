package bank.strata.core;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
class SecurityIT {
    @Autowired MockMvc web;
    @Autowired JdbcTemplate app;
    @Autowired ObjectMapper json;
    private final SimulationInbox inbox=SimulationInbox.local();
    private final JdbcTemplate fixture = new JdbcTemplate(new DriverManagerDataSource(
            System.getenv("STRATA_JDBC_URL"),"STRATA_REGRESSION",System.getenv("STRATA_REGRESSION_PASSWORD")));
    private Cookie csrfCookie;
    private String csrf;

    @AfterEach
    void clearPendingTestAccess() {
        fixture.update("delete from strata_owner.security_challenges");
        fixture.update("update strata_owner.security_users set locked_until=null,failures=0,session_hash=null,renewal_hash=null");
    }

    @BeforeEach
    void freshSession() throws Exception {
        clearPendingTestAccess();
        var response = send(get("/api/csrf"),200);
        csrfCookie=response.getCookie("__Host-Strata-CSRF");
        csrf=body(response).get("token").asText();
        assertNotNull(csrfCookie);
    }

    private MockHttpServletResponse send(MockHttpServletRequestBuilder request,int expected) throws Exception {
        var response = web.perform(request.secure(true)).andReturn().getResponse();
        assertEquals(expected,response.getStatus(), () -> "Unexpected response status " + response.getStatus());
        return response;
    }

    private MockHttpServletRequestBuilder postJson(String path,Object payload,Cookie session) throws Exception {
        var request = post("/api/"+path).contentType("application/json")
                .content(json.writeValueAsBytes(payload)).cookie(csrfCookie).header("X-XSRF-TOKEN",csrf);
        if (session!=null) request.cookie(session);
        return request;
    }

    private JsonNode body(MockHttpServletResponse response) throws Exception {
        return json.readTree(response.getContentAsByteArray());
    }

    private String password(String name) { return inbox.read(name+".password"); }

    private String login(String name,String password) throws Exception {
        var response = send(postJson("login",Map.of("username",name,"password",password),null),200);
        assertNull(response.getCookie(WebSecurity.COOKIE));
        var challenge = body(response);
        assertEquals(1,challenge.size());
        return challenge.get("reference").asText();
    }

    private String otp(String ref) throws Exception {
        if (ref.length()==45) return inbox.authenticator(java.time.Instant.now().getEpochSecond()/30);
        return inbox.read(ref+".msg").lines().filter(s -> s.startsWith("Code ")).findFirst().orElseThrow().substring(5);
    }

    private String wrong(String ref) throws Exception { return "000000".equals(otp(ref)) ? "000001":"000000"; }

    private Map<String,String> answer(String ref) throws Exception { return Map.of("reference",ref,"code",otp(ref)); }

    private Cookie verify(String ref) throws Exception {
        var response = send(postJson("mfa",answer(ref),null),200);
        String header=response.getHeader("Set-Cookie");
        assertTrue(header.contains("HttpOnly") && header.contains("Secure") && header.contains("SameSite=Strict"));
        return response.getCookie(WebSecurity.COOKIE);
    }

    private Cookie signIn(String name) throws Exception { return verify(login(name,password(name))); }

    private String payment(Cookie session,String amount,String key) throws Exception {
        var transfer=Map.of("source",1002,"target",1003,"amount",amount,"key",key);
        return body(send(postJson("transfers/challenge",transfer,session),200)).get("reference").asText();
    }

    private int events(String operation,String outcome) {
        return fixture.queryForObject("select count(*) from strata_owner.audit_logs where operation=? and outcome=?",
                Integer.class,operation,outcome);
    }

    @Test
    void credentialsAreSaltedAndSessionIsHashed() throws Exception {
        String password=password("alice");
        String hash=fixture.queryForObject("select password_hash from strata_owner.security_users where actor_id=1",String.class);
        assertTrue(hash.startsWith("$argon2id$"));
        assertTrue(SimulationInbox.encoder().matches(password,hash));
        String ref=login("alice",password);
        String tag=fixture.queryForObject("select code_tag from strata_owner.security_challenges where actor_id=1",String.class);
        assertTrue(tag.matches("[a-f0-9]{64}"));
        send(get("/api/me"),401);
        Cookie session=verify(ref);
        String digest=fixture.queryForObject("select session_hash from strata_owner.security_users where actor_id=1",String.class);
        assertTrue(SecurityService.digest(session.getValue()).equals(digest));
        var me=body(send(get("/api/me").cookie(session),200));
        assertEquals("CUSTOMER",me.path("role").asText());
        assertEquals(2,me.size());
        send(postJson("mfa",answer(ref),null),401);
        send(postJson("logout",Map.of(),session),200);
        send(get("/api/me").cookie(session),401);
    }

    @Test
    void invalidLoginsAreIndistinguishableAndLockPersists() throws Exception {
        int locked=events("LOGIN","LOCKED");
        for (String name:List.of("invalid_user","unassigned","disabled","system","guest")) {
            String pw=name.equals("invalid_user") ? SimulationInbox.token() : password(name);
            var response = send(postJson("login",Map.of("username",name,"password",pw),null),401);
            assertEquals("INVALID_LOGIN",body(response).path("error").asText());
        }
        for(int i=0;i<5;i++) {
            send(postJson("login",Map.of("username","alice","password",SimulationInbox.token()),null),401);
        }
        send(postJson("login",Map.of("username","alice","password",password("alice")),null),401);
        assertEquals(locked+1,events("LOGIN","LOCKED"));
        fixture.update("update strata_owner.security_users set locked_until=systimestamp-interval '1' second where actor_id=1");
        signIn("alice");
    }

    @Test
    void threeFailuresConsumeTheCodeAndSuccessfulAttemptsAreAudited() throws Exception {
        int exhausted=events("LOGIN_MFA","ATTEMPTS_EXHAUSTED");
        String ref=login("alice",password("alice"));
        for(int i=0;i<3;i++) send(postJson("mfa",Map.of("reference",ref,"code",wrong(ref)),null),401);
        send(postJson("mfa",answer(ref),null),401);
        assertEquals(exhausted+1,events("LOGIN_MFA","ATTEMPTS_EXHAUSTED"));
        int successes=events("LOGIN_MFA","OK");
        signIn("alice");
        assertEquals(successes+1,events("LOGIN_MFA","OK"));
    }

    @Test
    void resendThrottlesAndSupersedesPriorCodeAndExpiredCodeFails() throws Exception {
        String ref=login("alice",password("alice"));
        send(postJson("login",Map.of("username","alice","password",password("alice")),null),401);
        fixture.update("update strata_owner.security_challenges set issued_at=systimestamp-interval '30' second");
        String replacement=login("alice",password("alice"));
        send(postJson("mfa",answer(ref),null),401);
        fixture.update("update strata_owner.security_challenges set expires_at=systimestamp-interval '1' second");
        send(postJson("mfa",answer(replacement),null),401);
    }

    @Test
    void newLoginIdleAndAbsoluteTimeoutInvalidateOldSessions() throws Exception {
        Cookie old=signIn("alice"), next=signIn("alice");
        send(get("/api/me").cookie(old),401);
        send(get("/api/me").cookie(next),200);
        fixture.update("update strata_owner.security_users set idle_until=systimestamp-interval '1' second where actor_id=1");
        send(get("/api/me").cookie(next),401);
        Cookie last=signIn("alice");
        fixture.update("update strata_owner.security_users set expires_at=systimestamp-interval '1' second where actor_id=1");
        send(get("/api/me").cookie(last),401);
    }

    @Test
    void renewalRotatesBothCredentialsWithoutExtendingAbsoluteTimeout() throws Exception {
        var ref=login("alice",password("alice"));
        var signed=send(postJson("mfa",answer(ref),null).header("User-Agent","Example Firefox/123.4"),200);
        var session=signed.getCookie(WebSecurity.COOKIE);
        var renewal=signed.getCookie(WebSecurity.RENEWAL);
        assertNotNull(renewal);
        assertTrue(renewal.isHttpOnly() && renewal.getSecure());
        String deadline="select expires_at from strata_owner.security_users where actor_id=1";
        var expiry=fixture.queryForObject(deadline,java.time.OffsetDateTime.class);
        var devices=body(send(get("/api/devices").cookie(session),200));
        assertEquals("Firefox",devices.get(0).path("browser").asText());
        assertTrue(devices.size()<=10);
        String pending=payment(session,"12",UUID.randomUUID().toString());
        send(postJson("refresh",Map.of(),session),403);
        var refreshed=send(postJson("refresh",Map.of(),session).cookie(renewal),200);
        var freshSession=refreshed.getCookie(WebSecurity.COOKIE);
        var freshRenewal=refreshed.getCookie(WebSecurity.RENEWAL);
        assertFalse(session.getValue().equals(freshSession.getValue()));
        assertFalse(renewal.getValue().equals(freshRenewal.getValue()));
        send(get("/api/me").cookie(session),401);
        send(postJson("refresh",Map.of(),freshSession).cookie(renewal),403);
        send(postJson("transfers/confirm",answer(pending),freshSession),401);
        send(get("/api/me").cookie(freshSession),200);
        assertEquals(expiry,fixture.queryForObject(deadline,java.time.OffsetDateTime.class));
    }

    @Test
    void passwordRotationRevokesSessionAndOpenCodes() throws Exception {
        Cookie session=signIn("bob");
        String first=password("bob"), next=SimulationInbox.token(), pending=login("bob",first);
        send(postJson("password",Map.of("currentPassword",first,"newPassword","bad"),session),400);
        send(postJson("password",Map.of("currentPassword",SimulationInbox.token(),"newPassword",next),session),403);
        send(postJson("password",Map.of("currentPassword",first,"newPassword",next),session),200);
        send(get("/api/me").cookie(session),401);
        send(postJson("mfa",answer(pending),null),401);
        send(postJson("login",Map.of("username","bob","password",first),null),401);
        var replacement=verify(login("bob",next));
        send(postJson("password",Map.of("currentPassword",next,"newPassword",first),replacement),200);
    }

    @Test
    void csrfAndClientIdentityOverridesAreRejected() throws Exception {
        var s=signIn("alice");
        int blocked=events("LOGOUT","CSRF");
        send(post("/api/logout").cookie(s),403);
        assertEquals(blocked+1,events("LOGOUT","CSRF"));
        send(postJson("login",Map.of("username","alice","password",password("alice"),"role","ADMIN"),null),400);
        send(get("/api/audit").cookie(s).header("X-Role","ADMIN").param("actor","21"),403);
        send(get("/api/accounts/1002/balance").cookie(s),200);
        send(get("/api/accounts/1003/balance").cookie(s),403);
        send(get("/api/accounts/1002/balance").cookie(signIn("south_teller")),403);
        send(get("/api/accounts/1002/balance").cookie(signIn("teller")),200);
        send(get("/api/accounts/1002/balance").cookie(new Cookie(WebSecurity.COOKIE,SimulationInbox.token())),401);
        send(get("/api/does-not-exist").cookie(s),403);
    }

    @ParameterizedTest
    @ValueSource(strings={"alice","teller","manager","initiator","accountant","approver","finance","owner","reader"})
    void onlyAuditorOrAdministratorCanReadAllAuditEvents(String name) throws Exception {
        var s=signIn(name);
        send(get("/api/audit").cookie(s),403);
        if(!name.equals("alice")) send(postJson("transfers/challenge",Map.of(),s),403);
        if(List.of("initiator","accountant","approver","finance","owner","reader").contains(name))
            send(get("/api/accounts/1002/balance").cookie(s),403);
    }

    @Test
    void auditIsRedactedAndAccessibleOnlyWithAnActiveGrant() throws Exception {
        for(var name:List.of("admin","auditor")) {
            var ref=login(name,password(name));
            var first=answer(ref);
            var s=send(postJson("mfa",first,null),200).getCookie(WebSecurity.COOKIE);
            if (name.equals("admin")) {
                assertTrue(ref.startsWith("T-"));
                String next=login(name,password(name));
                send(postJson("mfa",Map.of("reference",next,"code",first.get("code")),null),401);
            }
            var response=send(get("/api/audit").cookie(s),200);
            assertTrue(body(response).size()>0);
            assertFalse(response.getContentAsString().contains(s.getValue()));
            assertFalse(response.getContentAsString().contains(password(name)));
            assertFalse(response.getContentAsString().contains("password_hash"));
            send(postJson("transfers/challenge",Map.of(),s),403);
        }
        var s=signIn("auditor");
        try {
            fixture.update("update strata_owner.role_grants set role_name='READ_ONLY' where actor_id=20");
            send(get("/api/audit").cookie(s),401);
            send(get("/api/audit").cookie(signIn("auditor")),403);
        } finally {
            fixture.update("update strata_owner.role_grants set role_name='AUDITOR' where actor_id=20");
        }
    }

    @Test
    void concurrentLoginCodeCanMintOnlyOneSession() throws Exception {
        String ref=login("alice",password("alice"));
        var pool=Executors.newFixedThreadPool(2);
        try {
            var start=new CyclicBarrier(2);
            Callable<Integer> attempt=() -> {
                start.await(10,TimeUnit.SECONDS);
                return web.perform(postJson("mfa",answer(ref),null).secure(true))
                        .andReturn().getResponse().getStatus();
            };
            var first=pool.submit(attempt);
            var second=pool.submit(attempt);
            assertEquals(List.of(200,401),java.util.stream.Stream.of(first.get(20,TimeUnit.SECONDS),
                    second.get(20,TimeUnit.SECONDS)).sorted().toList());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void expiredExhaustedAndSignedOutPaymentsCannotPost() throws Exception {
        Cookie s=signIn("alice");
        String expired=payment(s,"11",UUID.randomUUID().toString());
        fixture.update("update strata_owner.security_challenges set expires_at=systimestamp-interval '1' second");
        send(postJson("transfers/confirm",answer(expired),s),401);
        String exhausted=payment(s,"12",UUID.randomUUID().toString());
        for(int i=0;i<3;i++) send(postJson("transfers/confirm",
                Map.of("reference",exhausted,"code",wrong(exhausted)),s),401);
        send(postJson("transfers/confirm",answer(exhausted),s),401);
        String beforeLogout=payment(s,"13",UUID.randomUUID().toString());
        send(postJson("logout",Map.of(),s),200);
        send(postJson("transfers/confirm",answer(beforeLogout),signIn("alice")),401);
    }

    @Test
    void disabledIdentityLosesBothSessionAndPendingChallenge() throws Exception {
        var session=signIn("charlie");
        var ref=login("charlie",password("charlie"));
        try {
            fixture.update("update strata_owner.actors set enabled='N' where actor_id=3");
            send(get("/api/me").cookie(session),401);
            send(postJson("mfa",answer(ref),null),401);
        } finally {
            fixture.update("update strata_owner.actors set enabled='Y' where actor_id=3");
        }
    }

    @Test
    void applicationCannotReadSecretsOrUseUnscopedLedger() {
        for(String sql:List.of("select * from strata_owner.security_users","select * from strata_owner.security_challenges",
                "select * from strata_owner.audit_logs","update strata_owner.role_grants set role_name='ADMIN' where 1=0",
                "begin strata_owner.bank_core.log_failure(21,'TRIAL',0,'DENIED'); end;")) {
            assertThrows(DataAccessException.class, () -> app.execute(sql));
        }
    }

    @Test
    void paymentRequiresCorrectSessionExactInstructionAndSingleUseCode() throws Exception {
        Cookie alice=signIn("alice"), bob=signIn("bob");
        String key=UUID.randomUUID().toString();
        var bad=Map.of("source",1002,"target",1003,"amount","0.001","key",key);
        send(postJson("transfers/challenge",bad,alice),400);
        send(postJson("transfers/challenge",Map.of("source",1002,"target",1003,"amount","1.00","key",key),bob),403);
        String ref=payment(alice,"25.50",key);
        assertTrue(inbox.read(ref+".msg").contains("25.50 from 1002 to 1003"));
        send(postJson("mfa",answer(ref),null),401);
        send(postJson("transfers/confirm",answer(ref),bob),401);
        send(postJson("transfers/confirm",Map.of("reference",ref,"code",otp(ref),"amount","30"),alice),400);
        send(postJson("transfers/confirm",Map.of("reference",ref,"code",wrong(ref)),alice),401);
        var result=body(send(postJson("transfers/confirm",answer(ref),alice),200)).get("journal").asLong();
        send(postJson("transfers/confirm",answer(ref),alice),401);
        var receipt=body(send(get("/api/receipts/"+result).cookie(alice),200));
        assertEquals(1002,receipt.get("debit").asLong());
        assertEquals(1003,receipt.get("credit").asLong());
        assertEquals(0,new java.math.BigDecimal("25.50").compareTo(receipt.get("amount").decimalValue()));
        String retry=payment(alice,"25.50",key);
        assertEquals(result,body(send(postJson("transfers/confirm",answer(retry),alice),200)).get("journal").asLong());
        String changed=payment(alice,"25.51",key);
        send(postJson("transfers/confirm",answer(changed),alice),409);
        send(postJson("transfers/confirm",answer(changed),alice),401);
    }

    @Test
    void insufficientFundsConsumeAuthorizationWithoutPosting() throws Exception {
        var alice=signIn("alice");
        String ref=payment(alice,"99000",UUID.randomUUID().toString());
        var outcome=body(send(postJson("transfers/confirm",answer(ref),alice),400));
        assertEquals("INSUFFICIENT",outcome.get("error").asText());
        send(postJson("transfers/confirm",answer(ref),alice),401);
    }

    @Test
    void concurrentConfirmationPostsOnlyOnce() throws Exception {
        var alice=signIn("alice");
        String ref=payment(alice,"12.34",UUID.randomUUID().toString());
        var responses=Executors.newFixedThreadPool(2);
        try {
            var start=new CyclicBarrier(2);
            Callable<Integer> confirm=() -> {
                start.await(10,TimeUnit.SECONDS);
                return web.perform(postJson("transfers/confirm",answer(ref),alice).secure(true))
                        .andReturn().getResponse().getStatus();
            };
            var first=responses.submit(confirm);
            var second=responses.submit(confirm);
            assertEquals(List.of(200,401),java.util.stream.Stream.of(first.get(20,TimeUnit.SECONDS),
                    second.get(20,TimeUnit.SECONDS)).sorted().toList());
        } finally {
            responses.shutdownNow();
        }
    }
}
