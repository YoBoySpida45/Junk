import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  // The historical CSV is bundled raw so the app works offline; it makes one large chunk.
  // Fonts are inlined so the build is self-contained (works offline and when embedded).
  build: { chunkSizeWarningLimit: 3500, assetsInlineLimit: 25000 },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 120000,
  },
} as any);
