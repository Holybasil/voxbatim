import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    /*
     * Restricting include is mandatory, not cosmetic. Vitest's default is
     * `**\/*.{test,spec}.?(c|m)[jt]s?(x)`, which matches scripts/lib/*.test.mjs — the node:test
     * suites. Vitest would load them and fail. The two runners split by directory:
     * scripts/ belongs to `node --test`, src/ belongs to vitest.
     */
    include: ["src/**/*.test.ts"],
    // Default already, kept as a statement of intent: nothing under src/ is tested against a DOM.
    // units-store takes its Storage by injection precisely so this can stay node.
    environment: "node",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)),
      "./settings.json": fileURLToPath(new URL("./shared/settings.test.json", import.meta.url)),
    },
  },
})
