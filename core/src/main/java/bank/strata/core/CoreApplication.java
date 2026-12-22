package bank.strata.core;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class CoreApplication {
    public static void main(String[] args) throws Exception {
        if (args.length == 1 && args[0].equals("seed-simulation")) {
            SimulationInbox.seed();
            return;
        }
        if (args.length == 2 && args[0].equals("read-simulation")) {
            SimulationInbox.display(args[1]);
            return;
        }
        SpringApplication.run(CoreApplication.class, args);
    }
}
