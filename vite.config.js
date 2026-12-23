import { defineConfig } from 'vite';

// The site is served from https://arfzxck.github.io/f1-multiplayer-racing/, so built
// asset URLs need that prefix. Set VITE_BASE to override (for example "/" on a custom domain).
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.VITE_BASE || (command === 'build' || isPreview ? '/f1-multiplayer-racing/' : '/'),
  build: { target: 'es2020' },
  server: { host: true },
}));
