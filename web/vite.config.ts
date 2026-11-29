import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin API calls, so the API's SameSite=Strict session cookie works in development.
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } },
  },
  build: {
    rolldownOptions: {
      output: {
        // Split rarely-changing libraries into their own files so browsers cache them across
        // releases; the app code is then a small download after each change.
        codeSplitting: {
          groups: [
            { name: 'wallet', test: /node_modules[\\/](viem|wagmi|@wagmi|ox|abitype|@noble|@scure|@adraffy|isows|eventemitter3|mipd)/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler|@tanstack)[\\/]/ },
            { name: 'ui', test: /node_modules[\\/](lucide-react|clsx)[\\/]/ },
          ],
        },
      },
    },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    css: false,
  },
});
