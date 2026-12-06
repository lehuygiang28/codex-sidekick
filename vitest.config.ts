import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'hono/jsx' } },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 15_000,
    unstubEnvs: true,
    unstubGlobals: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      autoAttachSubprocess: true,
      // Include bundled subprocess scripts so V8 can map them back to TypeScript.
      include: ['bin/**/*.ts', 'src/**/*.{ts,tsx}', 'dist/**/*.js'],
      reporter: ['text', 'html'],
      thresholds: { 100: true, perFile: true },
    },
  },
});
