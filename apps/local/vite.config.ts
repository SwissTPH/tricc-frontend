import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { triccAppShell } from '@tricc/app-shell/vite'

export default defineConfig({
  // Served under a sub-path on GitHub Pages; `/` everywhere else.
  base: process.env.TRICC_BASE ?? '/',
  // The app's own files kept in the browser, so it also starts without a connection
  // (feature/20261223-offline-building-blocks.md). It talks to no server: nothing is excluded.
  plugins: [react(), tailwindcss(), triccAppShell()],
  server: { port: 5173, strictPort: true },
  build: { sourcemap: true },
})
