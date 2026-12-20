/// <reference types="node" />
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Tells the service worker exactly which built files to save for offline use, and gives
 * every build its own cache name so an update replaces the old copy cleanly.
 * Large optional files (the on-device AI engine) are saved the first time they're used instead.
 */
function precache(): Plugin {
  let outDir = 'dist';
  return {
    name: 'recto-precache',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(relative(outDir, full).split('\\').join('/'));
        }
      };
      walk(outDir);
      const list = files.filter((f) => f !== 'sw.js' && statSync(join(outDir, f)).size < 3_000_000).sort();
      const version = files
        .filter((f) => f.startsWith('assets/'))
        .sort()
        .join('|') + readFileSync(join(outDir, 'sw.js'), 'utf8');
      let hash = 0;
      for (let i = 0; i < version.length; i++) hash = (hash * 31 + version.charCodeAt(i)) | 0;
      const sw = join(outDir, 'sw.js');
      writeFileSync(
        sw,
        readFileSync(sw, 'utf8')
          .replace("'recto-dev'", `'recto-${(hash >>> 0).toString(36)}'`)
          .replace('[/* PRECACHE */]', JSON.stringify(['./', ...list.filter((f) => f !== 'index.html')])),
      );
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the app from /recto/; locally it lives at /.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), precache()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
} as any);
