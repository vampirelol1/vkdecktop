import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { build as viteBuild } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function run() {
  fs.mkdirSync(path.join(rootDir, 'dist', 'main'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'dist', 'preload'), { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/main/index.ts')],
      outfile: path.join(rootDir, 'dist/main/index.cjs'),
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      bundle: true,
      sourcemap: true,
      external: ['electron', '@xhayper/discord-rpc'],
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/preload/shell-preload.ts')],
      outfile: path.join(rootDir, 'dist/preload/shell-preload.cjs'),
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      bundle: true,
      sourcemap: true,
      external: ['electron'],
    }),
  ]);

  await viteBuild({
    configFile: path.join(rootDir, 'vite.config.ts'),
  });

  console.log('Build completed successfully.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
