#!/usr/bin/env node
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(process.cwd(), 'components');

if (!existsSync(root)) {
  console.log('No components/ directory found; nothing to check.');
  process.exit(0);
}

function walk(dir) {
  const entries = readdirSync(dir);
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      files.push(...walk(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

const missing = [];
let checked = 0;

for (const file of walk(root)) {
  if (!file.endsWith('.tsx')) continue;
  const base = file.slice(file.lastIndexOf('/') + 1);
  if (base === 'index.ts') continue;
  if (base.endsWith('.test.tsx') || base.endsWith('.stories.tsx')) continue;

  checked += 1;
  const story = file.replace(/\.tsx$/, '.stories.tsx');
  if (!existsSync(story)) {
    missing.push({
      component: relative(process.cwd(), file),
      story: relative(process.cwd(), story),
    });
  }
}

if (missing.length > 0) {
  console.error('Missing sibling story files:');
  for (const item of missing) {
    console.error(`  ${item.component} -> expected ${item.story}`);
  }
  console.error(`${missing.length} component file(s) have no story out of ${checked} checked.`);
  process.exit(1);
}

console.log(`All ${checked} component file(s) have a sibling story.`);
