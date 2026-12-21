import { Link } from "react-router-dom";
import { Send, Users, CreditCard, FileText } from "lucide-react";
import { Panel, CardArt } from "@strata/ui";
import { mount, useBank, form } from "../../packages/ui/banking";
import {
  Accounts,
  Summary,
  History,
  Request,
  Security,
  SelectAccount,
  Money,
  Table,
} from "../../packages/ui/common";
import { Payments, Beneficiaries } from "../../packages/ui/payments";
import { date, paise, rupees, rate } from "@strata/shared-validation";
function Home() {
  const { d } = useBank();
  return (
    <div className="stack">
      <div className="split">
        <Summary />
        <Panel title="Quick actions">
          <div className="pair shortcuts">
            {(
              [
                ["Transfer", Send],
                ["Beneficiaries", Users],
                ["Statements", FileText],
                ["Cards", CreditCard],
              ] as const
            ).map(([s, Icon]) => (
              <Link key={s} to={"/" + s.toLowerCase()}>
                <Icon />
                {s}
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <div className="split">
        <History short />
        <Panel title="Updates">
          {d.notices.slice(0, 4).map((n) => (
            <div className="row" key={n.id}>
              {n.message}
              <small>{date(n.at)}</small>
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}
function Deposits() {
  const { d, run } = useBank();
  return (
    <div className="stack">
      {d.requests
        .filter(
          (x) =>
            x.state === "Approved" &&
            ["Fixed", "Recurring"].includes(x.kind) &&
            x.details.amount,
        )
        .map((x) => (
          <Panel
            key={x.id}
            title={
              "Fund approved " + x.kind.toLowerCase() + " deposit #" + x.id
            }
          >
            <form
              className="stack"
              onSubmit={(e) =>
                run(
                  "fund",
                  { id: x.id, ...form(e) },
                  "Fund deposit with " + rupees(x.details.amount) + "?",
                )
              }
            >
              <p>
                {rupees(x.details.amount)} · {x.details.months} months · current
                rate {rate(d.rates.find((t) => t.kind === x.kind)?.bps)}
              </p>
              <SelectAccount />
              <button>Review funding</button>
            </form>
          </Panel>
        ))}
      <Panel title="Open a deposit">
        <form
          className="stack"
          onSubmit={(e) => {
            const f = form(e);
            run(
              "deposit",
              { ...f, amount: paise(f.amount) },
              "Open " +
                f.kind +
                " deposit · " +
                rupees(paise(f.amount)) +
                " for " +
                f.months +
                " months?",
            );
          }}
        >
          <SelectAccount />
          <div className="three">
            <label>
              Product
              <select name="kind">
                {d.rates
                  .filter((x) => ["Fixed", "Recurring"].includes(x.kind))
                  .map((x) => (
                    <option value={x.kind} key={x.kind}>
                      {x.kind} · {rate(x.bps)} p.a.
                    </option>
                  ))}
              </select>
            </label>
            <Money />
            <label>
              Months
              <input name="months" type="number" min={1} max={120} required />
            </label>
          </div>
          <p>Minimum ₹500. Recurring deposits debit this amount each month.</p>
          <button>Review deposit</button>
        </form>
      </Panel>
      <Panel title="Deposit portfolio">
        <Table
          heads={["Account", "Contribution", "Rate", "Maturity", "Status"]}
          rows={d.deposits.map((x) => [
            d.accounts.find((a) => a.id === x.account)?.number,
            rupees(x.contribution),
            rate(x.bps),
            date(x.maturity),
            x.settled ? "Redeemed" : "Active",
          ])}
        />
      </Panel>
    </div>
  );
}
function Portfolio() {
  const { d, run } = useBank();
  return (
    <div className="stack">
      <Accounts />
      <Panel title="Account nominee">
        <form
          className="stack"
          onSubmit={(e) => {
            const f = form(e);
            run("nominee", f, "Record " + f.note + " as nominee?");
          }}
        >
          <SelectAccount name="id" />
          <div className="pair">
            <label>
              Nominee name
              <input name="note" required minLength={2} />
            </label>
            <label>
              Relationship
              <input name="kind" required minLength={2} />
            </label>
          </div>
          <button>Review nomination</button>
        </form>
        <Table
          heads={["Account", "Nominee", "Relationship"]}
          rows={d.nominees.map((x) => [
            d.accounts.find((a) => a.id === x.account)?.number,
            x.name,
            x.relation,
          ])}
        />
      </Panel>
    </div>
  );
}
function Cards() {
  const { d, run } = useBank();
  return (
    <div className="stack">
      {!d.cards.length && <Link to="/services">Request a card</Link>}
      {d.cards.map((c) => (
        <Panel title={c.kind + " ending " + c.last4} key={c.id}>
          <div className="pair">
            <CardArt end={c.last4} />
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                run(
                  "card",
                  {
                    id: c.id,
                    amount: paise(f.amount),
                    blocked: f.blocked === "on",
                  },
                  "Update card ending " + c.last4 + "?",
                );
              }}
            >
              <Money
                label="Spending limit (₹)"
                value={
                  String(BigInt(c.spending_limit) / 100n) +
                  "." +
                  String(BigInt(c.spending_limit) % 100n).padStart(2, "0")
                }
              />
              <label className="check">
                <input
                  name="blocked"
                  defaultChecked={c.blocked}
                  type="checkbox"
                />{" "}
                Block card
              </label>
              <button>Update controls</button>
            </form>
          </div>
          {c.kind === "Credit card" && (
            <div className="stack">
              <div className="row">
                <strong>Outstanding {rupees(c.debt)}</strong>
                <span>Credit line {rupees(c.credit_line)}</span>
              </div>
              <Table
                heads={["Statement", "Due", "Total", "Paid", "Remaining"]}
                rows={c.bills.map((b: any) => [
                  b.cutoff,
                  b.due,
                  rupees(b.amount),
                  rupees(b.received),
                  rupees(BigInt(b.amount) - BigInt(b.received)),
                ])}
              />
              <p>
                Statements close at month end. A one-time 1.5% charge applies to
                each unpaid statement after its due date.
              </p>
              {BigInt(c.debt) > 0n && (
                <form
                  className="stack"
                  onSubmit={(e) => {
                    const f = form(e);
                    run(
                      "cardpay",
                      { id: c.id, amount: paise(f.amount) },
                      "Pay " +
                        rupees(paise(f.amount)) +
                        " from your linked account?",
                    );
                  }}
                >
                  <Money label="Repayment (₹)" />
                  <button>Pay credit card</button>
                </form>
              )}
            </div>
          )}
          <details>
            <summary>Simulate a purchase</summary>
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                run(
                  "purchase",
                  { id: c.id, amount: paise(f.amount), note: f.note },
                  "Spend " + rupees(paise(f.amount)) + " at " + f.note + "?",
                );
              }}
            >
              <div className="pair">
                <label>
                  Fictional merchant
                  <input name="note" required minLength={2} maxLength={80} />
                </label>
                <Money />
              </div>
              <button disabled={c.blocked}>Review purchase</button>
            </form>
          </details>
          <Table
            heads={["Date", "Activity", "Description", "Amount"]}
            rows={c.events.map((v: any) => [
              v.date,
              v.event,
              v.memo,
              rupees(v.amount),
            ])}
          />
        </Panel>
      ))}
    </div>
  );
}
mount({
  portal: "personal",
  menu: () => [
    "Overview",
    "Accounts",
    "Transfer",
    "Beneficiaries",
    "Deposits",
    "Loans",
    "Cards",
    "Statements",
    "Services",
    "Security",
  ],
  page: (p) =>
    ({
      overview: <Home />,
      accounts: <Portfolio />,
      transfer: <Payments />,
      beneficiaries: <Beneficiaries />,
      deposits: <Deposits />,
      loans: <Request loan />,
      cards: <Cards />,
      statements: <History />,
      services: <Request />,
      security: <Security />,
    })[p],
});
