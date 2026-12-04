import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vercel builds the SPA alone (dist/) and the API separately (scripts/build-vercel.mjs);
// everywhere else the Cloudflare plugin builds and serves the SPA and the Worker together.
const vercel = process.env.ACS_TARGET === 'vercel';

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(vercel ? [] : [cloudflare()])],
  // Bind IPv4 loopback explicitly: the default `localhost` can resolve to ::1 only, which makes
  // http://localhost:5173 and http://127.0.0.1:5173 fail in browsers/proxies that try IPv4 first.
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 1500 },
});
