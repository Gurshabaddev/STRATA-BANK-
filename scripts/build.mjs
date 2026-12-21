import { build } from "vite";
import { resolve } from "node:path";
for (const name of ["public", "personal", "business", "staff"]) {
  console.log("Building", name);
  await build({
    root: resolve("apps/web-" + name),
    logLevel: "warn",
    build: {
      rollupOptions: {
        onwarn(warning, log) {
          if (
            warning.code === "MODULE_LEVEL_DIRECTIVE" &&
            warning.message.includes("use client")
          )
            return;
          log(warning);
        },
      },
    },
  });
}
