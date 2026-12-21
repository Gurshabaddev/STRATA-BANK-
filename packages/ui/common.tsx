import { useEffect, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { useBank, form } from "./banking";
import { Panel, api } from "./index";
import type { Row } from "@strata/shared-types";
import { issue, date, rupees, paise, rate } from "@strata/shared-validation";
export function Table({
  heads,
  rows,
  limit = 10,
}: {
  heads: string[];
  rows: ReactNode[][];
  limit?: number;
}) {
  const [count, more] = useState(limit);
  return !rows.length ? (
    <p className="empty">No records to display.</p>
  ) : (
    <>
      <div className="table">
        <table>
          <thead>
            <tr>
              {heads.map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, count).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {count < rows.length && (
        <button className="quiet" onClick={() => more(count + limit)}>
          Show more ({rows.length - count})
        </button>
      )}
    </>
  );
}
export function Amount({ value }: { value: string }) {
  return (
    <strong className={BigInt(value) < 0n ? "debit" : "credit"}>
      {BigInt(value) > 0n ? "+" : ""}
      {rupees(value)}
    </strong>
  );
}
export function SelectAccount({
  name = "account",
  all = false,
}: {
  name?: string;
  all?: boolean;
}) {
  const { d } = useBank();
  return (
    <label>
      Account
      <select name={name} required>
        {d.accounts
          .filter(
            (a) =>
              (all || a.pay) &&
              ["Joint", "Current", "Savings"].includes(a.kind),
          )
          .map((a) => (
            <option value={a.id} key={a.id}>
              {a.kind} · {a.number} · {a.holder}
            </option>
          ))}
      </select>
    </label>
  );
}
export function Money({
  label = "Amount (₹)",
  name = "amount",
  value,
}: {
  label?: string;
  name?: string;
  value?: string;
}) {
  return (
    <label>
      {label}
      <input
        inputMode="decimal"
        defaultValue={value}
        name={name}
        placeholder="0.00"
        pattern="[0-9]{1,10}([.][0-9]{1,2})?"
        required
      />
    </label>
  );
}
export function Accounts() {
  const { d } = useBank();
  return (
    <Panel title="Account directory">
      <Table
        heads={["Account", "Holder", "Product", "Status", "Balance"]}
        rows={d.accounts.map((a) => [
          a.number,
          a.holder,
          a.kind,
          a.status,
          rupees(a.balance),
        ])}
      />
    </Panel>
  );
}
export function Summary() {
  const { d } = useBank(),
    [hide, toggle] = useState(false);
  const accounts = d.accounts.filter(
    (a) =>
      a.status === "Active" && ["Savings", "Current", "Joint"].includes(a.kind),
  );
  return (
    <div className="summary">
      <div className="between">
        <span>Available balance</span>
        <button onClick={() => toggle(!hide)}>{hide ? "Show" : "Hide"}</button>
      </div>
      <h1>
        {hide
          ? "••••••"
          : rupees(accounts.reduce((s, a) => s + BigInt(a.balance), 0n))}
      </h1>
      {accounts.map((a) => (
        <div className="row" key={a.id}>
          <span>
            {a.kind} · {a.number}
          </span>
          <b>{hide ? "••••••" : rupees(a.balance)}</b>
        </div>
      ))}
    </div>
  );
}
export function csv(title: string, data: string[][]) {
  const text = data
    .map((r) =>
      r
        .map(
          (s) =>
            '"' +
            String(s)
              .replace(/^[=+@\-\t\r]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = title + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function usePage(section: string, query: string, account = 0, skip = false) {
  const { d, org } = useBank();
  const [offset, go] = useState(0),
    [rows, set] = useState<Row[]>([]),
    [error, fail] = useState(""),
    [loading, wait] = useState(false);
  const page = (offset: number, limit = 51): Promise<Row[]> =>
    api("page", { org, section, q: query, account, offset, limit });
  useEffect(() => go(0), [query, account, section]);
  useEffect(() => {
    if (skip) return;
    let alive = true;
    wait(true);
    const timer = setTimeout(() => {
      page(offset)
        .then((x) => {
          if (alive) {
            set(x);
            fail("");
          }
        })
        .catch((e) => {
          if (alive) {
            fail(issue(e));
            set([]);
          }
        })
        .finally(() => {
          if (alive) wait(false);
        });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, account, section, offset, org, d, skip]);
  async function all() {
    const data: Row[] = [];
    for (;;) {
      const group = await page(data.length, 500);
      data.push(...group);
      if (group.length < 500) return data;
    }
  }
  const controls = (
    <div className="row">
      <button
        className="light"
        disabled={loading || !offset}
        onClick={() => go(offset - 50)}
      >
        Previous
      </button>
      <small>
        {error ||
          (loading
            ? "Loading…"
            : rows.length
              ? offset + 1 + "–" + (offset + Math.min(50, rows.length))
              : "No matches")}
      </small>
      <button
        className="light"
        disabled={loading || rows.length <= 50}
        onClick={() => go(offset + 50)}
      >
        Next
      </button>
    </div>
  );
  return { rows: rows.slice(0, 50), controls, all };
}
export function History({
  short = false,
  credits = false,
}: {
  short?: boolean;
  credits?: boolean;
}) {
  const { d } = useBank(),
    [id, set] = useState(0),
    [q, find] = useState("");
  const { tell } = useBank();
  const page = usePage(credits ? "credits" : "entries", q, id, short);
  const list = short ? d.entries.slice(0, 5) : page.rows;
  const num = (id: number) => d.accounts.find((a) => a.id === id)?.number || "";
  const lines = async () =>
    (await page.all()).map((e): string[] => [
      date(e.at),
      num(e.account),
      e.memo,
      e.rail,
      e.ref,
      e.amount,
    ]);
  async function pdf() {
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({ orientation: "landscape" });
    let y = 15;
    const head = () => {
      doc.setFontSize(15);
      doc.text(
        "STRATA BANK   /   Simulated statement   /   " + d.me.name,
        13,
        14,
      );
      doc.setFontSize(9);
      doc.text(
        "Date              Account                 Description                                                   Method             Reference                                                                      Paise",
        13,
        24,
      );
      y = 32;
    };
    head();
    for (const line of await lines()) {
      if (y > 196) {
        doc.addPage();
        head();
      }
      line.forEach((s, i) =>
        doc.text(
          s.replace(/[^ -~]/g, " ").slice(0, [12, 14, 33, 12, 35, 16][i]),
          [13, 36, 68, 137, 165, 251][i],
          y,
        ),
      );
      y += 7;
    }
    doc.save("Strata-statement.pdf");
  }
  return (
    <Panel
      title={
        short
          ? "Recent activity"
          : credits
            ? "Collections"
            : "Transactions & statements"
      }
      action={
        !short && (
          <div className="actions">
            <button
              className="light"
              onClick={() =>
                lines()
                  .then((rows) =>
                    csv("Strata", [
                      [
                        "Date",
                        "Account",
                        "Description",
                        "Rail",
                        "Reference",
                        "Paise",
                      ],
                      ...rows,
                    ]),
                  )
                  .catch((e) => tell(issue(e)))
              }
            >
              <Download /> CSV
            </button>
            <button onClick={() => pdf().catch((e) => tell(issue(e)))}>
              PDF
            </button>
          </div>
        )
      }
    >
      {!short && (
        <div className="pair">
          <select
            aria-label="Account filter"
            onChange={(e) => set(Number(e.target.value))}
          >
            <option value="0">All accounts</option>
            {d.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.number}
              </option>
            ))}
          </select>
          <input
            placeholder="Search by description or reference"
            value={q}
            onChange={(e) => find(e.target.value)}
          />
        </div>
      )}
      <Table
        limit={50}
        heads={
          short
            ? ["Date", "Description", "Amount"]
            : ["Date", "Account", "Description", "Reference", "Amount"]
        }
        rows={list.map((e) => [
          date(e.at),
          ...(short ? [] : [num(e.account)]),
          <>
            {e.memo}
            <small>{e.rail}</small>
          </>,
          ...(short ? [] : [e.ref]),
          <Amount value={e.amount} />,
        ])}
      />
      {!short && page.controls}
    </Panel>
  );
}
export function Orders({ manager = false }: { manager?: boolean }) {
  const { d, run } = useBank();
  return (
    <Panel title="Payment register">
      <Table
        heads={["ID", "Payment", "To", "Due", "Amount", "State", "Decision"]}
        rows={d.orders.map((x) => [
          x.id,
          <>
            {x.rail}
            <small>
              {x.memo} · maker #{x.maker}
            </small>
          </>,
          x.recipient,
          x.due,
          rupees(x.amount),
          <>
            {x.state}
            <small>{x.reason || x.votes + " / " + x.required}</small>
          </>,
          x.state === "Pending" &&
          !x.voted &&
          x.maker !== d.me.id &&
          ((manager && !x.org) || d.rights.includes("check")) ? (
            <div className="actions">
              {["Approve", "Reject"].map((decision) => (
                <button
                  className={decision === "Reject" ? "light" : ""}
                  key={decision}
                  onClick={() =>
                    run(
                      "check",
                      { id: x.id, decision },
                      decision +
                        " " +
                        rupees(x.amount) +
                        " to " +
                        x.recipient +
                        "?",
                    )
                  }
                >
                  {decision}
                </button>
              ))}
            </div>
          ) : x.maker === d.me.id &&
            ["Scheduled", "Pending"].includes(x.state) ? (
            <button
              className="light"
              onClick={() =>
                run("cancel", { id: x.id }, "Cancel order #" + x.id + "?")
              }
            >
              Cancel
            </button>
          ) : (
            "—"
          ),
        ])}
      />
    </Panel>
  );
}
export function Request({ loan = false }: { loan?: boolean }) {
  const { d, run } = useBank();
  const kind = d.me.portal === "business" ? "Business loan" : "Personal loan";
  return (
    <div className="stack">
      {(d.rights.includes("make") || d.rights.includes("personal")) && (
        <Panel title={loan ? "Apply for a loan" : "New service request"}>
          <form
            className="stack"
            onSubmit={(e) => {
              const f = form(e);
              run(
                "request",
                loan
                  ? {
                      ...f,
                      kind,
                      amount: paise(f.amount),
                      income: paise(f.income),
                      obligations: paise(f.obligations),
                    }
                  : f,
                loan
                  ? "Request " + kind + " of " + rupees(paise(f.amount)) + "?"
                  : "Submit " + f.kind + " request?",
              );
            }}
          >
            <SelectAccount />
            {loan ? (
              <div className="pair">
                <Money />
                <Money name="income" label="Monthly income (₹)" />
                <Money
                  name="obligations"
                  label="Other monthly repayments (₹)"
                  value="0"
                />
                <label>
                  Months
                  <input
                    name="months"
                    type="number"
                    min={1}
                    max={120}
                    required
                  />
                </label>
              </div>
            ) : (
              <label>
                Service
                <select name="kind">
                  {[
                    "Cheque book",
                    "Complaint",
                    "Support",
                    "Debit card",
                    "Credit card",
                    "Close",
                  ].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Details
              <input name="note" maxLength={250} />
            </label>
            <button>Review request</button>
          </form>
        </Panel>
      )}
      {loan && (
        <Panel title="My loans">
          {!d.loans.length && <p>No loans yet.</p>}
          {d.loans.map((l) => (
            <details key={l.id}>
              <summary>
                {rupees(l.amount)} · {rate(l.bps)} p.a. · {l.months} instalments
              </summary>
              {l.closed_at ? (
                <p className="ok">Repaid</p>
              ) : (
                <div className="row">
                  <b>
                    {l.overdue
                      ? l.overdue + " days overdue"
                      : "Next instalment"}{" "}
                    · {rupees(l.due_amount)}
                  </b>
                  {d.me.portal === "personal" && (
                    <div className="actions">
                      <button
                        className="light"
                        onClick={() =>
                          run(
                            "mandate",
                            { id: l.id, enabled: !l.autopay },
                            (l.autopay ? "Pause" : "Resume") +
                              " automatic collection?",
                          )
                        }
                      >
                        {l.autopay ? "Pause autopay" : "Enable autopay"}
                      </button>
                      <button
                        onClick={() =>
                          run(
                            "repay",
                            {
                              id: l.id,
                              instalment: l.schedule.find(
                                (x: Row) => !x.payment,
                              )?.n,
                            },
                            "Pay " +
                              rupees(l.due_amount) +
                              " for loan #" +
                              l.id +
                              "?",
                          )
                        }
                      >
                        Pay instalment
                      </button>
                    </div>
                  )}
                </div>
              )}
              <Table
                heads={["Due", "Principal", "Interest", "EMI", "State"]}
                rows={l.schedule.map((x: Row) => [
                  x.due,
                  rupees(x.principal),
                  rupees(x.interest),
                  rupees(BigInt(x.principal) + BigInt(x.interest)),
                  x.payment ? "Paid" : x.reason || "Scheduled",
                ])}
              />
            </details>
          ))}
        </Panel>
      )}
      <Panel title="Request history">
        <Table
          heads={["Reference", "Service", "Date", "Status"]}
          rows={d.requests.map((r) => [
            r.id,
            r.kind,
            date(r.created_at),
            r.state,
          ])}
        />
      </Panel>
    </div>
  );
}
export function Security() {
  const { d, run, reload } = useBank(),
    [secret, set] = useState(""),
    [codes, remember] = useState<string[]>([]),
    [err, fail] = useState("");
  return (
    <div className="stack">
      <div className="pair">
        <Panel title="Your profile">
          <h3>{d.me.name}</h3>
          <p>
            {d.me.login} · {d.me.role}
          </p>
          {d.me.portal === "personal" && (
            <form
              className="stack"
              onSubmit={(e) =>
                run(
                  "profile",
                  { note: form(e).email },
                  "Update contact address?",
                )
              }
            >
              <label>
                Email
                <input
                  name="email"
                  defaultValue={d.me.email}
                  type="email"
                  required
                />
              </label>
              <button>Save profile</button>
            </form>
          )}
        </Panel>
        <Panel title="Authenticator app">
          {d.me.totp ? (
            <>
              <p>Authenticator enabled</p>
              {codes.length > 0 && (
                <div className="stack warn">
                  <p>Save these recovery codes privately. They appear once.</p>
                  {codes.map((c) => (
                    <code key={c}>{c}</code>
                  ))}
                  <button onClick={() => remember([])}>Saved securely</button>
                </div>
              )}
            </>
          ) : (
            <form
              className="stack"
              onSubmit={async (e) => {
                const f = form(e);
                try {
                  const r = await api("totp", f);
                  if (r.secret) set(r.secret);
                  else {
                    remember(r.codes);
                    set("");
                    await reload();
                  }
                  fail("");
                } catch (e) {
                  fail(issue(e));
                }
              }}
            >
              {secret && (
                <>
                  <p>
                    Enter this key in your authenticator app within three
                    minutes.
                  </p>
                  <code>{secret}</code>
                  <label>
                    Authenticator code
                    <input name="code" pattern="[0-9]{6}" required />
                  </label>
                </>
              )}
              <label>
                Transaction PIN
                <input name="pin" type="password" required />
              </label>
              {err && <span className="error">{err}</span>}
              <button>
                {secret ? "Enable authenticator" : "Set up authenticator"}
              </button>
            </form>
          )}
        </Panel>
      </div>
      <details className="panel">
        <summary>Change password and PIN</summary>
        <form
          className="stack"
          onSubmit={(e) =>
            run(
              "credentials",
              form(e),
              "Update credentials and sign out everywhere?",
            )
          }
        >
          <label>
            Current password
            <input name="current" type="password" required />
          </label>
          <label>
            New password
            <input name="password" type="password" minLength={12} required />
          </label>
          <label>
            New PIN
            <input name="newPin" type="password" pattern="[0-9]{6}" required />
          </label>
          <button>Change credentials</button>
        </form>
      </details>
      <Panel title="Devices & sessions">
        {d.sessions.map((s) => (
          <div key={s.id} className="row">
            <div>
              {date(s.at)}
              <small>{s.agent}</small>
            </div>
            {s.active ? (
              <button
                className="light"
                onClick={() =>
                  run("revoke", { session: s.id }, "End this session?")
                }
              >
                End session
              </button>
            ) : (
              "Ended"
            )}
          </div>
        ))}
      </Panel>
    </div>
  );
}
export function Audit() {
  const [query, search] = useState(""),
    page = usePage("audit", query);
  const { tell } = useBank();
  const values = (x: Row) => [
    new Date(x.at).toLocaleString("en-IN"),
    String(x.actor || "System"),
    x.action,
    x.subject || "",
  ];
  const heads = ["Time", "User", "Action", "Subject"];
  return (
    <Panel
      title="Activity log"
      action={
        <button
          className="light"
          onClick={() =>
            page
              .all()
              .then((rows) => csv("audit", [heads, ...rows.map(values)]))
              .catch((e) => tell(issue(e)))
          }
        >
          Export CSV
        </button>
      }
    >
      <input
        placeholder="Search by action, user ID or subject"
        maxLength={100}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <Table limit={50} heads={heads} rows={page.rows.map(values)} />
      {page.controls}
    </Panel>
  );
}
export function Memberships() {
  const { d, run } = useBank();
  if (!d.members) return null;
  return (
    <Panel title="Organisation permissions">
      <Table
        heads={["Organisation", "User", "Assigned role"]}
        rows={d.members.map((m) => [
          m.company,
          m.name,
          m.role === "Owner" ? (
            m.role
          ) : (
            <select
              value={m.role}
              onChange={(e) =>
                run(
                  "assign",
                  { id: m.user, company: m.org, role: e.target.value },
                  "Assign " +
                    m.name +
                    " as " +
                    e.target.value +
                    " for " +
                    m.company +
                    "?",
                )
              }
            >
              {[
                "Accountant",
                "Initiator",
                "Approver",
                "Finance Manager",
                "Auditor",
                "Read-only",
              ].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          ),
        ])}
      />
    </Panel>
  );
}
