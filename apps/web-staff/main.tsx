import { useState } from "react";
import { Panel, api } from "@strata/ui";
import { mount, form, useBank } from "../../packages/ui/banking";
import {
  Memberships,
  Accounts,
  History,
  Security,
  Orders,
  Money,
  Audit,
  Table,
  SelectAccount,
  csv,
} from "../../packages/ui/common";
import { paise, rupees, date, rate } from "@strata/shared-validation";
import type { Row } from "@strata/shared-types";
import { Controls, Health } from "./system";
import { Provision, Ledger, TradeReview } from "./admin";
const nav: Record<string, string[]> = {
  Employee: [
    "Work queue",
    "Customer search",
    "Register",
    "Counter",
    "Lifecycle",
    "Accounts",
    "Activity",
    "Security",
  ],
  Manager: [
    "Branch overview",
    "Approvals",
    "Accounts",
    "Directory",
    "Transactions",
    "Risk",
    "Reports",
    "Activity",
    "Security",
  ],
  Administrator: [
    "Control centre",
    "Access management",
    "General ledger",
    "Directory",
    "Branches",
    "Accounts",
    "Transactions",
    "Oversight",
    "Risk",
    "Configuration",
    "System health",
    "Activity",
    "Security",
  ],
};
function Queue() {
  const { d, run, tell } = useBank(),
    officer = d.me.role === "Employee",
    global = d.me.role === "Administrator";
  const rows = d.requests.filter(
    (r) => global || r.state === (officer ? "New" : "Verified"),
  );
  return (
    <Panel
      title={
        officer
          ? "KYC & service desk"
          : global
            ? "Application oversight"
            : "Manager decisions"
      }
    >
      <Table
        heads={["Ref", "Request", "Applicant", "Evidence & details", "Review"]}
        rows={rows.map((r) => {
          const actions = officer
            ? ["Contact", "Complaint", "Support", "Cheque book"].includes(
                r.kind,
              )
              ? ["Resolve"]
              : ["Verify", "Reject"]
            : ["Approve", "Reject"];
          const x = r.details;
          return [
            r.id,
            <>
              {r.kind}
              <small>{date(r.created_at)}</small>
            </>,
            x.name || "Account #" + x.account,
            <>
              {r.document}
              {x.attachment && !global && (
                <button
                  className="light"
                  onClick={async () => {
                    try {
                      const result = await api("evidence", { id: r.id });
                      const link = document.createElement("a");
                      link.href = result.file;
                      link.download =
                        "evidence-" +
                        r.id +
                        (result.file.startsWith("data:application/pdf")
                          ? ".pdf"
                          : ".txt");
                      link.click();
                    } catch (e) {
                      tell(
                        e instanceof Error ? e.message : "Document unavailable",
                      );
                    }
                  }}
                >
                  Download evidence
                </button>
              )}
              {r.assessment && (
                <>
                  <p>
                    <strong>{r.assessment}</strong> · monthly income{" "}
                    {rupees(x.income)} · obligations{" "}
                    {rupees(x.obligations || "0")}
                  </p>
                  {!officer && !global && (
                    <button
                      className="quiet"
                      onClick={() =>
                        run(
                          "reassess",
                          { id: r.id },
                          "Recheck loan affordability?",
                        )
                      }
                    >
                      Reassess
                    </button>
                  )}
                </>
              )}
              <small>
                {x.email} {x.message || x.note}{" "}
                {x.joint && "Joint holder #" + x.joint}{" "}
                {x.amount && rupees(x.amount)}{" "}
                {x.months && x.months + " months"}
              </small>
            </>,
            global ? (
              r.state
            ) : (
              <div className="actions">
                {actions.map((decision) => (
                  <button
                    className={decision === "Reject" ? "light" : ""}
                    key={decision}
                    onClick={() =>
                      run(
                        "review",
                        { id: r.id, decision },
                        decision + " " + r.kind + " #" + r.id + "?",
                      )
                    }
                  >
                    {decision}
                  </button>
                ))}
              </div>
            ),
          ];
        })}
      />
    </Panel>
  );
}
function Employees() {
  const { d, run } = useBank(),
    [q, set] = useState("");
  const admin = d.me.role === "Administrator";
  return (
    <Panel title="Directory">
      <input
        placeholder="Search name, account or login"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <Table
        heads={["ID", "Name", "Role", "Accounts / KYC", "Access"]}
        rows={d.directory
          .filter((u) =>
            [u.name, u.login, u.role, ...u.accounts]
              .join(" ")
              .toLowerCase()
              .includes(q.toLowerCase()),
          )
          .map((u) => [
            u.id,
            <>
              {u.name}
              <small>{u.login}</small>
            </>,
            admin && ["Manager", "Employee"].includes(u.role) ? (
              <form
                className="stack"
                onSubmit={(e) =>
                  run(
                    "staff_role",
                    { id: u.id, ...form(e) },
                    "Reassign " + u.name + "?",
                  )
                }
              >
                <select name="role" defaultValue={u.role}>
                  <option>Manager</option>
                  <option>Employee</option>
                </select>
                <select name="branch" defaultValue={u.branch}>
                  {d.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <button className="light">Assign</button>
              </form>
            ) : (
              u.role
            ),
            <>
              {u.accounts.join(", ")}
              <small>{u.kyc}</small>
            </>,
            u.login.startsWith("app.") &&
            !u.active &&
            d.me.role === "Manager" ? (
              <details>
                <summary>Activate</summary>
                <form
                  className="stack"
                  onSubmit={(e) =>
                    run(
                      "activate",
                      { id: u.id, ...form(e) },
                      "Set initial credentials for " + u.login + "?",
                    )
                  }
                >
                  <input
                    name="password"
                    placeholder="Password"
                    type="password"
                    minLength={12}
                    required
                  />
                  <input
                    name="newPin"
                    type="password"
                    placeholder="New PIN"
                    pattern="[0-9]{6}"
                    required
                  />
                  <button>Activate</button>
                </form>
              </details>
            ) : (admin || (d.me.role === "Manager" && u.role === "Employee")) &&
              u.id !== d.me.id ? (
              <button
                className="light"
                onClick={() =>
                  run(
                    "user",
                    { id: u.id, active: !u.active },
                    "Change access for " + u.login + "?",
                  )
                }
              >
                {u.active ? "Disable" : "Enable"}
              </button>
            ) : u.active ? (
              "Active"
            ) : (
              "Inactive"
            ),
          ])}
      />
    </Panel>
  );
}
function Register() {
  const [loan, choose] = useState(false);
  const { d, run } = useBank();
  return (
    <Panel title="Customer registration">
      <form
        className="stack"
        onSubmit={(e) =>
          run(
            "register",
            (() => {
              const f = form(e);
              return {
                ...f,
                branch: d.me.branch,
                ...(loan
                  ? {
                      amount: paise(f.amount),
                      income: paise(f.income),
                      obligations: paise(f.obligations),
                    }
                  : {}),
              };
            })(),
            "Submit customer for verification?",
          )
        }
      >
        <div className="pair">
          <label>
            Full name
            <input name="name" required minLength={3} />
          </label>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Product
            <select
              name="product"
              onChange={(e) => choose(e.target.value === "Personal loan")}
            >
              {[
                "Savings",
                "Current",
                "Joint",
                "Personal loan",
                "Complaint",
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Second customer ID for joint accounts
            <input name="joint" pattern="[0-9]*" />
          </label>
        </div>
        {loan && (
          <div className="pair">
            <Money />
            <Money name="income" label="Monthly income (₹)" />
            <Money
              name="obligations"
              label="Monthly obligations (₹)"
              value="0"
            />
            <label>
              Months
              <input name="months" type="number" min={1} max={120} required />
            </label>
          </div>
        )}
        <label>
          Notes
          <textarea name="message" />
        </label>
        <button>Register</button>
      </form>
    </Panel>
  );
}
function Counter({ cash = false }: { cash?: boolean }) {
  const { run } = useBank();
  return (
    <Panel title={cash ? "Counter transaction" : "Account change request"}>
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e);
          run(
            cash ? "cash" : "lifecycle",
            cash ? { ...f, amount: paise(f.amount) } : f,
            f.kind +
              " · account #" +
              f.account +
              (cash ? " · " + rupees(paise(f.amount)) : "") +
              "?",
          );
        }}
      >
        <SelectAccount all />
        <label>
          Operation
          <select name="kind">
            {(cash
              ? ["Cash deposit", "Withdrawal"]
              : ["Freeze", "Unfreeze", "Close"]
            ).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        {cash && <Money />}
        <label>
          Reason or voucher reference
          <input name="note" maxLength={100} required />
        </label>
        <button>Review operation</button>
      </form>
    </Panel>
  );
}
function Risk() {
  const { d, run } = useBank();
  return (
    <Panel title="Fraud investigations">
      <Table
        heads={["Alert", "Transaction", "Reason", "History", "Update"]}
        rows={d.alerts.map((x) => [
          x.id,
          x.ref,
          <>
            {x.reason}
            <small>Risk score {x.score}/100</small>
          </>,
          <>
            {x.state}
            <small>{x.notes.join(" · ")}</small>
          </>,
          <form
            className="stack"
            onSubmit={(e) =>
              run(
                "case",
                { ...form(e), id: x.id },
                "Record case note for #" + x.id + "?",
              )
            }
          >
            <select name="kind">
              <option>Investigating</option>
              <option>Resolved</option>
            </select>
            <input
              required
              name="note"
              placeholder="Investigation note"
              minLength={5}
            />
            <button>Record</button>
          </form>,
        ])}
      />
    </Panel>
  );
}
function Metrics() {
  const { d } = useBank();
  return (
    <div className="three metrics">
      {[
        ["Banking accounts", d.accounts.length],
        [
          "Applications in review",
          d.requests.filter((r) => ["Verified", "New"].includes(r.state))
            .length,
        ],
        [
          "Open risk alerts",
          d.alerts.filter((a) => a.state !== "Resolved").length,
        ],
      ].map(([label, n]) => (
        <div className="panel" key={label}>
          <p>{label}</p>
          <h1>{n}</h1>
        </div>
      ))}
    </div>
  );
}
function Branch() {
  const { d } = useBank();
  const rows = ["Savings", "Current", "Joint", "Fixed", "Recurring"].map(
    (kind) => {
      const list = d.accounts.filter((a) => a.kind === kind);
      return [
        kind,
        String(list.length),
        rupees(list.reduce((s, a) => s + BigInt(a.balance), 0n)),
      ];
    },
  );
  const heads = ["Product", "Accounts", "Deposits"];
  return (
    <Panel
      title="Branch deposits"
      action={
        <button onClick={() => csv("Branch", [heads, ...rows])}>
          Export CSV
        </button>
      }
    >
      <Table heads={heads} rows={rows} />
    </Panel>
  );
}
function Monitoring() {
  const { d, run } = useBank();
  return (
    <div className="stack">
      <History />
      {d.me.role === "Administrator" && (
        <Panel title="Post a linked reversal">
          <form
            className="stack"
            onSubmit={(e) => {
              const b = form(e);
              run("reverse", b, "Reverse " + b.ref + "?");
            }}
          >
            <input
              name="ref"
              placeholder="Original transaction reference"
              required
            />
            <input
              name="note"
              placeholder="Reason for correction"
              minLength={5}
              required
            />
            <button>Review reversal</button>
          </form>
        </Panel>
      )}
    </div>
  );
}
mount({
  portal: "staff",
  menu: (d) => nav[d.me.role],
  page: (p) =>
    ({
      "work-queue": (
        <div className="stack">
          <Queue />
          <Audit />
        </div>
      ),
      "customer-search": <Employees />,
      register: <Register />,
      counter: <Counter cash />,
      lifecycle: <Counter />,
      "branch-overview": (
        <div className="stack">
          <Metrics />
          <Branch />
          <Queue />
        </div>
      ),
      approvals: (
        <div className="stack">
          <Queue />
          <Orders manager />
          <TradeReview />
        </div>
      ),
      reports: <Branch />,
      "control-centre": (
        <div className="stack">
          <Metrics />
          <Health />
          <Audit />
        </div>
      ),
      oversight: (
        <div className="stack">
          <Queue />
          <Orders />
          <TradeReview />
        </div>
      ),
      configuration: <Controls />,
      branches: <Controls branch />,
      "system-health": (
        <div className="stack">
          <Health />
          <Ledger />
        </div>
      ),
      "access-management": <Provision />,
      "general-ledger": <Ledger />,
      accounts: <Accounts />,
      transactions: <Monitoring />,
      directory: (
        <div className="stack">
          <Employees />
          <Memberships />
        </div>
      ),
      activity: <Audit />,
      risk: <Risk />,
      security: <Security />,
    })[p],
});
