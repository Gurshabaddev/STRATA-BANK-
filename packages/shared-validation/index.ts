export function paise(value: string) {
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) throw Error("Enter rupees with up to two decimal places.");
  return String(BigInt(m[1]) * 100n + BigInt((m[2] || "").padEnd(2, "0")));
}
export function rupees(p: string | bigint) {
  const v = BigInt(p),
    a = v < 0n ? -v : v;
  return (
    (v < 0n ? "−" : "") +
    "₹" +
    (a / 100n).toLocaleString("en-IN") +
    "." +
    String(a % 100n).padStart(2, "0")
  );
}
export function date(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
export function rate(n: number) {
  return Math.trunc(n / 100) + "." + String(n % 100).padStart(2, "0") + "%";
}
export function issue(e: unknown) {
  return e instanceof Error ? e.message : "Please try again.";
}
