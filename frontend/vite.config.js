import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // arayüz testleri: npm run test (tarayıcı yerine jsdom)
  test: {
    environment: 'jsdom',
    setupFiles: './src/test-setup.js',
  },
})
