package bank.strata.core;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/** Out-of-band delivery only. The inbox is never a static resource or an HTTP endpoint. */
final class SimulationInbox {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Path directory;

    SimulationInbox(Path root) {
        if (!root.isAbsolute() || !Files.isDirectory(root) || Files.isSymbolicLink(root)) {
            throw new IllegalStateException("An absolute private simulation inbox is required");
        }
        directory = root;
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
        try {
            Files.writeString(directory.resolve(ref + ".txt"),
                    "STRATA BANK SIMULATION\n" + purpose + "\nCode " + code + "\nValid for 3 minutes.\n",
                    StandardOpenOption.CREATE_NEW);
        } catch (IOException ex) {
            throw new IllegalStateException("Simulation inbox unavailable");
        }
    }

    // Offline bootstrap. Only the disposable database installer reads the SQL file.
    static void seed() throws IOException {
        Path root = Path.of(System.getenv("STRATA_INBOX"));
        var encoder = new BCryptPasswordEncoder(11);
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
            Files.writeString(root.resolve(entry.getValue() + ".password"), password, StandardOpenOption.CREATE_NEW);
            sql.append("insert into security_users(actor_id,login_name,password_hash) values (")
                    .append(entry.getKey()).append(",'").append(entry.getValue()).append("','")
                    .append(hash).append("');\n");
        }
        sql.append("commit;\nexit success\n");
        Files.writeString(root.resolve("users.sql"), sql, StandardOpenOption.CREATE_NEW);
    }
}
