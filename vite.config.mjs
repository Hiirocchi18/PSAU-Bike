import { defineConfig } from "vite";
import { genieVitePlugin } from "./server/genieSessionService.mjs";

export default defineConfig({
  plugins: [genieVitePlugin()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
  },
});
