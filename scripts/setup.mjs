import {
  existsSync,
  appendFileSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
mkdirSync(".local", { recursive: true });
const secret = () => randomBytes(32).toString("hex");
if (!existsSync(".env")) {
  const pg = secret(),
    redis = secret(),
    app = secret();
  writeFileSync(
    ".env",
    [
      "POSTGRES_PASSWORD=" + pg,
      "APP_PASSWORD=" + app,
      "REDIS_PASSWORD=" + redis,
      "DATABASE_URL=postgresql://strata:" + app + "@127.0.0.1:55432/postgres",
      "ADMIN_URL=postgresql://postgres:" + pg + "@127.0.0.1:55432/postgres",
      "REDIS_URL=tcp://default:" + redis + "@127.0.0.1:56379",
      "SIGN_KEY=" + secret(),
      "LOCAL_DEMO=1",
      "ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5176,http://127.0.0.1:5173,http://127.0.0.1:5174,http://127.0.0.1:5175,http://127.0.0.1:5176",
    ].join("\n") + "\n",
    { mode: 0o600, flag: "wx" },
  );
  console.log("Created local secrets in .env");
}

for (const key of ["DELIVERY_KEY", "PROXY_KEY", "DEMO_ROOT"]) {
  if (
    !readFileSync(".env", "utf8")
      .split(/\r?\n/)
      .some((s) => s.startsWith(key + "="))
  )
    appendFileSync(".env", "\n" + key + "=" + secret() + "\n");
}
