import { defineConfig } from 'vite';

// The site is served from https://arfzxck.github.io/f1-multiplayer-racing/, so built
// asset URLs need that prefix. Set VITE_BASE to override (for example "/" on a custom domain).
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.VITE_BASE || (command === 'build' || isPreview ? '/f1-multiplayer-racing/' : '/'),
  build: {
    target: 'es2020',
    // The 3D engine and the Supabase library in files of their own: they rarely change,
    // so after an update of the game browsers keep them from the cache.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 800,
  },
  server: { host: true },
}));
