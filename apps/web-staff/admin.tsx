import { useState } from "react";
import { Panel } from "@strata/ui";
import { useBank, form } from "../../packages/ui/banking";
import { Table, csv } from "../../packages/ui/common";
import { rupees } from "@strata/shared-validation";
const companyRoles = [
  "Accountant",
  "Finance Manager",
  "Initiator",
  "Approver",
  "Auditor",
  "Read-only",
];
export function Provision() {
  const { d, run } = useBank(),
    [role, set] = useState("Employee");
  const staff = ["Employee", "Manager"].includes(role);
  const company = (
    <label>
      Organisation
      <select name="company" required>
        {d.companies.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
  const member = (
    <label>
      Existing corporate user
      <select name="id" required>
        {d.directory
          .filter((u) => [...companyRoles, "Owner"].includes(u.role))
          .map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} · {u.login}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <div className="stack">
      <div className="pair">
        <Panel title="Provision a user">
          <form
            className="stack"
            onSubmit={(e) => {
              const el = e.currentTarget,
                f = form(e);
              run(
                "provision",
                f,
                "Create " + f.login + " as " + role + "?",
                () => {
                  el.reset();
                  set("Employee");
                },
              );
            }}
          >
            <label>
              Role
              <select
                name="role"
                value={role}
                onChange={(e) => set(e.target.value)}
              >
                {["Employee", "Manager", "Owner", ...companyRoles].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {role === "Owner" && (
              <label>
                New company legal name
                <input name="legal" required minLength={3} />
              </label>
            )}
            {staff || role === "Owner" ? (
              <label>
                Branch
                <select name="branch">
                  {d.branches.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              company
            )}
            <label>
              Name
              <input name="name" minLength={2} required />
            </label>
            <label>
              Login ID
              <input name="login" pattern="[a-z][a-z0-9_]{3,35}" required />
            </label>
            <label>
              Initial password
              <input
                type="password"
                name="password"
                minLength={12}
                autoComplete="new-password"
                required
              />
            </label>
            <label>
              Initial six-digit PIN
              <input
                type="password"
                inputMode="numeric"
                name="newPin"
                pattern="[0-9]{6}"
                required
              />
            </label>
            <button>Create user</button>
          </form>
        </Panel>
        <div className="stack">
          <Panel title="Organisation membership">
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                run(
                  f.kind === "Remove" ? "leave" : "join",
                  f,
                  "Update company membership?",
                );
              }}
            >
              {member}
              {company}
              <label>
                Grant or remove
                <select name="kind">
                  {[...companyRoles, "Remove"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <button>Review membership</button>
            </form>
          </Panel>
          <Panel title="Individual restrictions">
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                run(
                  "restrict",
                  { ...f, deny: true },
                  "Restrict " + f.kind + " and revoke active sessions?",
                );
              }}
            >
              <label>
                Identity
                <select name="id">
                  {d.directory
                    .filter((u) => u.role !== "Administrator")
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} · {u.login}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Restrict operation
                <select name="kind">
                  {[
                    "pay",
                    "cash",
                    "check",
                    "review",
                    "register",
                    "lifecycle",
                    "deposit",
                    "card",
                    "purchase",
                    "beneficiaries",
                    "api_key",
                    "trade",
                    "policy",
                    "assign",
                    "import",
                    "quote",
                    "book",
                    "request",
                    "template",
                    "profile",
                  ].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <button>Restrict access</button>
            </form>
            <Table
              heads={["Login", "Denied", "Action"]}
              rows={d.restrictions.map((x) => [
                d.directory.find((u) => u.id === x.actor)?.login,
                x.operation,
                <button
                  className="light"
                  onClick={() =>
                    run(
                      "restrict",
                      { id: x.actor, kind: x.operation, deny: false },
                      "Restore role defaults?",
                    )
                  }
                >
                  Restore
                </button>,
              ])}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
export function TradeReview() {
  const { d, run } = useBank();
  return (
    <Panel title="Trade applications">
      <Table
        heads={["Organisation", "Request", "Amount", "Expiry", "Decision"]}
        rows={d.trade.map((x) => [
          x.company,
          x.kind + " · " + x.reference,
          rupees(x.amount),
          x.expires,
          x.status === "Pending" && d.me.role === "Manager" ? (
            <div className="actions">
              {["Approved", "Rejected"].map((decision) => (
                <button
                  key={decision}
                  onClick={() =>
                    run(
                      "trade_review",
                      { id: x.id, decision },
                      "Mark #" + x.id + " " + decision + "?",
                    )
                  }
                >
                  {decision === "Approved" ? "Approve" : "Reject"}
                </button>
              ))}
            </div>
          ) : (
            x.status
          ),
        ])}
      />
    </Panel>
  );
}
export function Ledger() {
  const { d } = useBank(),
    heads = ["Account", "Category", "Debit", "Credit"];
  const rows = d.trial.map((x) => [
    x.code + " · " + x.label,
    x.category,
    rupees(x.debit),
    rupees(x.credit),
  ]);
  rows.push([
    "Total",
    "",
    ...["debit", "credit"].map((k) =>
      rupees(d.trial.reduce((a, t) => a + BigInt(t[k]), 0n)),
    ),
  ]);
  return (
    <div className="stack">
      <Panel title="Scheduler & delivery">
        <div className="three">
          <div>
            <small>Worker</small>
            <h3>{d.worker.ok ? "Running" : "Heartbeat overdue"}</h3>
            {d.worker.last && new Date(d.worker.last).toLocaleString("en-IN")}
          </div>
          <div>
            <small>Notifications queued</small>
            <h3>{d.worker.pending}</h3>
          </div>
          <div>
            <small>Overdue instalments</small>
            <h3>{d.worker.arrears}</h3>
          </div>
        </div>
      </Panel>
      <Panel
        title="Trial balance"
        action={
          <button onClick={() => csv("Trial balance", [heads, ...rows])}>
            Export CSV
          </button>
        }
      >
        <Table heads={heads} rows={rows} />
      </Panel>
    </div>
  );
}
