#!/usr/bin/env node
/* Builds dashboard/orbit.html: the template with the engine and the app inlined.
 * The same file is published as the live Artifact and opened locally as the offline copy. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const safe = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const html = read('src/template.html')
  .replace('/*ENGINE*/', () => safe(read('src/engine.js')))
  .replace('/*APP*/', () => safe(read('src/app.js')));
fs.mkdirSync(path.join(root, 'dashboard'), { recursive: true });
fs.writeFileSync(path.join(root, 'dashboard', 'orbit.html'), html);
// a standalone copy for opening straight from disk (adds the document skeleton the Artifact host normally adds)
fs.writeFileSync(path.join(root, 'dashboard', 'orbit-offline.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + html + '</body></html>');
console.log('dashboard/orbit.html', (html.length / 1024).toFixed(0) + ' KB');
