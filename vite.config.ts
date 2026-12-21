import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';

const ENGINE_FILES = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];

/** Copies the stockfish.js lite (single-thread) engine from node_modules into public/engine/ so it is served at `${BASE_URL}engine/`. */
function copyEngine(): Plugin {
  return {
    name: 'copy-stockfish-engine',
    buildStart() {
      mkdirSync('public/engine', { recursive: true });
      for (const f of ENGINE_FILES) {
        const src = `node_modules/stockfish/bin/${f}`;
        const dst = `public/engine/${f}`;
        if (!existsSync(src)) throw new Error(`Missing ${src}: run npm install`);
        if (!existsSync(dst) || statSync(dst).size !== statSync(src).size) copyFileSync(src, dst);
      }
    },
  };
}

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/chess-openings/' : '/',
  plugins: [copyEngine()],
  test: { include: ['tests/**/*.test.ts'] },
});
