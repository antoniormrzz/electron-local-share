// Forge bundles the main JavaScript into ASAR. The decoder needs its native
// libraries as real files for the specific OS and architecture running the build.
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

export async function stageImageWorker(desktop, resources) {
  const dir = path.join(resources, 'image-previews');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await cp(path.join(desktop, 'image-previews/worker.cjs'), path.join(dir, 'worker.cjs'));
  const require = createRequire(path.join(desktop, 'package.json'));
  const sharp = path.dirname(path.dirname(require.resolve('sharp')));
  const manifest = JSON.parse(await readFile(path.join(sharp, 'package.json'), 'utf8'));
  const fromSharp = createRequire(path.join(sharp, 'package.json'));
  const platform = process.platform + '-' + process.arch;
  const packages = [
    ['sharp', sharp],
    ...Object.keys(manifest.dependencies).map((name) => [
      name,
      path.dirname(fromSharp.resolve(name + '/package.json')),
    ]),
    ...Object.keys(manifest.optionalDependencies)
      .filter((name) => name.endsWith('-' + platform))
      .map((name) => [name, path.dirname(fromSharp.resolve(name + '/package'))]),
  ];
  for (const [name, source] of packages) {
    await cp(source, path.join(dir, 'node_modules', name), {
      recursive: true,
      dereference: true,
      filter: (file) => path.basename(file) !== 'node_modules',
    });
  }
}
