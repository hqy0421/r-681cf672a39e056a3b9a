import { spawnSync } from 'node:child_process';
import { mkdir, readdir, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog } from '../src/catalog/workspace.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');

async function filesUnder(directory) {
  const from = await readdir(directory, { withFileTypes: true });
  const branches = await Promise.all(from.map(value => {
    const path = join(directory, value.name);
    return value.isDirectory() ? filesUnder(path) : [path];
  }));
  return branches.flat();
}

const production = await filesUnder(join(root, 'src'));
const fixtures = await filesUnder(join(root, 'fixtures'));
const files = [join(root, 'app.mjs'), join(root, 'package.json'), ...production, ...fixtures].sort();
for (const file of files) {
  if (/\.m?js$/.test(file)) {
    const compiled = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit', windowsHide: true });
    if (compiled.error) throw compiled.error;
    if (compiled.status !== 0) process.exit(compiled.status ?? 1);
  }
  const target = join(output, relative(root, file));
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
}
const catalog = await openCatalog();
const summary = {
  files: files.length,
  versions: catalog.describe().versions.map(({ id, hash }) => ({ id, hash })),
  scenes: catalog.describe().scenarios.map(({ id }) => id),
};
await writeFile(join(output, 'build.json'), JSON.stringify(summary, null, 2) + '\n');
console.log('Built ' + summary.files + ' files for ' + summary.scenes.length + ' scenes in dist/.');
