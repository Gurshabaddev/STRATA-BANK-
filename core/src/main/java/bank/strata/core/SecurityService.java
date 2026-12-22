package bank.strata.core;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.sql.Types;
import java.util.HexFormat;
import java.util.Locale;
import java.util.function.Supplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@ConditionalOnWebApplication
final class SecurityService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final SimulationInbox inbox;
    private final SecretKeySpec secret;
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(11);
    private final String dummy = passwords.encode(SimulationInbox.token());

    SecurityService(JdbcTemplate jdbc, PlatformTransactionManager manager,
                    @Value("${STRATA_INBOX}") String path, @Value("${STRATA_OTP_KEY}") String key) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        this.inbox = new SimulationInbox(Path.of(path));
        if (!key.matches("[0-9a-fA-F]{64}")) throw new IllegalStateException("Missing simulation OTP key");
        this.secret = new SecretKeySpec(HexFormat.of().parseHex(key), "HmacSHA256");
    }

    static String digest(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) return null;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (GeneralSecurityException ex) { throw new IllegalStateException(ex); }
    }

    private String tag(String purpose, String reference, String code) {
        if (digest(reference) == null || code == null || !code.matches("[0-9]{6}")) return null;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(secret);
            return HexFormat.of().formatHex(mac.doFinal(
                    (purpose + "|" + reference + "|" + code).getBytes(StandardCharsets.US_ASCII)));
        } catch (GeneralSecurityException ex) { throw new IllegalStateException(ex); }
    }

    // The statement is a constant chosen by the service. Only bind variables contain user input.
    private String call(String statement, Object... args) {
        return jdbc.execute((ConnectionCallback<String>) connection -> {
            try (var query = connection.prepareCall("begin " + statement + "; end;")) {
                query.setQueryTimeout(30);
                for (int i=0; i<args.length; i++) {
                    if (args[i] == null) query.setNull(i+1,Types.VARCHAR);
                    else query.setObject(i+1,args[i]);
                }
                query.registerOutParameter(args.length+1,Types.VARCHAR);
                query.execute();
                return query.getString(args.length+1);
            }
        });
    }

    void audit(String session, String event, String reason) {
        jdbc.update("begin strata_owner.bank_gate.web_event(?,?,?); end;", session, event, reason);
    }

    LoginSession identify(String session) {
        String result = tx.execute(s -> call("strata_owner.bank_gate.session_info(?,?)", session));
        if (result == null) return null;
        String[] parts = result.split(":");
        return new LoginSession(Long.parseLong(parts[0]), parts[1], parts[2], session);
    }

    private String verified(String login, String password) {
        String hash = jdbc.queryForObject("select strata_owner.bank_gate.verifier(?) from dual", String.class, login);
        boolean valid = validPassword(password);
        boolean matches = passwords.matches(valid ? password : "invalid", hash == null ? dummy : hash);
        return valid && matches ? hash : null;
    }

    static boolean validPassword(String value) {
        return value != null && value.codePointCount(0,value.length()) >= 12
                && value.getBytes(StandardCharsets.UTF_8).length <= 72 && !value.isBlank() && value.indexOf(0)<0;
    }

    private String issue(String ref, String code, String description, Supplier<String> authorize) {
        String status = tx.execute(s -> {
            String result = authorize.get();
            if ("OK".equals(result)) inbox.deliver(ref, code, description);
            return result;
        });
        requireOk(status);
        return ref;
    }

    private static void requireOk(String status) {
        if (!"OK".equals(status)) throw new BankException(status == null ? "DENIED" : status);
    }

    String login(String username, String password) {
        String name = username == null ? "" : username.strip().toLowerCase(Locale.ROOT);
        String login = name.matches("[a-z][a-z0-9_]{1,31}") ? name : "?";
        String proof = verified(login, password);
        String ref = SimulationInbox.token(), code = SimulationInbox.code();
        return issue(ref,code,"Sign in as " + login, () ->
                call("strata_owner.bank_gate.begin_login(?,?,?,?,?)",
                        login,proof,digest(ref),tag("LOGIN",ref,code)));
    }

    String verifyLogin(String ref, String code) {
        String token = SimulationInbox.token();
        requireOk(tx.execute(s -> call("strata_owner.bank_gate.confirm_code(?,?,?,?,?)",
                "LOGIN",digest(ref),tag("LOGIN",ref,code),digest(token))));
        return token;
    }

    String payment(LoginSession user, long from, long to, BigDecimal amount, String key) {
        BigDecimal exact;
        try {
            exact = Money.posting(amount);
            if (from<=0 || to<=0 || from==to || key==null || !key.matches("[A-Za-z0-9_.:-]{1,80}"))
                throw new BankException("INVALID_PAYMENT");
        } catch (BankException ex) {
            audit(user.digest(),"TRANSFER_OTP","INVALID");
            throw ex;
        }
        String ref = SimulationInbox.token(), code = SimulationInbox.code();
        return issue(ref,code,"Transfer INR " + exact.toPlainString() + " from " + from + " to " + to,
                () -> call("strata_owner.bank_gate.begin_payment(?,?,?,?,?,?,?,?)",
                        user.digest(),from,to,exact,key,digest(ref),tag("TRANSFER",ref,code)));
    }

    long confirmPayment(LoginSession user, String ref, String code) {
        String result = tx.execute(s -> call("strata_owner.bank_gate.confirm_code(?,?,?,?,?)",
                "TRANSFER",digest(ref),tag("TRANSFER",ref,code),user.digest()));
        if (result == null || !result.matches("[0-9]+")) throw new BankException(result==null ? "DENIED" : result);
        return Long.parseLong(result);
    }

    void logout(LoginSession user) {
        requireOk(tx.execute(s -> call("strata_owner.bank_gate.sign_out(?,?)",user.digest())));
    }

    void changePassword(LoginSession user,String oldPassword,String next) {
        if (!validPassword(next) || next.equals(oldPassword)) {
            audit(user.digest(),"PASSWORD","INVALID");
            throw new BankException("INVALID_PASSWORD");
        }
        String proof = verified(user.username(),oldPassword);
        String hash = passwords.encode(next);
        requireOk(tx.execute(s -> call("strata_owner.bank_gate.change_password(?,?,?,?)",user.digest(),proof,hash)));
    }
}
