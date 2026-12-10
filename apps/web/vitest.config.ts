import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname), "server-only": path.resolve(import.meta.dirname, "test/server-only.ts") } },
  // PROJECTS_URL=off: the CrossNav uses the list baked into vendor/brand, never the network.
  test: { environment: "node", include: ["test/**/*.test.ts"], env: { PROJECTS_URL: "off" } },
});
