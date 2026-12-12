#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const JS_EXTS = new Set(['.js', '.mjs', '.cjs']);
const LINT_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const TS_EXTS = new Set(['.ts', '.tsx']);

function binPath(dir, name) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  const candidate = path.join(dir, 'node_modules', '.bin', `${name}${ext}`);
  return fs.existsSync(candidate) ? candidate : null;
}

function runTool(cmd, args, cwd = process.cwd()) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return res.status ?? 1;
}

const stagedFiles = process.argv
  .slice(2)
  .map((f) => f.replace(/\\/g, '/'))
  .filter((f) => fs.existsSync(f) && LINT_EXTS.has(path.extname(f).toLowerCase()));

if (stagedFiles.length === 0) {
  process.exit(0);
}

// 1. Fast Node.js syntax check for plain JS/MJS/CJS files.
for (const file of stagedFiles) {
  if (JS_EXTS.has(path.extname(file).toLowerCase())) {
    const status = runTool(process.execPath, ['--check', file]);
    if (status !== 0) {
      console.error(`\n[guardrails] JavaScript syntax check failed for ${file}`);
      process.exit(status);
    }
  }
}

// 2. Root ESLint on staged files when configured and installed.
const rootEslint = binPath(process.cwd(), 'eslint');
const hasRootEslintConfig =
  fs.existsSync('eslint.config.js') ||
  fs.existsSync('eslint.config.mjs') ||
  fs.existsSync('eslint.config.cjs') ||
  fs.existsSync('.eslintrc.json') ||
  fs.existsSync('.eslintrc.js');

if (rootEslint && hasRootEslintConfig) {
  const rootFiles = stagedFiles.filter((f) => !f.startsWith('apps/'));
  if (rootFiles.length > 0) {
    const status = runTool(rootEslint, ['--no-warn-ignored', ...rootFiles]);
    if (status !== 0) {
      process.exit(status);
    }
  }
}

// 3. Root TypeScript check when tsconfig.json is present and staged TS files exist.
const hasRootTsFiles = stagedFiles.some(
  (f) => !f.startsWith('apps/') && TS_EXTS.has(path.extname(f).toLowerCase())
);
const rootTsc = binPath(process.cwd(), 'tsc');
if (hasRootTsFiles && rootTsc && fs.existsSync('tsconfig.json')) {
  const status = runTool(rootTsc, ['--noEmit']);
  if (status !== 0) {
    process.exit(status);
  }
}

// 4. Monorepo workspace checks for staged files under apps/*.
const workspaceDirs = ['apps/mitra-os-web', 'apps/core-engine', 'apps/dukaan-in-next'];
for (const wsDir of workspaceDirs) {
  if (!fs.existsSync(wsDir)) continue;

  const wsFiles = stagedFiles
    .filter((f) => f.startsWith(`${wsDir}/`))
    .map((f) => f.slice(wsDir.length + 1));

  if (wsFiles.length === 0) continue;

  const wsEslint = binPath(wsDir, 'eslint') || rootEslint;
  const hasWsEslintConfig =
    fs.existsSync(path.join(wsDir, 'eslint.config.js')) ||
    fs.existsSync(path.join(wsDir, 'eslint.config.mjs')) ||
    fs.existsSync(path.join(wsDir, '.eslintrc.json'));

  if (wsEslint && hasWsEslintConfig) {
    const status = runTool(wsEslint, ['--no-warn-ignored', ...wsFiles], wsDir);
    if (status !== 0) {
      process.exit(status);
    }
  }

  const hasWsTsFiles = wsFiles.some((f) => TS_EXTS.has(path.extname(f).toLowerCase()));
  const wsTsc = binPath(wsDir, 'tsc') || rootTsc;
  if (hasWsTsFiles && wsTsc && fs.existsSync(path.join(wsDir, 'tsconfig.json'))) {
    const status = runTool(wsTsc, ['--noEmit'], wsDir);
    if (status !== 0) {
      process.exit(status);
    }
  }
}
