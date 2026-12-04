import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const directory = path.resolve(process.argv[2] || 'apps/desktop/out/make');
const paths = (await readdir(directory, { recursive: true }))
  .filter((name) => /\.(zip|dmg|deb|rpm)$/i.test(name))
  .sort();
if (!paths.length) throw new Error('No distribution packages found.');
const sums = [];
for (const name of paths) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path.join(directory, name))) hash.update(bytes);
  sums.push(hash.digest('hex') + '  ' + name.split(path.sep).join('/'));
}
await writeFile(path.join(directory, 'SHA256SUMS'), sums.join('\n') + '\n');
console.log(`Wrote SHA256SUMS for ${sums.length} package(s).`);
