import { useState } from "react";
import { Panel, api } from "@strata/ui";
import { mount, useBank, form } from "../../packages/ui/banking";
import {
  Memberships,
  Accounts,
  Summary,
  History,
  Request,
  Security,
  Orders,
  Audit,
  Money,
  Table,
  csv,
} from "../../packages/ui/common";
import { Payments, Beneficiaries, Upload } from "../../packages/ui/payments";
import { paise, rupees } from "@strata/shared-validation";
function Treasury() {
  const { d, org, run } = useBank(),
    company = d.organisations.find((o) => o.id === org);
  return (
    <div className="stack">
      <div className="pair">
        <Summary />
        <Panel title="Payment authority">
          <p>
            {company?.name} · {d.me.role}
          </p>
          <div className="row">
            <b>Approvals required</b>
            {company?.required}
          </div>
          <div className="row">
            <b>Pending payments</b>
            {d.orders.filter((x) => x.state === "Pending").length}
          </div>
          {d.rights.includes("policy") && (
            <form
              className="actions"
              onSubmit={(e) =>
                run(
                  "policy",
                  { id: form(e).votes },
                  "Change future payment approvals?",
                )
              }
            >
              <select name="votes" defaultValue={company?.required}>
                {[1, 2, 3].map((i) => (
                  <option key={i} value={i}>
                    {i} approvals
                  </option>
                ))}
              </select>
              <button>Update policy</button>
            </form>
          )}
        </Panel>
      </div>
      <Orders />
      <Memberships />
      <History short />
    </div>
  );
}
function Reports() {
  const { d } = useBank();
  const rows = d.accounts.map((a) => {
    const totals = d.totals.find((x) => x.id === a.id);
    if (!totals) return [a.number, "—", "—", rupees(a.balance), "Unavailable"];
    const credits = BigInt(totals.credits),
      debits = BigInt(totals.debits);
    return [
      a.number,
      rupees(credits),
      rupees(debits),
      rupees(a.balance),
      credits - debits === BigInt(a.balance) ? "Matched" : "Review history",
    ];
  });
  const heads = [
    "Account",
    "Collections",
    "Payments",
    "Cash position",
    "Reconciliation",
  ];
  return (
    <div className="stack">
      <Panel
        title="Cash management"
        action={
          <button onClick={() => csv("Cash report", [heads, ...rows])}>
            Export report
          </button>
        }
      >
        <Table heads={heads} rows={rows} />
      </Panel>
      <Reconcile />
      <History credits />
    </div>
  );
}
function Reconcile() {
  const { d, run, tell } = useBank();
  return (
    <Panel title="Statement reconciliation">
      {["Owner", "Accountant", "Finance Manager"].includes(d.me.role) && (
        <form
          className="stack"
          onSubmit={(e) => {
            try {
              const lines = form(e)
                .statement.trim()
                .split("\n")
                .map((line) => {
                  const [ref, amount] = line.split(",").map((x) => x.trim());
                  if (!amount || !ref)
                    throw Error("Use reference, signed amount for each row.");
                  return {
                    ref,
                    amount: amount.startsWith("-")
                      ? "-" + paise(amount.slice(1))
                      : paise(amount),
                  };
                });
              run(
                "import",
                { lines },
                "Compare " + lines.length + " statement lines?",
              );
            } catch (err) {
              tell(err instanceof Error ? err.message : "Invalid statement");
            }
          }}
        >
          <label>
            Reference, signed amount in rupees
            <textarea name="statement" placeholder="ST…, -150.00" required />
          </label>
          <Upload name="statement" />
          <button>Compare with ledger</button>
        </form>
      )}
      <Table
        heads={["Reference", "Statement", "Ledger", "Result"]}
        rows={d.imports.map((i) => [
          i.ref,
          rupees(i.expected),
          i.actual === null ? "—" : rupees(i.actual),
          i.actual === null
            ? "Missing"
            : i.actual === i.expected
              ? "Matched"
              : "Amount differs",
        ])}
      />
    </Panel>
  );
}
function Trade() {
  const { d, run } = useBank(),
    can = d.rights.includes("make");
  return (
    <div className="stack">
      <Panel title="FX dealing · simulation">
        <p>
          Quotes expire after 15 minutes. A second authorised user can accept a
          quote. No currency moves.
        </p>
        {can && (
          <form
            className="stack"
            onSubmit={(e) => {
              const f = form(e);
              run(
                "quote",
                { kind: f.kind, amount: paise(f.amount) },
                "Request " + f.kind + " " + f.amount + " quote?",
              );
            }}
          >
            <div className="pair">
              <label>
                Currency
                <select name="kind">
                  <option>USD</option>
                  <option>EUR</option>
                  <option>GBP</option>
                </select>
              </label>
              <Money label="Foreign amount" />
            </div>
            <button>Request quote</button>
          </form>
        )}
        <Table
          heads={["Currency", "Amount", "INR rate", "INR value", "Status"]}
          rows={d.quotes.map((x) => [
            x.currency,
            rupees(x.units).slice(1),
            rupees(String(x.rate)),
            rupees(x.paise),
            x.accepted_by ? (
              "Accepted"
            ) : !x.valid ? (
              "Expired"
            ) : d.rights.includes("check") && x.maker !== d.me.id ? (
              <button
                onClick={() =>
                  run(
                    "book",
                    { id: x.id },
                    "Accept quote for " + rupees(x.paise) + "?",
                  )
                }
              >
                Accept
              </button>
            ) : (
              "Pending"
            ),
          ])}
        />
      </Panel>
      <Panel title="Trade finance">
        {can && (
          <form
            className="stack"
            onSubmit={(e) => {
              const f = form(e);
              run(
                "trade",
                { ...f, amount: paise(f.amount) },
                "Request " + f.kind + " for " + rupees(paise(f.amount)) + "?",
              );
            }}
          >
            <div className="pair">
              <label>
                Instrument
                <select name="kind">
                  <option>Letter of credit</option>
                  <option>Bank guarantee</option>
                </select>
              </label>
              <Money />
              <label>
                Invoice reference
                <input name="note" required minLength={3} />
              </label>
              <label>
                Expiry
                <input name="expires" type="date" required />
              </label>
            </div>
            <button>Send for branch review</button>
          </form>
        )}
        <Table
          heads={["Instrument", "Invoice", "Amount", "Expiry", "Status"]}
          rows={d.trade.map((x) => [
            x.kind,
            x.reference,
            rupees(x.amount),
            x.expires,
            x.status,
          ])}
        />
      </Panel>
    </div>
  );
}
function Access() {
  const { d, org, run, reload, tell } = useBank(),
    [key, set] = useState("");
  return (
    <Panel title="Read-only treasury API">
      <p>
        GET /api/feed · Send an Authorization header with Bearer and your key.
        The response includes current accounts and balances in integer paise for
        one organisation. Keys expire after 90 days.
      </p>
      {d.me.role === "Owner" ? (
        <>
          <form
            className="stack"
            onSubmit={async (e) => {
              const el = e.currentTarget,
                f = form(e);
              try {
                const r = await api("issue-key", { org, ...f });
                set(r.key);
                el.reset();
                await reload();
              } catch (err) {
                tell(
                  err instanceof Error ? err.message : "Unable to issue key",
                );
              }
            }}
          >
            <div className="pair">
              <label>
                Integration name
                <input name="label" required minLength={2} maxLength={50} />
              </label>
              <label>
                Transaction PIN
                <input type="password" required name="pin" pattern="[0-9]{6}" />
              </label>
            </div>
            <button>Issue scoped key</button>
          </form>
          {key && (
            <div className="warn stack">
              <strong>
                Save this key privately. It will only appear once.
              </strong>
              <code>{key}</code>
              <button onClick={() => set("")}>Dismiss</button>
            </div>
          )}
          <Table
            heads={["Integration", "Expires", "Status"]}
            rows={d.keys.map((x) => [
              x.label,
              new Date(x.expires).toLocaleDateString("en-IN"),
              x.revoked ? (
                "Revoked"
              ) : (
                <button
                  onClick={() =>
                    run(
                      "key_revoke",
                      { id: x.id },
                      "Revoke " + x.label + "?",
                      () => set(""),
                    )
                  }
                >
                  Revoke
                </button>
              ),
            ])}
          />
        </>
      ) : (
        <p>Only the company owner can issue a scoped key.</p>
      )}
    </Panel>
  );
}
mount({
  portal: "business",
  menu: () => [
    "Treasury",
    "Accounts",
    "Payments",
    "Beneficiaries",
    "Approvals",
    "Cash management",
    "Statements",
    "Business loans",
    "Trade and forex",
    "API access",
    "Services",
    "Audit",
    "Security",
  ],
  page: (p) =>
    ({
      treasury: <Treasury />,
      accounts: <Accounts />,
      payments: <Payments />,
      beneficiaries: <Beneficiaries />,
      approvals: <Orders />,
      "cash-management": <Reports />,
      statements: <History />,
      "business-loans": <Request loan />,
      "trade-and-forex": <Trade />,
      "api-access": <Access />,
      services: <Request />,
      audit: <Audit />,
      security: <Security />,
    })[p],
});
