import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // tsconfig keeps jsx: "preserve" for Next; tests need a real JSX runtime.
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The archive spans 21 months (5,500+ updates); tests that render or
    // index every month need more than the 5s default on slower runners.
    testTimeout: 15000,
  },
});
