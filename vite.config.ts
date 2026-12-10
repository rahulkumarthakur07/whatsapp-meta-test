import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    port: 5173,
    // Local playground: allow ngrok / tunnel Host headers
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/webhooks': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/auth': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
