const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('package.json defines valid gateway entrypoint and scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dukaanmitra-whatsapp-gateway');
  assert.equal(pkg.main, 'dist/gateway.js');
  assert.ok(pkg.scripts.build, 'build script must be defined');
  assert.ok(pkg.scripts.typecheck, 'typecheck script must be defined');
  assert.ok(pkg.scripts.test, 'test script must be defined');
});

test('compiled dist/gateway.js exists after build', () => {
  const distEntry = path.join(ROOT, 'dist', 'gateway.js');
  assert.ok(fs.existsSync(distEntry), 'dist/gateway.js must exist after npm run build');
  const content = fs.readFileSync(distEntry, 'utf8');
  assert.ok(content.length > 0, 'dist/gateway.js must be non-empty');
});
