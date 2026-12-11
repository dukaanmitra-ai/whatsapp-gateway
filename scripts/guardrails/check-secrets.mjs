#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_ENV_NAMES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
  '.env.defaults',
]);

const SKIP_CONTENT_FILES = new Set([
  'package-lock.json',
  'bun.lock',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

const SELF_RELATIVE_PATH = 'scripts/guardrails/check-secrets.mjs';
const MAX_SCAN_BYTES = 1024 * 1024; // 1 MiB

const SECRET_RULES = [
  {
    name: 'Private Key Header',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    name: 'AWS Access Key ID',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: 'GitHub Personal Access Token',
    regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/,
  },
  {
    name: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/,
  },
  {
    name: 'Live Provider Secret Key',
    regex: /\b(?:sk-live-[A-Za-z0-9]{16,}|sk-proj-[A-Za-z0-9\-_]{20,}|sk-ant-[A-Za-z0-9\-_]{20,}|rk_live_[A-Za-z0-9]{20,})\b/,
  },
  {
    name: 'Razorpay Live Key',
    regex: /\brzp_live_[A-Za-z0-9]{14,}\b/,
  },
  {
    name: 'Slack Token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
];

function parseMode() {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf('--base');
  if (baseIdx !== -1 && args[baseIdx + 1]) {
    return { mode: 'base', baseRef: args[baseIdx + 1] };
  }
  return { mode: 'staged', baseRef: null };
}

function getChangedFiles({ mode, baseRef }) {
  const gitArgs =
    mode === 'base'
      ? ['diff', '--name-only', '--diff-filter=AM', '-z', `${baseRef}...HEAD`]
      : ['diff', '--cached', '--name-only', '--diff-filter=AM', '-z'];

  const output = execFileSync('git', gitArgs, { encoding: 'utf8' });
  return output.split('\0').filter(Boolean);
}

function readFileBuffer(filePath, mode) {
  if (mode === 'staged') {
    return execFileSync('git', ['show', `:${filePath}`], { maxBuffer: 10 * 1024 * 1024 });
  }
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) {
    return null;
  }
  return fs.readFileSync(filePath);
}

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

try {
  const options = parseMode();
  const files = getChangedFiles(options);
  const violations = [];

  for (const rawFile of files) {
    const filePath = rawFile.replace(/\\/g, '/');
    const baseName = path.posix.basename(filePath);

    if ((baseName === '.env' || baseName.startsWith('.env.')) && !ALLOWED_ENV_NAMES.has(baseName)) {
      violations.push({
        file: filePath,
        reason: 'Local environment file (.env) must not be committed',
      });
      continue;
    }

    if (baseName === 'firebase-applet-config.json') {
      violations.push({
        file: filePath,
        reason: 'Local Firebase config (firebase-applet-config.json) must not be committed',
      });
      continue;
    }

    if (filePath === SELF_RELATIVE_PATH || SKIP_CONTENT_FILES.has(baseName)) {
      continue;
    }

    const buf = readFileBuffer(filePath, options.mode);
    if (!buf || buf.length === 0 || buf.length > MAX_SCAN_BYTES || isBinaryBuffer(buf)) {
      continue;
    }

    const content = buf.toString('utf8');
    for (const rule of SECRET_RULES) {
      if (rule.regex.test(content)) {
        violations.push({
          file: filePath,
          reason: `Potential secret detected (${rule.name})`,
        });
      }
    }
  }

  if (violations.length > 0) {
    console.error('\n[guardrails] Blocked: secret or environment file detected:');
    for (const v of violations) {
      console.error(`  - ${v.file}: ${v.reason}`);
    }
    console.error('\nRemediation:');
    console.error('  1. Remove secrets from tracked files and store them in .env or your secret manager.');
    console.error('  2. Unstage sensitive files with: git reset HEAD <file>');
    console.error('  3. If a real key was exposed, rotate it immediately.\n');
    process.exit(1);
  }
} catch (error) {
  console.error('[guardrails] Failed to run secret/env guard:', error.message);
  process.exit(1);
}
