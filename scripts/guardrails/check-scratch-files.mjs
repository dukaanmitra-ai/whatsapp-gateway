#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const SCRATCH_PATTERNS = [
  /^patch/i,
  /^fix/i,
  /^enhance-/i,
  /^update-/i,
  /^test_.*\.py$/i,
];

// Root directories where ad-hoc scratch scripts are prohibited for newly added/modified files.
const MONITORED_ROOTS = new Set(['', 'apps/dukaanmitra-in-app']);

function getChangedFiles() {
  const args = process.argv.slice(2);
  let gitArgs;

  const baseIdx = args.indexOf('--base');
  if (baseIdx !== -1 && args[baseIdx + 1]) {
    const baseRef = args[baseIdx + 1];
    gitArgs = ['diff', '--name-only', '--diff-filter=AM', '-z', `${baseRef}...HEAD`];
  } else {
    // Default to staged newly added or modified files (pre-commit mode).
    gitArgs = ['diff', '--cached', '--name-only', '--diff-filter=AM', '-z'];
  }

  const output = execFileSync('git', gitArgs, { encoding: 'utf8' });
  return output.split('\0').filter(Boolean);
}

function isScratchFile(filePath) {
  const normalized = filePath.replace(/\\/g, '/');
  const dir = path.posix.dirname(normalized);
  const dirKey = dir === '.' ? '' : dir;
  if (!MONITORED_ROOTS.has(dirKey)) {
    return false;
  }
  const baseName = path.posix.basename(normalized);
  return SCRATCH_PATTERNS.some((pattern) => pattern.test(baseName));
}

try {
  const files = getChangedFiles();
  const violations = files.filter(isScratchFile);

  if (violations.length > 0) {
    console.error('\n[guardrails] Blocked: ad-hoc root scratch script(s) detected:');
    for (const file of violations) {
      console.error(`  - ${file}`);
    }
    console.error('\nRoot filenames matching patch*, fix*, enhance-*, update-*, or test_*.py are not allowed.');
    console.error('Remediation:');
    console.error('  1. Delete temporary scratch files, or move reusable utilities under scripts/.');
    console.error('  2. Unstage with: git reset HEAD <file>\n');
    process.exit(1);
  }
} catch (error) {
  console.error('[guardrails] Failed to inspect changed files for scratch scripts:', error.message);
  process.exit(1);
}
