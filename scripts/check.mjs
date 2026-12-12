import { readFile, access, realpath } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { root, packageFiles } from './files.mjs';

export async function validatePlugin({ syntax = true } = {}) {
  const files = await packageFiles();
  const json = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));
  const manifest = await json('plugin.json');
  const legacy = await json('.codex-plugin/plugin.json');
  const mcp = await json('mcp.json');
  const legacyMcp = await json('.mcp.json');
  const pkg = await json('package.json');
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.match(manifest.name, /^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.name, legacy.name); assert.equal(manifest.name, pkg.name);
  assert.equal(manifest.version, legacy.version); assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.extensions['com.openai'].interface, legacy.interface);
  assert.equal(manifest.extensions['com.openai'].requires_local_executor, true);
  assert.ok([...legacy.interface.shortDescription].length <= 30);
  for (const key of ['logo', 'composerIcon']) await access(path.join(root, legacy.interface[key]));
  const server = mcp.mcpServers['codex-context'];
  assert.equal(server.type, 'stdio'); assert.equal(server.command, 'node');
  const { type, ...compatible } = server;
  assert.deepEqual(compatible, legacyMcp.mcpServers['codex-context']);
  for (const arg of server.args) await access(arg.replace('${PLUGIN_ROOT}', root));
  assert.equal(legacy.mcpServers, './.mcp.json'); assert.equal(legacy.skills, './skills/');
  const skills = files.filter(f => /^skills\/[^/]+\/SKILL\.md$/.test(f));
  assert.ok(skills.length > 0);
  for (const file of skills) {
    const text = await readFile(path.join(root, file), 'utf8');
    assert.ok(Buffer.byteLength(text) <= 1024 * 1024);
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert.ok(header, `Missing skill frontmatter: ${file}`);
    // This package uses only simple YAML scalar strings; reject unsupported syntax.
    const metadata = {};
    for (const line of header[1].split(/\r?\n/)) {
      const entry = line.match(/^([a-z_]+): ([^\n]+)$/);
      assert.ok(entry, `Invalid frontmatter: ${file}`);
      metadata[entry[1]] = entry[2];
    }
    assert.equal(metadata.name, file.split('/')[1]); assert.ok(metadata.description?.trim());
  }
  if (syntax) for (const file of files.filter(f => /\.(?:mjs|js)$/.test(f))) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${file}: ${result.stderr}`);
  }
  return { manifest, files };
}

if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) {
  const { manifest, files } = await validatePlugin();
  console.log(`Validated ${manifest.name}@${manifest.version}: ${files.length} files, manifests, MCP config, skill metadata and JavaScript syntax.`);
}
