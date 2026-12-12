import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const topFiles = ['plugin.json', 'mcp.json', '.mcp.json', '.codex-plugin/plugin.json', 'package.json', 'cli.mjs', 'README.md', 'README.zh-CN.md', 'LICENSE'];
const directories = ['assets', 'server', 'web', 'skills', 'scripts', 'tests'];
export async function packageFiles() {
  const files = [...topFiles];
  const walk = async dir => {
    for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(`Symlink is not permitted in plugin: ${dir}/${entry.name}`);
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) await walk(relative);
      else if (entry.isFile()) files.push(relative);
    }
  };
  for (const dir of directories) await walk(dir);
  return files.sort();
}
