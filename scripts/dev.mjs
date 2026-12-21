import { nativeEnvironment } from "./native-env.mjs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createServer } from "vite";
const names = ["public", "personal", "business", "staff"];
const services = [],
  servers = [];
if (process.argv.includes("--native")) {
  process.loadEnvFile();
  for (const name of ["api", "worker"]) {
    const child = spawn(resolve(".local/" + name + ".exe"), [], {
      env: nativeEnvironment(name),
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("exit", (c) => console.log(name, "exit", c));
    services.push(child);
  }
}
if (!process.argv.includes("--api-only")) {
  for (const [idx, name] of names.entries()) {
    const server = await createServer({
      root: resolve("apps/web-" + name),
      server: {
        host: "127.0.0.1",
        port: 5173 + idx,
        strictPort: true,
        proxy: {
          "/api": {
            target: "http://127.0.0.1:8080",
            configure(proxy) {
              // Browser cookies are host scoped, so the four localhost ports need separate names.
              proxy.on("proxyReq", (up, req) => {
                const cookies = (req.headers.cookie || "")
                  .split(";")
                  .map((c) => c.trim())
                  .filter((c) => c.startsWith(name + "_"))
                  .map((c) => c.slice(name.length + 1))
                  .join("; ");
                up.setHeader("cookie", cookies);
              });
              proxy.on("proxyRes", (res) => {
                if (res.headers["set-cookie"])
                  res.headers["set-cookie"] = res.headers["set-cookie"].map(
                    (c) => name + "_" + c,
                  );
              });
            },
          },
        },
        fs: {
          allow: [
            resolve("apps/web-" + name),
            resolve("packages"),
            resolve("node_modules"),
          ],
          deny: [
            ".env",
            ".env.*",
            "**/.local/**",
            "*.{crt,pem,key}",
            "**/.git/**",
          ],
        },
      },
    });
    await server.listen();
    server.printUrls();
    servers.push(server);
  }
}
process.on("SIGINT", async () => {
  for (const c of services) c.kill();
  for (const s of servers) await s.close();
  process.exit();
});
