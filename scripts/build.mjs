import { mkdir, rm, copyFile, cp } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
for (const file of ['index.html', 'logo.png', 'favicon.svg', '_headers', '_routes.json']) {
  await copyFile(file, `dist/${file}`);
}
await cp('employees', 'dist/employees', { recursive: true });

// Keep HTML, JavaScript modules, and styles from the same release together.
const { readFile, writeFile } = await import('node:fs/promises');
const { createHash } = await import('node:crypto');
const assets = ['hub.js', 'catalog.js', 'settings-ui.js', 'hub.css'];
const version = createHash('sha256');
for (const asset of assets) version.update(await readFile(`employees/${asset}`));
const revision = version.digest('hex').slice(0, 16);
const hub = await readFile('dist/employees/hub.js', 'utf8');
await writeFile('dist/employees/hub.js', hub.replace("from './catalog.js'", `from './catalog.js?v=${revision}'`).replace("from './settings-ui.js'", `from './settings-ui.js?v=${revision}'`));
for (const page of ['dist/employees/index.html', 'dist/employees/privacy/index.html']) {
  let html = await readFile(page, 'utf8');
  for (const asset of assets) html = html.replaceAll(`/employees/${asset}`, `/employees/${asset}?v=${revision}`);
  await writeFile(page, html);
}
