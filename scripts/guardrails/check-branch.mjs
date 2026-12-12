#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

const PROTECTED_BRANCHES = new Set(['main', 'master']);

function getBranchName() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--branch');
  if (idx !== -1 && args[idx + 1]) {
    return args[idx + 1].trim();
  }
  return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
}

try {
  const branch = getBranchName();
  if (PROTECTED_BRANCHES.has(branch)) {
    console.error(`\n[guardrails] Direct pushes to '${branch}' are blocked.`);
    console.error('Remediation:');
    console.error('  1. Create a feature branch: git checkout -b feat/<short-description>');
    console.error('  2. Push your feature branch and open a Pull Request for review.\n');
    process.exit(1);
  }
} catch (error) {
  console.error('[guardrails] Failed to determine current branch:', error.message);
  process.exit(1);
}
