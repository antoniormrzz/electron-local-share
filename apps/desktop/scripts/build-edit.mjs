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
if ((statSync(binary, { throwIfNoEntry: false })?.mtimeMs ?? 0) < statSync(source).mtimeMs) {
  if (windows) {
    // The bundled LLVM compiler in Visual Studio also discovers the Windows SDK.
    execFileSync('clang-cl', ['/nologo', '/O2', source, '/Fe:' + binary], {
      cwd: output,
      stdio: 'inherit',
    });
  } else {
    execFileSync('cc', ['-O2', '-std=c11', source, '-o', binary], { stdio: 'inherit' });
  }
}
