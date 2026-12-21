import { Link } from "react-router-dom";
import type { ReactNode } from "react";
export function Mark() {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="currentColor"
      width="39"
      height="39"
      aria-hidden="true"
    >
      <path d="M3 14 24 3l21 11-21 11z" />
      <path opacity=".8" d="m3 23 6-3 15 8 15-8 6 3-21 11z" />
      <path d="m3 32 6-3 15 8 15-8 6 3-21 11z" />
    </svg>
  );
}
export function Brand() {
  return (
    <Link className="brand" to="/">
      <Mark />
      <b>
        STRATA <span>BANK</span>
      </b>
    </Link>
  );
}
export function Panel({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="between">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function CardArt({ end = "4826" }: { end?: string }) {
  return (
    <div className="art" aria-hidden="true">
      <div className="orbit" />
      <div className="plastic gold">
        <CardFace end="7268" />
      </div>
      <div className="plastic blue">
        <CardFace end={end} />
      </div>
    </div>
  );
}
function CardFace({ end }: { end: string }) {
  return (
    <>
      <svg viewBox="0 0 400 250" className="silk">
        {Array.from({ length: 58 }, (_, n) => (
          <path
            key={n}
            d={
              "M-10 " +
              (226 + n * 2) +
              " C135 " +
              (75 + n * 4) +
              " 240 " +
              (375 - n * 4) +
              " 422 " +
              (-48 + n * 4)
            }
            stroke="currentColor"
            fill="none"
            strokeWidth=".65"
          />
        ))}
      </svg>
      <div className="bankmark">
        <Mark />
        STRATA BANK
      </div>
      <div className="chiprow">
        <svg viewBox="0 0 50 38" width="16%">
          <rect x="1" y="1" rx="6" width="48" height="36" fill="#e1c893" />
          <path
            d="M0 13h15l5-6h10l5 6h15M0 24h15l5 6h10l5-6h15M15 13v11m20-11v11M20 7V0m10 7V0m-10 30v8m10-8v8"
            stroke="#887147"
            fill="none"
          />
        </svg>
        <svg width="10%" viewBox="0 0 35 35">
          {[0, 1, 2, 3].map((i) => (
            <path
              key={i}
              d={
                "M" +
                (6 + i * 5) +
                " " +
                (12 - i * 3) +
                " q" +
                (4 + i * 2) +
                " " +
                (6 + i * 3) +
                " 0 " +
                (12 + i * 6)
              }
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="2"
            />
          ))}
        </svg>
      </div>
      <div className="digits">•••• &nbsp;•••• &nbsp;•••• &nbsp;{end}</div>
      <div className="edge">
        <small>PLATINUM</small>
        <i>debit</i>
      </div>
    </>
  );
}
export const portalUrl = (
  name: "personal" | "business" | "staff" | "public",
) =>
  location.hostname.endsWith("stratabank.local")
    ? "https://" +
      {
        personal: "online",
        business: "business",
        staff: "operations",
        public: "www",
      }[name] +
      ".stratabank.local"
    : location.protocol +
      "//" +
      location.hostname +
      ":" +
      { personal: 5174, business: 5175, staff: 5176, public: 5173 }[name];
