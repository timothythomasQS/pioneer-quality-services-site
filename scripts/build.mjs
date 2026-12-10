import { mkdir, rm, copyFile, cp } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
for (const file of ['index.html', 'logo.png', 'favicon.svg', '_headers', '_routes.json']) {
  await copyFile(file, `dist/${file}`);
}
await cp('employees', 'dist/employees', { recursive: true });
