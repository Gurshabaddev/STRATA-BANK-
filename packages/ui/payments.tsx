import { useState } from "react";
import { Panel } from "./index";
import { useBank, form } from "./banking";
import { SelectAccount, Money, Table, Orders } from "./common";
import { issue, paise, rupees } from "@strata/shared-validation";
import type { Line } from "@strata/shared-types";
export function Upload({ name }: { name: string }) {
  const [err, fail] = useState("");
  return (
    <label>
      Load a CSV without headers
      <input
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const file = e.target.files?.[0],
            area = e.target.form?.elements.namedItem(name);
          if (!file || !(area instanceof HTMLTextAreaElement)) return;
          try {
            if (file.size > 80000) throw Error("Maximum file size is 80 KB.");
            const data = (await file.text()).trim();
            if (
              data.includes('"') ||
              data
                .split(/\r?\n/)
                .some((l) => l.split(",").length !== (name === "bulk" ? 3 : 2))
            )
              throw Error(
                "Use unquoted comma-separated fields in the order shown above.",
              );
            area.value = data;
            fail("");
          } catch (err) {
            fail(issue(err));
          }
        }}
      />
      {err && <span className="error">{err}</span>}
    </label>
  );
}
export function Beneficiaries() {
  const { d, run } = useBank(),
    can = d.rights.includes("make") || d.rights.includes("personal");
  const business = d.me.portal === "business";
  return (
    <div className="stack">
      {can && (
        <Panel title="Add beneficiaries">
          <form
            className="stack"
            onSubmit={(e) => {
              const { items } = form(e);
              const list = items
                .trim()
                .split("\n")
                .map((s) => {
                  const [name, number] = s.split(",").map((x) => x.trim());
                  return { name, number };
                });
              run(
                "beneficiaries",
                { items: list },
                "Register " + list.length + " beneficiaries?",
              );
            }}
          >
            <label>
              Name and Strata account number{business ? " · one per line" : ""}
              <textarea
                name="items"
                placeholder="Aarav Rao, 510200000004"
                required
              />
            </label>
            {business && <Upload name="items" />}
            <p>New beneficiaries have a 30-minute cooling period.</p>
            <button>Review beneficiaries</button>
          </form>
        </Panel>
      )}
      <Panel title="Saved beneficiaries">
        <Table
          heads={["Name", "Account", "Availability", ""]}
          rows={d.beneficiaries.map((b) => [
            b.name,
            b.number,
            new Date(b.ready) > new Date()
              ? new Date(b.ready).toLocaleString("en-IN")
              : "Ready",
            can && (
              <button
                className="light"
                onClick={() =>
                  run("remove", { id: b.id }, "Remove " + b.name + "?")
                }
              >
                Remove
              </button>
            ),
          ])}
        />
      </Panel>
    </div>
  );
}
export function Payments() {
  const { d, run } = useBank(),
    biz = d.me.portal === "business";
  const [lines, set] = useState<Line[]>([]),
    [err, fail] = useState("");
  const can = d.rights.includes("make") || d.rights.includes("personal");
  return (
    <div className="stack">
      {can && (
        <div className="pair">
          <Panel title={biz ? "Prepare payment run" : "Transfer money"}>
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                try {
                  const rows = f.bulk?.trim()
                    ? f.bulk
                        .trim()
                        .split("\n")
                        .map((line) => {
                          const [number, amount, memo] = line
                              .split(",")
                              .map((v) => v.trim()),
                            b = d.beneficiaries.find(
                              (b) => b.number === number,
                            );
                          if (!b || !amount)
                            throw Error(
                              "Check bulk lines against saved beneficiaries.",
                            );
                          return { beneficiary: b.id, amount, memo };
                        })
                    : [f];
                  const items = rows.map((r) => ({
                    source: Number(f.source),
                    beneficiary: Number(r.beneficiary),
                    amount: paise(r.amount),
                    memo: r.memo || f.memo,
                    rail: f.rail,
                    due: f.due,
                  }));
                  if (
                    items.some((i) => !i.beneficiary || BigInt(i.amount) < 1n)
                  )
                    throw Error("Choose a beneficiary and a positive amount.");
                  fail("");
                  if (biz) set([...lines, ...items]);
                  else
                    run(
                      "pay",
                      { items },
                      "Transfer from " +
                        d.accounts.find((a) => a.id === items[0].source)
                          ?.number +
                        "?",
                      () => set([]),
                    );
                } catch (e) {
                  fail(issue(e));
                }
              }}
            >
              <SelectAccount name="source" />
              <label>
                Beneficiary
                <select name="beneficiary">
                  <option value="">Select a payee</option>
                  {d.beneficiaries.map((b) => (
                    <option value={b.id} key={b.id}>
                      {b.name} · {b.number}
                    </option>
                  ))}
                </select>
              </label>
              <div className="pair">
                <label>
                  Amount (₹)
                  <input name="amount" inputMode="decimal" placeholder="0.00" />
                </label>
                <label>
                  Method
                  <select name="rail">
                    {(biz
                      ? ["Vendor", "Salary", "NEFT", "RTGS", "IMPS"]
                      : ["IMPS", "NEFT", "RTGS", "UPI"]
                    ).map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Payment date · leave blank for today
                <input type="date" name="due" />
              </label>
              <label>
                Remarks
                <input name="memo" maxLength={100} />
              </label>
              {biz && (
                <label>
                  Bulk override · account, rupees, remarks
                  <textarea
                    name="bulk"
                    placeholder="One line per saved beneficiary"
                  />
                </label>
              )}
              {biz && <Upload name="bulk" />}
              {err && <div className="error">{err}</div>}
              <button>{biz ? "Add to payment run" : "Review transfer"}</button>
            </form>
          </Panel>
          {biz ? (
            <Panel title="Payment run">
              <div className="stack">
                {d.templates.length > 0 && (
                  <select
                    aria-label="Load template"
                    value=""
                    onChange={(e) =>
                      set(
                        d.templates
                          .find((t) => t.id === Number(e.target.value))
                          ?.items?.map((i: Line) => ({ ...i, due: "" })) ?? [],
                      )
                    }
                  >
                    <option value="" disabled>
                      Load template
                    </option>
                    {d.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
                {lines.length ? (
                  <>
                    <Table
                      heads={["Payee", "Amount", ""]}
                      rows={lines.map((i, n) => [
                        d.beneficiaries.find((b) => b.id === i.beneficiary)
                          ?.name,
                        rupees(i.amount),
                        <button
                          className="quiet"
                          onClick={() => set(lines.filter((_, j) => j !== n))}
                        >
                          Remove
                        </button>,
                      ])}
                    />
                    <strong>
                      Total{" "}
                      {rupees(lines.reduce((s, i) => s + BigInt(i.amount), 0n))}
                    </strong>
                    <button
                      onClick={() =>
                        run(
                          "pay",
                          { items: lines },
                          "Submit for approval?",
                          () => set([]),
                        )
                      }
                    >
                      Submit run
                    </button>
                    <form
                      className="stack"
                      onSubmit={(e) =>
                        run(
                          "template",
                          { items: lines, note: form(e).note },
                          "Save payment template?",
                        )
                      }
                    >
                      <input name="note" required placeholder="Template name" />
                      <button className="light">Save template</button>
                    </form>
                  </>
                ) : (
                  <p>Add payments or load a saved template.</p>
                )}
              </div>
            </Panel>
          ) : (
            <Panel title="Before you send">
              <div className="stack">
                <p>
                  Only transfers between simulated Strata accounts are
                  supported.
                </p>
                <p>
                  RTGS starts at ₹2,00,000. Sign in within five minutes before
                  submitting a high-value payment.
                </p>
                <p>
                  Check the account number and payee before entering your PIN.
                </p>
              </div>
            </Panel>
          )}
        </div>
      )}
      <Orders />
    </div>
  );
}
