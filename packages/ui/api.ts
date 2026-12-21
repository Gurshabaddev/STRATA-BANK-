import type { Row } from "@strata/shared-types";
export async function api(
  path: string,
  body: Row = {},
  retry = true,
): Promise<any> {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Strata": "1" },
    body: JSON.stringify(body),
  });
  if (
    retry &&
    r.status === 401 &&
    !["verify", "login", "apply", "branches"].includes(path)
  ) {
    await api("refresh", {}, false);
    return api(path, body, false);
  }
  const out = await r
    .json()
    .catch(() => ({ error: "Banking service is unavailable." }));
  if (!r.ok || out.error) {
    if (path === "refresh") window.dispatchEvent(new Event("signedout"));
    throw Error(out.error || "Request failed");
  }
  return out;
}
