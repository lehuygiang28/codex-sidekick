import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { 'bin/sidekick': 'bin/sidekick.ts' },
  platform: 'node',
  target: 'node22',
  format: 'esm',
  fixedExtension: false,
  sourcemap: true,
  dts: false,
});
