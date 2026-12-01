'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { safeRelativePath, validateArchiveEntries, walkFiles, sha256 } = require('../scripts/backup-bundle');

test('safeRelativePath accepts normal relative paths', () => {
  assert.equal(safeRelativePath('uploads/project/plan.pdf'), true);
  assert.equal(safeRelativePath('database/portal.db'), true);
});

test('safeRelativePath rejects traversal and absolute paths', () => {
  for (const value of ['../secret', 'uploads/../../secret', '/etc/passwd', 'C:\\\\secret', 'uploads\\\\secret', '']) {
    assert.equal(safeRelativePath(value), false, value);
  }
});

test('archive listing rejects path traversal', () => {
  assert.throws(() => validateArchiveEntries(['./manifest.json', '../outside']), /Unsafe archive path/);
  assert.equal(validateArchiveEntries(['./manifest.json', './uploads/a.pdf']), true);
});

test('walkFiles inventories nested files with stable hashes and rejects symlinks', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-backup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'nested'));
  fs.writeFileSync(path.join(root, 'nested', 'a.txt'), 'hello');
  const files = walkFiles(root);
  assert.equal(files.length, 1);
  assert.equal(files[0].relative, 'nested/a.txt');
  assert.equal(files[0].sha256, sha256(Buffer.from('hello')));
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'outside');
  fs.symlinkSync(outside, path.join(root, 'link.txt'));
  assert.throws(() => walkFiles(root), /Symbolic links/);
});
