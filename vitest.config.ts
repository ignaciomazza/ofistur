import path from "path";
import type { ViteUserConfig } from "vitest/config";

export default {
  test: {
    environment: "node",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
} satisfies ViteUserConfig;
