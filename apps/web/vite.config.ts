import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Other agent sites' browsers must be able to read the public agent files (spec 3.3).
// shortcut: CORS on every file of the dev and preview servers; the production host sets it for the agent files.
const headers = { "Access-Control-Allow-Origin": "*" };

export default defineConfig(({mode}) => ({
  define: { WORKSPACE_BUILD: JSON.stringify(mode === "workspace") },
  plugins: [react()],
  server: { headers },
  preview: { headers },
}));
