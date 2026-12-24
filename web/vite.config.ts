import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Relative asset paths, so the build works from any folder or sub-path.
export default defineConfig({ base: "./", plugins: [react()], build: { chunkSizeWarningLimit: 1500 } });
