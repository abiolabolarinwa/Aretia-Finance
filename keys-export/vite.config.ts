import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Built into the website's public folder, so the site serves it at /keys without building it again.
export default defineConfig({
  plugins: [react()],
  base: '/keys/',
  build: { outDir: '../website/public/keys', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
