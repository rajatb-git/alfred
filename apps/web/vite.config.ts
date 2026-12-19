import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const server = process.env.ALFRED_SERVER ?? "http://127.0.0.1:4111";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
    // pnpm can install two copies of a package that differ only by peer types; one copy keeps
    // assistant-ui's React contexts shared between the app and its plugins.
    dedupe: [
      "react",
      "react-dom",
      "@assistant-ui/react",
      "@assistant-ui/core",
      "@assistant-ui/store",
    ],
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      "/api": { target: server, changeOrigin: false },
      "/auth": { target: server, changeOrigin: false },
      "/mastra": { target: server, changeOrigin: false },
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
