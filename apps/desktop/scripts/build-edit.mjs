import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(desktop, 'resources');
mkdirSync(output, { recursive: true });
const windows = process.platform === 'win32';
const source = path.join(desktop, 'native', windows ? 'edit-win.c' : 'edit-posix.c');
const binary = path.join(output, windows ? 'givetron-edit.exe' : 'givetron-edit');
if (
  (statSync(binary, { throwIfNoEntry: false })?.mtimeMs ?? 0) <
  Math.max(statSync(source).mtimeMs, statSync(fileURLToPath(import.meta.url)).mtimeMs)
) {
  if (windows) {
    // The bundled LLVM compiler in Visual Studio also discovers the Windows SDK.
    execFileSync('clang-cl', ['/nologo', '/O2', source, '/Fe:' + binary], {
      cwd: output,
      stdio: 'inherit',
    });
  } else {
    const architecture = process.platform === 'darwin' ? ['-arch', 'arm64', '-arch', 'x86_64'] : [];
    execFileSync('cc', [...architecture, '-O2', '-std=c11', source, '-o', binary], {
      stdio: 'inherit',
    });
  }
}
