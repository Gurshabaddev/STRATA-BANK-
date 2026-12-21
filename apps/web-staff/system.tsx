import { Panel } from "@strata/ui";
import { form, useBank } from "../../packages/ui/banking";
import { Money, Table } from "../../packages/ui/common";
import { paise, rupees, rate } from "@strata/shared-validation";
export function Health() {
  const { d } = useBank();
  return (
    <Panel title="System status">
      <div className="three">
        <div>
          <small>PostgreSQL · {d.health.database}</small>
          <h3>{d.health.unbalanced} unbalanced journals</h3>
        </div>
        <div>
          <small>API / Redis</small>
          <h3>Connected</h3>
        </div>
        <div>
          <small>Last recorded backup</small>
          <h3>
            {d.health.backup
              ? new Date(d.health.backup).toLocaleString("en-IN")
              : "No backup recorded"}
          </h3>
        </div>
      </div>
    </Panel>
  );
}
export function Controls({ branch = false }: { branch?: boolean }) {
  const { d, run } = useBank();
  if (branch)
    return (
      <Panel title="Branches">
        <Table
          heads={["Office", "City", "IFSC"]}
          rows={d.branches.map((b) => [b.name, b.city, b.code])}
        />
        <form
          className="stack"
          onSubmit={(e) => run("branch", form(e), "Add branch?")}
        >
          <div className="three">
            <input placeholder="Branch" name="note" required />
            <input placeholder="City" name="city" required />
            <input placeholder="IFSC" name="code" required />
          </div>
          <button>Add branch</button>
        </form>
      </Panel>
    );
  return (
    <div className="pair">
      <Panel title="Interest rates">
        <form
          className="stack"
          onSubmit={(e) =>
            run("rate", form(e), "Change rate for new contracts?")
          }
        >
          <select name="kind">
            {d.rates.map((x) => (
              <option key={x.kind} value={x.kind}>
                {x.kind} · {rate(x.bps)}
              </option>
            ))}
          </select>
          <label>
            New rate in basis points
            <input name="id" type="number" min={0} max={5000} required />
          </label>
          <button>Update interest</button>
        </form>
      </Panel>
      <Panel title="Transaction limits">
        <form
          className="stack"
          onSubmit={(e) => {
            const f = form(e);
            run(
              "limit",
              { ...f, amount: paise(f.amount), daily: paise(f.daily) },
              "Change limits?",
            );
          }}
        >
          <select name="kind">
            {d.limits.map((x) => (
              <option key={x.kind} value={x.kind}>
                {x.kind} · {rupees(x.per_payment)} each / {rupees(x.daily)}{" "}
                daily
              </option>
            ))}
          </select>
          <Money label="Per payment (₹)" />
          <Money label="Daily (₹)" name="daily" />
          <button>Update limits</button>
        </form>
      </Panel>
      <Panel title="Security & notifications">
        <form
          className="stack"
          onSubmit={(e) => {
            const f = form(e);
            run(
              "config",
              { id: f.id, alerts: f.alerts === "on" },
              "Save system settings?",
            );
          }}
        >
          <label>
            Idle timeout in minutes
            <input
              name="id"
              type="number"
              defaultValue={d.settings.idle_minutes}
              min={5}
              max={60}
              required
            />
          </label>
          <label className="check">
            <input
              name="alerts"
              type="checkbox"
              defaultChecked={d.settings.alerts}
            />{" "}
            Notify account holders of postings
          </label>
          <button>Save settings</button>
        </form>
      </Panel>
      <Panel title="Role permissions">
        <Table
          heads={["Role", "Permission"]}
          rows={d.permissions.map((x) => [x.role, x.permission])}
        />
      </Panel>
    </div>
  );
}
