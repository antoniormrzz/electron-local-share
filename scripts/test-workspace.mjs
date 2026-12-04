import { mkdir, mkdtemp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export async function testDirectory(prefix) {
  const root = fileURLToPath(new URL('../.test-work/', import.meta.url));
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix + '-'));
}
