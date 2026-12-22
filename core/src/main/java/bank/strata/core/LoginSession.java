package bank.strata.core;

import com.fasterxml.jackson.annotation.JsonIgnore;

record LoginSession(long actor, String username, String role, @JsonIgnore String digest) {
    @Override public String toString() { return "Simulation principal " + actor; }
}
