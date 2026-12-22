import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.BUILD_TARGET === 'prod' ? 'prod' : 'dev';

export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __APP_CHANNEL__: JSON.stringify(target),
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
  },
  build: {
    outDir: target === 'prod' ? '../docs' : '../docs/dev',
    emptyOutDir: target === 'dev',
    sourcemap: false,
  },
});

