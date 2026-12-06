import { readFile } from 'node:fs/promises';
const root = new URL('../../../', import.meta.url);
const read = (file) => readFile(new URL(file, root), 'utf8');
const { version } = JSON.parse(await read('package.json'));
const expected = 'v' + version;
const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME;
if (tag !== expected || !/^v\d+\.\d+\.\d+$/.test(tag))
  throw new Error(`Expected release tag ${expected}, received ${tag}.`);
for (const dir of ['apps/desktop', 'apps/remote', 'libs/protocol'])
  if (JSON.parse(await read(dir + '/package.json')).version !== version)
    throw new Error(`Version mismatch in ${dir}.`);
if (!(await read(`docs/releases/${tag}.md`)).trim()) throw new Error('Missing release notes.');
console.info(`Verified ${tag}, four package versions and release notes.`);
