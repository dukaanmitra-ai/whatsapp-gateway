#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';

function resolvePython() {
  for (const candidate of ['python3', 'python']) {
    const res = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (res.status === 0) {
      return candidate;
    }
  }
  return null;
}

function getTargetFiles() {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf('--base');

  let candidates;
  if (baseIdx !== -1 && args[baseIdx + 1]) {
    const baseRef = args[baseIdx + 1];
    const output = execFileSync(
      'git',
      ['diff', '--name-only', '--diff-filter=AM', '-z', `${baseRef}...HEAD`],
      { encoding: 'utf8' }
    );
    candidates = output.split('\0').filter(Boolean);
  } else {
    candidates = args;
  }

  return candidates
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => f.startsWith('apps/ai-services/') && f.endsWith('.py') && fs.existsSync(f));
}

const files = getTargetFiles();
if (files.length === 0) {
  process.exit(0);
}

const pythonBin = resolvePython();
if (!pythonBin) {
  console.error('[guardrails] Python executable (python3/python) not found to compile-check:');
  for (const f of files) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

const result = spawnSync(pythonBin, ['-m', 'py_compile', ...files], { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('\n[guardrails] Python syntax check failed for staged files in apps/ai-services/.');
  process.exit(result.status ?? 1);
}
