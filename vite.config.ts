import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and no clearing of its console output.
export default defineConfig({
  plugins: [react()],
  // MathJax reads its version with eval() when this is missing, which the app's CSP forbids.
  define: { PACKAGE_VERSION: JSON.stringify("3.2.1") },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "localhost",
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: ["es2021", "safari15", "chrome105"],
    // Sourcemaps would ship the full source in the app bundle; keep them out of release builds.
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: "jsdom",
  },
} as never);
