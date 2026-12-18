import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Tauri expects a fixed port (1420) and does not use the browser's CORS policy.
export default defineConfig({
  // Relative base lets the static P0 shell open from file:// as well as Tauri's custom protocol.
  base: './',
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1'
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false
  }
});
