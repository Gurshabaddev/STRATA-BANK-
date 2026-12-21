import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, useLocation } from "react-router-dom";
import { Brand, CardArt, api, portalUrl } from "@strata/ui";
import { issue, paise } from "@strata/shared-validation";
import type { Branch } from "@strata/shared-types";
import {
  MapPin,
  Headphones,
  LockKeyhole,
  ChevronDown,
  ArrowRight,
  ArrowUpRight,
  Wallet,
  Landmark,
  HandCoins,
  CreditCard,
  ShieldCheck,
  Smartphone,
  Menu,
  X,
  ChartNoAxesCombined,
  BadgeCheck,
} from "lucide-react";
import { products, paths, info } from "./products";
import "./public.css";
const quick = [
  ["Savings accounts", Wallet, paths[0]],
  ["Fixed deposits", ChartNoAxesCombined, paths[3]],
  ["Personal loans", HandCoins, paths[5]],
  ["Credit cards", CreditCard, paths[8]],
  ["Digital banking", Smartphone, "digital"],
  ["Security centre", ShieldCheck, "security"],
] as const;
const choices = [
  [
    "Everyday banking",
    "Savings account",
    "Start with one account for your salary, bills and savings.",
    0,
  ],
  [
    "Grow your wealth",
    "Fixed deposits",
    "Set aside a lump sum for a goal of your choice.",
    3,
  ],
  [
    "Plan ahead",
    "Personal loans",
    "Spread the cost of a major purchase over time.",
    5,
  ],
] as const;
function Header() {
  const [show, set] = useState(false),
    [login, open] = useState(false),
    location = useLocation();
  useEffect(() => {
    set(false);
    open(false);
    window.scrollTo(0, 0);
  }, [location]);
  return (
    <>
      <div className="utility">
        <div className="wrap between">
          <div>
            <Link to="/personal">Personal</Link>
            <Link to="/business">Business</Link>
            <Link to="/about">About Strata</Link>
          </div>
          <div>
            <Link to="/branches">
              <MapPin /> Locate us
            </Link>
            <Link to="/help">
              <Headphones /> Help & support
            </Link>
          </div>
        </div>
      </div>
      <header>
        <div className="wrap between">
          <Brand />
          <nav className={show ? "open" : ""}>
            {["Accounts", "Deposits", "Loans", "Cards", "Digital banking"].map(
              (n, i) => (
                <Link
                  key={n}
                  to={"/" + (i === 4 ? "digital" : n.toLowerCase())}
                >
                  {n}
                </Link>
              ),
            )}
          </nav>
          <div className="actions">
            <button onClick={() => open(!login)} aria-expanded={login}>
              <LockKeyhole size={16} /> Login <ChevronDown size={15} />
            </button>
            {login && (
              <div className="popover">
                <a href={portalUrl("personal")}>
                  Personal banking <ArrowUpRight />
                </a>
                <a href={portalUrl("business")}>
                  Business banking <ArrowUpRight />
                </a>
              </div>
            )}
            <button
              className="menu quiet"
              aria-label="Navigation"
              onClick={() => set(!show)}
            >
              {show ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
    </>
  );
}
function Home() {
  return (
    <>
      <div className="hero">
        <div className="wrap">
          <div className="heroText">
            <div className="eyebrow">
              <i /> PERSONAL BANKING
            </div>
            <h1>
              Banking Beyond
              <br />
              <em>Boundaries.</em>
            </h1>
            <p>
              From your first savings account to your next big milestone, bank
              with confidence at every step.
            </p>
            <div className="actions">
              <Link className="btn" to="/apply/savings-account">
                Open an account <ArrowRight />
              </Link>
              <Link className="textlink" to="/personal">
                Explore products <ArrowUpRight />
              </Link>
            </div>
          </div>
          <CardArt />
        </div>
      </div>
      <div className="wrap">
        <section className="quick">
          {quick.map(([s, Icon, href]) => (
            <Link key={s} to={"/" + href}>
              <Icon strokeWidth={1.65} />
              {s}
            </Link>
          ))}
        </section>
        <div className="between featured">
          <div>
            <div className="eyebrow">FEATURED PRODUCTS</div>
            <h2>Banking for every goal</h2>
          </div>
          <Link to="/compare" className="textlink">
            Compare products <ArrowRight />
          </Link>
        </div>
        <div className="three">
          {choices.map(([tag, name, line, n], i) => {
            const Icon = [Landmark, ChartNoAxesCombined, HandCoins][i];
            return (
              <Link className="feature" key={tag} to={"/" + paths[n]}>
                <Icon />
                <small>{tag}</small>
                <h3>{name}</h3>
                <p>{line}</p>
                <span className="textlink">
                  Learn more <ArrowRight />
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </>
  );
}
function Apply({ product }: { product: string }) {
  const [branches, set] = useState<Branch[]>([]),
    [message, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    api("branches")
      .then(set)
      .catch((e) => fail(issue(e)));
  }, []);
  return message ? (
    <section className="panel">
      <BadgeCheck />
      <h2>{message}</h2>
      <p>
        Your selected branch will review the request. Save the reference for
        your records.
      </p>
      <Link to="/">Return home</Link>
    </section>
  ) : (
    <form
      className="panel stack"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        fail("");
        try {
          const data = Object.fromEntries(
            new FormData(e.currentTarget),
          ) as Record<string, any>;
          if (data.amount) {
            for (const key of ["amount", "income", "obligations"])
              if (data[key]) data[key] = paise(data[key]);
          }
          if (data.file?.size) {
            if (
              data.file.size > 49152 ||
              !["text/plain", "application/pdf"].includes(data.file.type)
            )
              throw Error(
                "Use a synthetic PDF or plain text file up to 48 KiB.",
              );
            data.evidence = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(Error("File unavailable"));
              reader.readAsDataURL(data.file);
            });
          }
          delete data.file;
          say((await api("apply", { ...data, product })).message);
        } catch (err) {
          fail(issue(err));
        } finally {
          wait(false);
        }
      }}
    >
      <h2>
        {product === "Contact" ? "Send a message" : "Apply for " + product}
      </h2>
      <small>
        Simulation only. Enter fictional details. Never include real identity or
        financial information.
      </small>
      <label>
        Full name
        <input required name="name" minLength={3} maxLength={90} />
      </label>
      <label>
        Email address
        <input type="email" required name="email" />
      </label>
      <label>
        Preferred branch
        <select name="branch" required>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}, {b.city}
            </option>
          ))}
        </select>
      </label>
      {product === "Joint" && (
        <label>
          Second holder’s verified customer ID
          <input name="joint" inputMode="numeric" required />
        </label>
      )}
      {["Fixed", "Recurring"].includes(product) && (
        <>
          <label>
            {product === "Fixed" ? "Principal" : "Monthly contribution"} (₹)
            <input name="amount" inputMode="decimal" required />
          </label>
          <label>
            Months
            <input name="months" type="number" min={1} max={120} required />
          </label>
          <small>
            After approval and activation, fund your deposit in personal
            banking.
          </small>
        </>
      )}
      {product.endsWith("loan") && (
        <>
          <label>
            Principal (₹)
            <input name="amount" required inputMode="decimal" />
          </label>
          <label>
            Months
            <input type="number" name="months" min={1} max={120} required />
          </label>
          <label>
            Monthly income (₹)
            <input name="income" required inputMode="decimal" />
          </label>
          <label>
            Other monthly repayments (₹)
            <input
              name="obligations"
              required
              inputMode="decimal"
              defaultValue="0"
            />
          </label>
        </>
      )}
      {product !== "Contact" && (
        <label>
          Synthetic evidence · optional PDF or text, 48 KiB max
          <input name="file" type="file" accept=".pdf,.txt" />
        </label>
      )}
      <label>
        Message
        <textarea
          name="message"
          required={product === "Contact"}
          maxLength={500}
        />
      </label>
      <label className="check">
        <input type="checkbox" required /> I consent to a simulated branch
        review.
      </label>
      {error && <div className="error">{error}</div>}
      <button disabled={busy}>
        {busy ? "Sending…" : "Submit request"} <ArrowRight />
      </button>
    </form>
  );
}
function Locator() {
  const [q, set] = useState(""),
    [branches, load] = useState<Branch[]>([]),
    [error, fail] = useState("");
  useEffect(() => {
    api("branches")
      .then(load)
      .catch((e) => fail(issue(e)));
  }, []);
  const rows = branches.filter((b) =>
    [b.name, b.code, b.city].join(" ").toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="stack">
      <input
        placeholder="Search branches"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      {!rows.length &&
        (error || (!branches.length ? "Loading…" : "No matching branches"))}
      {rows.map((b) => (
        <div className="panel" key={b.id}>
          <h3>
            {b.name} · {b.city}
          </h3>
          {b.code} · Monday to Friday, 10 am to 4 pm
        </div>
      ))}
    </div>
  );
}
function Page() {
  const path = useLocation().pathname.slice(1),
    apply = path.startsWith("apply/"),
    idx = paths.indexOf(path.replace("apply/", "")),
    product = products[idx];
  if (!path) return <Home />;
  const [title, copy] = product
    ? product.slice(1)
    : info[path] || ["Page unavailable", "Choose a service from the menu."];
  const indices =
    (
      {
        personal: [0, 2, 3, 4, 5, 7, 8],
        business: [1, 6],
        accounts: [0, 1, 2],
        deposits: [3, 4],
        loans: [5, 6],
        cards: [7, 8],
        compare: products.map((_, i) => i),
      } as Record<string, number[]>
    )[path] || [];
  return (
    <main className="wrap detail">
      <Link to="/">Home</Link> / {title}
      <h1>{title}</h1>
      <p>{copy}</p>
      {indices.length > 0 && (
        <div className="three">
          {indices.map((i) => (
            <Link className="feature" to={"/" + paths[i]} key={i}>
              <h3>{products[i][1]}</h3>
              <p>{products[i][3]}</p>
              <b>{products[i][4]}</b>
              <span className="textlink">
                Details <ArrowRight />
              </span>
            </Link>
          ))}
        </div>
      )}
      {product && (
        <div className="split">
          <section className="panel stack">
            <h2>Eligibility & features</h2>
            <p>{product[3]}</p>
            <b>{product[4]}</b>
            <p>{product[5]}</p>
            <details>
              <summary>How does review work?</summary>A branch employee checks
              the synthetic record before a manager reviews your application.
            </details>
            <details>
              <summary>What happens after approval?</summary>New applicants
              receive an account for activation at the branch. Sign in to fund a
              deposit or request customised loan terms.
            </details>
          </section>
          {apply ? (
            <Apply product={product[0]} />
          ) : (
            <div className="panel stack">
              <h2>Get started</h2>
              <Link className="btn" to={"/apply/" + path}>
                Start application <ArrowRight />
              </Link>
              <Link to="/compare">Compare products</Link>
            </div>
          )}
        </div>
      )}
      {path === "branches" && <Locator />}
      {["contact", "help"].includes(path) && <Apply product="Contact" />}
      {["login", "digital", "business", "personal", "security"].includes(
        path,
      ) && (
        <div className="actions">
          <a className="btn" href={portalUrl("personal")}>
            Personal login
          </a>
          <a className="btn light" href={portalUrl("business")}>
            Business login
          </a>
        </div>
      )}
    </main>
  );
}
function App() {
  return (
    <>
      <Header />
      <Page />
      <footer>
        <div className="wrap between">
          <Brand />
          <div className="actions">
            {["About", "Contact", "Help", "Security", "Branches", "Login"].map(
              (n) => (
                <Link key={n} to={"/" + n.toLowerCase()}>
                  {n}
                </Link>
              ),
            )}
          </div>
        </div>
        <div className="wrap">
          Fictional banking simulation · No real deposits, loans or payment
          services.
        </div>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
