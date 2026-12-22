package bank.strata.core;

import com.eatthepath.otp.TimeBasedOneTimePasswordGenerator;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.SecureRandom;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

/** Out-of-band delivery only. The inbox is never a static resource or an HTTP endpoint. */
final class SimulationInbox {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Path directory;
    private final SecretKeySpec encryptionKey;

    SimulationInbox(Path root, byte[] key) {
        if (!root.isAbsolute() || !Files.isDirectory(root) || Files.isSymbolicLink(root)) {
            throw new IllegalStateException("An absolute private simulation inbox is required");
        }
        directory = root;
        encryptionKey = new SecretKeySpec(key, "AES");
    }

    static Argon2PasswordEncoder encoder() {
        return new Argon2PasswordEncoder(16,32,1,19456,2);
    }

    static SimulationInbox local() {
        return new SimulationInbox(Path.of(System.getenv("STRATA_INBOX")),
                HexFormat.of().parseHex(System.getenv("STRATA_DELIVERY_KEY")));
    }

    // Separate a private local delivery key from the server-side OTP verification key.
    private void write(String file, String text) {
        try {
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,encryptionKey);
            cipher.updateAAD(file.getBytes(StandardCharsets.UTF_8));
            byte[] encrypted = cipher.doFinal(text.getBytes(StandardCharsets.UTF_8));
            Files.write(directory.resolve(file),ByteBuffer.allocate(12+encrypted.length)
                    .put(cipher.getIV()).put(encrypted).array(),StandardOpenOption.CREATE_NEW);
        } catch (IOException | GeneralSecurityException ex) {
            throw new IllegalStateException("Simulation inbox unavailable");
        }
    }

    String read(String file) {
        if (!file.matches("[a-z0-9_]{2,32}\\.password|[A-Za-z0-9_-]{43}\\.msg|admin\\.totp"))
            throw new IllegalArgumentException("Invalid simulation message name");
        try {
            byte[] bytes = Files.readAllBytes(directory.resolve(file));
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,encryptionKey,new GCMParameterSpec(128,bytes,0,12));
            cipher.updateAAD(file.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8);
        } catch (IOException | GeneralSecurityException ex) {
            throw new IllegalStateException("Cannot open simulation message");
        }
    }

    String authenticator(long step) {
        try {
            var generator = new TimeBasedOneTimePasswordGenerator(Duration.ofSeconds(30),6,"HmacSHA256");
            var key = new SecretKeySpec(Base64.getUrlDecoder().decode(read("admin.totp")),"HmacSHA256");
            return generator.generateOneTimePasswordString(key,Instant.ofEpochSecond(step*30),Locale.ROOT);
        } catch (GeneralSecurityException ex) { throw new IllegalStateException(ex); }
    }

    static void display(String file) {
        var inbox = local();
        if (file.equals("admin.totp")) {
            System.out.println(inbox.authenticator(Instant.now().getEpochSecond()/30));
        } else {
            System.out.println(inbox.read(file));
        }
    }

    static String token() {
        var bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String code() {
        return String.format(Locale.ROOT, "%06d", RANDOM.nextInt(1_000_000));
    }

    void deliver(String ref, String code, String purpose) {
        if (!ref.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException("Invalid reference");
        write(ref + ".msg", "STRATA BANK SIMULATION\n" + purpose + "\nCode " + code + "\nValid for 3 minutes.\n");
    }

    // Offline bootstrap. Only the disposable database installer reads the SQL file.
    static void seed() throws IOException {
        Path root = Path.of(System.getenv("STRATA_INBOX"));
        var encoder = encoder();
        var inbox = local();
        inbox.write("admin.totp",token());
        var users = Map.ofEntries(
                Map.entry(1,"alice"), Map.entry(2,"bob"), Map.entry(3,"charlie"),
                Map.entry(10,"teller"), Map.entry(11,"manager"), Map.entry(12,"manager2"),
                Map.entry(13,"south_teller"), Map.entry(14,"south_manager"),
                Map.entry(20,"auditor"), Map.entry(21,"admin"), Map.entry(30,"initiator"),
                Map.entry(31,"accountant"), Map.entry(32,"approver"), Map.entry(33,"finance"),
                Map.entry(34,"owner"), Map.entry(35,"reader"), Map.entry(36,"system"),
                Map.entry(37,"guest"), Map.entry(38,"disabled"), Map.entry(39,"unassigned"));
        var sql = new StringBuilder("whenever sqlerror exit failure rollback\n"
                + "set echo off verify off define off\nalter session set container=XEPDB1;\n"
                + "alter session set current_schema=strata_owner;\n");
        for (var entry : users.entrySet()) {
            String password = token().substring(0, 22);
            String hash = encoder.encode(password);
            inbox.write(entry.getValue() + ".password", password);
            sql.append("insert into security_users(actor_id,login_name,password_hash) values (")
                    .append(entry.getKey()).append(",'").append(entry.getValue()).append("','")
                    .append(hash).append("');\n");
        }
        sql.append("commit;\nexit success\n");
        Files.writeString(root.resolve("users.sql"), sql, StandardOpenOption.CREATE_NEW);
    }
}
