import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './', // relative asset paths so the build also loads inside the Electron shell (file://)
  server: { port: 5173, host: '127.0.0.1' },
})
