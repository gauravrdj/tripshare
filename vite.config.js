import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Prepare these up front so the first visit in dev mode doesn't reload mid-way.
  optimizeDeps: { include: ['qrcode', 'react', 'react-dom/client', 'lucide-react'] },
  server: {
    watch: { ignored: ['**/.demo-data/**'] },
  },
});
