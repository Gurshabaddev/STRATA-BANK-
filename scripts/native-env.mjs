import { resolve } from "node:path";
// Keep migration credentials, legacy demo values and seed material out of services.
export function nativeEnvironment(service, env = process.env) {
  const common = {
    Path: resolve(".local/ucrt64/bin") + ";" + env.Path,
    SystemRoot: env.SystemRoot,
    DATABASE_URL: env.DATABASE_URL,
    REDIS_URL: env.REDIS_URL,
  };
  if (service === "worker") return common;
  if (service !== "api") throw Error("Unknown native service");
  return {
    ...common,
    ...Object.fromEntries(
      [
        "SIGN_KEY",
        "DELIVERY_KEY",
        "LOCAL_DEMO",
        "PROXY_KEY",
        "TLS_COOKIES",
        "STRATA_PORT",
        "ORIGINS",
      ]
        .filter((k) => env[k] !== undefined)
        .map((k) => [k, env[k]]),
    ),
  };
}
