import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Browser reaches this dev server via SSH tunnel (-L 5173:127.0.0.1:5173).
// All /api calls (incl. SSE) are proxied to the FastAPI backend on :8800.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        // Default to localhost (native dev); in Docker the backend is another
        // container, so docker-compose sets VITE_PROXY_TARGET=http://backend:8800.
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:8800',
        changeOrigin: true,
      },
    },
  },
})
