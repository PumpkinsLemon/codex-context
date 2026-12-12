import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { root } from './files.mjs';
import { validatePlugin } from './check.mjs';

const { manifest, files } = await validatePlugin();
const destination = path.join(root, 'dist', 'marketplace');
const plugin = path.join(destination, 'plugins', manifest.name);
for (const file of files) {
  const target = path.join(plugin, file);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(root, file), target);
}
const catalog = {
  name: 'codex-context-local',
  interface: { displayName: 'Codex Context · 本地开发' },
  plugins: [{
    name: manifest.name, source: { source: 'local', path: `./plugins/${manifest.name}` },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: manifest.extensions['com.openai'].interface.category,
  }],
};
const catalogPath = path.join(destination, '.agents', 'plugins', 'marketplace.json');
await mkdir(path.dirname(catalogPath), { recursive: true });
await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
console.log(`Created ${catalogPath}\n\nTo install:\n  codex plugin marketplace add ./dist/marketplace\n  codex plugin add codex-context@codex-context-local`);
