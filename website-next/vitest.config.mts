import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests for the plain-logic parts of the site (the sign-up form's rules, checks and saving). They run in Node, with no browser.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
