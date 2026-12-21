import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
  type FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  useNavigate,
  useLocation,
} from "react-router-dom";
import type { Snapshot, Portal, Row } from "@strata/shared-types";
import { issue, date, rupees } from "@strata/shared-validation";
import { api, Brand, CardArt, portalUrl, Panel } from "./index";
import {
  ArrowRight,
  Bell,
  LockKeyhole,
  LogOut,
  Menu,
  ShieldCheck,
  RefreshCw,
  X,
  ChevronRight,
} from "lucide-react";
import "./banking.css";
type Pending = {
  op: string;
  data: Row;
  title: string;
  key: string;
  done?: () => void;
};
type Context = {
  d: Snapshot;
  org: number;
  run: (op: string, data: Row, title: string, done?: () => void) => void;
  reload: () => Promise<void>;
  tell: (message: string) => void;
};
const Bank = createContext<Context>(null!);
export const useBank = () => useContext(Bank);
const labels = {
  personal: "Personal banking",
  business: "Business banking",
  staff: "Bank operations",
};
const intro = {
  personal: "Your money, at a glance.",
  business: "Manage your treasury.",
  staff: "Operations workspace",
};
const subtitle = {
  personal: "Check balances, send money and manage your cards securely.",
  business: "Work across companies, prepare payment runs and review approvals.",
  staff:
    "Sign in with your employee credentials to access your assigned workspace.",
};
export const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
};
function Login({
  portal,
  enter,
}: {
  portal: Portal;
  enter: () => Promise<void>;
}) {
  const [otp, next] = useState<Row>(),
    [err, fail] = useState(""),
    [busy, wait] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    const data = form(e);
    wait(true);
    fail("");
    try {
      if (!otp) next(await api("login", { ...data, portal }));
      else {
        await api("verify", { ...data, challenge: otp.challenge });
        await enter();
      }
    } catch (e) {
      fail(issue(e));
    } finally {
      wait(false);
    }
  }
  return (
    <main className={"login " + portal}>
      <div className="welcome">
        <a className="textlink" href={portalUrl("public")}>
          ← Bank website
        </a>
        <div>
          <Brand />
          <h1>{intro[portal]}</h1>
          <p>{subtitle[portal]}</p>
          {portal === "personal" ? (
            <CardArt />
          ) : (
            <div className="columns">
              {[40, 65, 51, 72, 88, 73, 95].map((h, i) => (
                <i key={i} style={{ height: h + "%" }} />
              ))}
            </div>
          )}
        </div>
        <small>STRATA BANK · Fictional banking simulation</small>
      </div>
      <section>
        <form onSubmit={submit} className="stack">
          <div className="eyebrow">
            <ShieldCheck /> SECURE ACCESS
          </div>
          <h1>{otp ? "Verify your identity" : labels[portal]}</h1>
          {otp ? (
            <>
              <p>
                {otp.totp
                  ? "Use your authenticator or a saved 24-character recovery code. Recovery signs out other devices and resets your authenticator."
                  : "Your one-time code is valid for three minutes."}
              </p>
              {otp.delivery && (
                <div className="warn">
                  Open <strong>Strata-Code.cmd</strong> in the project folder
                  and enter this reference.
                  <br />
                  <b data-reference>{otp.delivery}</b>
                </div>
              )}
              <label>
                Verification code
                <input
                  name="code"
                  inputMode={otp.totp ? "text" : "numeric"}
                  pattern={otp.totp ? "([0-9]{6}|[0-9a-f]{24})" : "[0-9]{6}"}
                  autoFocus
                  autoComplete="one-time-code"
                  required
                />
              </label>
            </>
          ) : (
            <>
              <label>
                {portal === "staff"
                  ? "Employee ID"
                  : portal === "business"
                    ? "Corporate user ID"
                    : "Customer ID"}
                <input name="login" autoComplete="username" required />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </label>
            </>
          )}
          {err && <div className="error">{err}</div>}
          <button disabled={busy}>
            {busy ? "Please wait…" : otp ? "Verify & sign in" : "Continue"}{" "}
            <ArrowRight />
          </button>
          {otp && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                next(undefined);
                fail("");
              }}
            >
              Start again
            </button>
          )}
          <small>
            <LockKeyhole size={15} /> Use only the synthetic credentials for
            this environment.
          </small>
        </form>
      </section>
    </main>
  );
}
type Props = {
  portal: Portal;
  menu: (s: Snapshot) => string[];
  page: (path: string, s: Snapshot) => ReactNode;
};
export const slug = (s: string) => s.toLowerCase().replaceAll(" ", "-");
export function mount(props: Props) {
  createRoot(document.getElementById("root")!).render(
    <BrowserRouter>
      <Shell {...props} />
    </BrowserRouter>,
  );
}
function Shell({ portal, menu, page }: Props) {
  const [d, set] = useState<Snapshot>(),
    [org, select] = useState(0),
    [boot, start] = useState(true),
    [busy, wait] = useState(false),
    [msg, tell] = useState(""),
    [error, fail] = useState(""),
    [pending, confirm] = useState<Pending>(),
    [open, show] = useState(false);
  const path = useLocation().pathname.slice(1),
    go = useNavigate();
  async function reload(id = org) {
    let state: Snapshot = await api("dashboard", { org: id });
    if (state.me.portal !== portal) {
      set(undefined);
      return;
    }
    if (portal === "business" && !id && state.organisations.length) {
      id = state.organisations[0].id;
      state = await api("dashboard", { org: id });
    }
    select(id);
    set(state);
  }
  function reset() {
    set(undefined);
    select(0);
    confirm(undefined);
    tell("");
    go("/");
  }
  useEffect(() => {
    window.addEventListener("signedout", reset);
    reload()
      .catch(() => {})
      .finally(() => start(false));
    return () => window.removeEventListener("signedout", reset);
  }, []);
  useEffect(() => {
    show(false);
    window.scrollTo(0, 0);
  }, [path]);
  if (boot) return <div className="loader">Connecting to Strata…</div>;
  if (!d) return <Login portal={portal} enter={() => reload(0)} />;
  const run: Context["run"] = (op, data, title, done) => {
    if (d.denied?.includes(op)) {
      tell("Your access to this operation is restricted.");
      return;
    }
    fail("");
    confirm({ op, data, title, done, key: crypto.randomUUID() });
  };
  const execute = async (e: FormEvent<HTMLFormElement>) => {
    const { pin } = form(e);
    if (!pending || busy) return;
    wait(true);
    fail("");
    try {
      const { op, data, done, key } = pending;
      const result = ["activate", "provision", "credentials"].includes(op)
        ? await api(op, { ...data, pin })
        : await api("command", { op, data, key, pin, org });
      confirm(undefined);
      tell(result.message);
      done?.();
      await reload().catch((e) => tell(result.message + " · " + issue(e)));
    } catch (e) {
      fail(issue(e));
    } finally {
      wait(false);
    }
  };
  const links = menu(d),
    section = links.find((s) => slug(s) === path) || links[0];
  const user = d.me,
    scope = portal === "staff" ? user.role : labels[portal];
  return (
    <Bank.Provider value={{ d, org, run, reload, tell }}>
      <div className={"shell " + portal + " " + slug(user.role)}>
        <header className="top">
          <div className="actions">
            <button
              className="mobile quiet"
              onClick={() => show(!open)}
              aria-label="Menu"
            >
              <Menu />
            </button>
            <Brand />
            <strong>{scope}</strong>
          </div>
          <div className="actions">
            {portal === "business" && (
              <select
                aria-label="Organisation"
                value={org}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  reload(id)
                    .then(() => {
                      go("/");
                      tell("");
                    })
                    .catch((e) => tell(issue(e)));
                }}
              >
                {d.organisations.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
            <button
              aria-label="Notifications"
              className="quiet"
              onClick={() => go("/notifications")}
            >
              <Bell />
            </button>
            <span className="username">{user.name}</span>
            <button
              aria-label="Sign out"
              className="quiet"
              onClick={() =>
                api("logout")
                  .then(reset)
                  .catch((e) => tell(issue(e)))
              }
            >
              <LogOut />
            </button>
          </div>
        </header>
        <div className="frame">
          <nav className={open ? "visible" : ""}>
            <div className="identity">
              <b>{user.name}</b>
              <small>
                {user.login} · {user.role}
              </small>
            </div>
            {links.map((n, i) => (
              <NavLink key={n} to={i ? "/" + slug(n) : "/"} end>
                {n}
                <ChevronRight size={15} />
              </NavLink>
            ))}
            <small>Simulation environment</small>
          </nav>
          <main key={org + "-" + path}>
            <div className="between page-title">
              <div>
                <div className="eyebrow">
                  {portal === "staff"
                    ? d.branches.find((x) => x.id === user.branch)?.name ||
                      "BANK-WIDE ACCESS"
                    : scope.toUpperCase()}
                </div>
                <h1>
                  {path === "notifications"
                    ? "Notifications"
                    : !path && portal === "personal"
                      ? "Welcome, " + user.name.split(" ")[0]
                      : section}
                </h1>
              </div>
              <button
                className="light"
                onClick={() => reload().catch((e) => tell(issue(e)))}
              >
                <RefreshCw /> Refresh
              </button>
            </div>
            {msg && (
              <div
                role="status"
                className={
                  "between " + (msg.includes("Failed") ? "error" : "ok")
                }
              >
                {msg}
                <button className="quiet" onClick={() => tell("")}>
                  <X />
                </button>
              </div>
            )}
            {path === "notifications" ? (
              <div className="stack">
                <Panel title="Delivery preferences">
                  <form
                    className="stack"
                    onSubmit={(e) => {
                      const f = form(e);
                      run(
                        "alerts",
                        { email: f.email === "on", sms: f.sms === "on" },
                        "Save simulated delivery settings?",
                      );
                    }}
                  >
                    <p>
                      These local copies never leave Strata. No external message
                      is sent.
                    </p>
                    <div className="actions">
                      <label className="check">
                        <input
                          name="email"
                          type="checkbox"
                          defaultChecked={d.preferences.email}
                        />
                        Email copy
                      </label>
                      <label className="check">
                        <input
                          type="checkbox"
                          name="sms"
                          defaultChecked={d.preferences.sms}
                        />
                        SMS copy
                      </label>
                      <button>Save preferences</button>
                    </div>
                  </form>
                </Panel>
                <Panel title="Recent messages">
                  {!d.notices.length
                    ? "No notifications yet"
                    : d.notices.map((n) => (
                        <div className="row" key={n.id}>
                          {n.message}
                          <small>{date(n.at)}</small>
                        </div>
                      ))}
                </Panel>
                <Panel title="Simulated delivery history">
                  {d.deliveries.length ? (
                    d.deliveries.map((x) => (
                      <div key={x.channel + x.notification} className="row">
                        <strong>{x.channel}</strong>
                        {x.body}
                        <small>
                          {new Date(x.delivered_at).toLocaleString("en-IN")}
                        </small>
                      </div>
                    ))
                  ) : (
                    <p>No local copies yet.</p>
                  )}
                </Panel>
              </div>
            ) : portal === "business" && !org ? (
              <Panel title="No active organisation">
                Contact your company owner or the bank to request access.
              </Panel>
            ) : (
              page(slug(section), d)
            )}
          </main>
        </div>
        {pending && (
          <div className="veil">
            <form
              role="dialog"
              aria-modal="true"
              onSubmit={execute}
              className="panel stack"
            >
              <div className="eyebrow">
                <LockKeyhole /> CONFIRM ACTION
              </div>
              <h2>{pending.title}</h2>
              {pending.op === "pay" &&
                pending.data.items.map((i: Row, n: number) => (
                  <div key={n} className="row">
                    {i.rail} ·{" "}
                    {d.beneficiaries.find((x) => x.id === i.beneficiary)?.name}{" "}
                    · {i.due || "Today"}
                    <strong>{rupees(i.amount)}</strong>
                  </div>
                ))}
              <label>
                Transaction PIN
                <input
                  name="pin"
                  autoFocus
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9]{6}"
                  required
                />
              </label>
              {error && <div className="error">{error}</div>}
              <div className="actions">
                <button
                  type="button"
                  className="light"
                  disabled={busy}
                  onClick={() => confirm(undefined)}
                >
                  Cancel
                </button>
                <button disabled={busy}>
                  {busy ? "Processing…" : "Confirm"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </Bank.Provider>
  );
}
