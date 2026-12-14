'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { parseVersion, compileRange, selectRelease } = require('../src/version.cjs');
const { platformAsset, checksumFor, sha256, verifyChecksum, listReleases,
  findAsset, download, unpack, install } = require('../src/index.cjs');
const exec = promisify(execFile);

const release = (tag, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, ...extra });

test('stable version resolution is numeric and excludes drafts and prereleases', () => {
  const releases = [release('v0.2.9'), release('v0.2.10'), release('v9.0.0', { draft: true }),
    release('v8.0.0', { prerelease: true }), release('v2.0.0-beta.1'), release('v1.0.0')];
  for (const [range, expected] of Object.entries({
    latest: 'v1.0.0', '0.2': 'v0.2.10', 'v0.2.9': 'v0.2.9',
    '^0.2.0': 'v0.2.10', '~0.2': 'v0.2.10',
    '>=0.2.9 <1': 'v0.2.10', '0.2.x || 1.x': 'v1.0.0',
    '0.2.0 - 0.2.9': 'v0.2.9', '<=0.2': 'v0.2.10',
  })) assert.equal(selectRelease(releases, range).tag_name, expected);
  assert.throws(() => selectRelease(releases, '2.x'), /No published/);
  assert.throws(() => compileRange('bogus'), /Unsupported/);
  assert.throws(() => compileRange('1 || '), /Empty/);
  assert.equal(compileRange('^0.0.3')(parseVersion('0.0.4')), false);
  assert.equal(compileRange('^0.0')(parseVersion('0.0.9')), true);
  assert.equal(compileRange('>1.2')(parseVersion('1.3.0')), true);
  assert.equal(parseVersion('v01.0.0'), null);
});

test('platform asset names match Tuki release.py', () => {
  const targets = [
    ['linux', 'x64', 'x86_64-unknown-linux-gnu', '.tar.gz'],
    ['linux', 'arm64', 'aarch64-unknown-linux-gnu', '.tar.gz'],
    ['darwin', 'x64', 'x86_64-apple-darwin', '.tar.gz'],
    ['darwin', 'arm64', 'aarch64-apple-darwin', '.tar.gz'],
    ['win32', 'x64', 'x86_64-pc-windows-msvc', '.zip'],
  ];
  for (const [platform, arch, target, ext] of targets) {
    assert.deepEqual(platformAsset(platform, arch), {
      target, archive: 'tuki-' + target + ext, binary: platform === 'win32' ? 'tuki.exe' : 'tuki',
    });
  }
  assert.throws(() => platformAsset('win32', 'arm64'), /Unsupported/);
});

test('manifest selects a unique exact filename', () => {
  const digest = 'a'.repeat(64);
  assert.equal(checksumFor(digest + '  file.zip\r\n', 'file.zip'), digest);
  assert.equal(checksumFor(digest.toUpperCase() + ' *file.zip\n', 'file.zip'), digest);
  assert.throws(() => checksumFor(digest + '  other.zip', 'file.zip'), /exactly one/);
  assert.throws(() => checksumFor((digest + '  file.zip\n').repeat(2), 'file.zip'), /exactly one/);
  assert.throws(() => findAsset({ assets: [] }, 'file.zip'), /Missing/);
});

test('API paginates and passes token only to GitHub API requests', async () => {
  const seen = [];
  const fetcher = async (url, options) => {
    seen.push(url);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    return Response.json(seen.length === 1 ? Array(100).fill(release('v0.1.0')) : [release('v0.2.0')]);
  };
  assert.equal((await listReleases('test-token', fetcher)).length, 101);
  assert.equal(seen.length, 2);
  assert.match(seen[1], /page=2$/);
  await assert.rejects(listReleases('', async () => new Response('', { status: 403 })), /HTTP 403/);
});

test('download and digest verification fail closed', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'setup-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const file = path.join(temp, 'file');
  await download({ id: 1, name: 'file', size: 3 }, file, '', async (url, options) => {
    assert.match(url, /\/releases\/assets\/1$/);
    assert.equal(options.headers.Authorization, undefined);
    return new Response('abc');
  });
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  assert.equal(await sha256(file), digest);
  await verifyChecksum(file, digest);
  await assert.rejects(verifyChecksum(file, '0'.repeat(64)), /SHA-256 mismatch/);
  await assert.rejects(download({ id: 1, name: 'file' }, path.join(temp, 'json'), '',
    async () => Response.json({ id: 1 })), /metadata instead/);
});

test('extract release-format archive, including license and notices', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'setup-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const { archive, binary } = platformAsset();
  const source = path.join(temp, 'src');
  await fs.mkdir(source);
  for (const name of [binary, 'LICENSE', 'THIRD_PARTY_NOTICES.md']) await fs.writeFile(path.join(source, name), name);
  const archivePath = path.join(temp, archive);
  if (process.platform === 'win32') {
    await exec('tar', ['-a', '-cf', archivePath, '-C', source, binary, 'LICENSE', 'THIRD_PARTY_NOTICES.md']);
  } else {
    await exec('tar', ['-czf', archivePath, '-C', source, binary, 'LICENSE', 'THIRD_PARTY_NOTICES.md']);
  }
  const dest = path.join(temp, 'dest');
  const executable = await unpack(archivePath, dest, binary);
  assert.equal(await fs.readFile(executable, 'utf8'), binary);
  assert.equal(await fs.readFile(path.join(dest, 'LICENSE'), 'utf8'), 'LICENSE');
  assert.equal(await fs.readFile(path.join(dest, 'THIRD_PARTY_NOTICES.md'), 'utf8'), 'THIRD_PARTY_NOTICES.md');
  if (process.platform !== 'win32') assert.equal((await fs.stat(executable)).mode & 0o777, 0o755);
});

test('install verifies fixture release, populates and reuses cache', { skip: process.platform === 'win32' }, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'setup-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const { archive, binary } = platformAsset();
  const source = path.join(temp, 'src');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, binary), '#!/bin/sh\nprintf "tuki 0.1.0\\n"\n', { mode: 0o755 });
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await fs.writeFile(path.join(source, name), name);
  const archivePath = path.join(temp, archive);
  await exec('tar', ['-czf', archivePath, '-C', source, binary, 'LICENSE', 'THIRD_PARTY_NOTICES.md']);
  const bytes = await fs.readFile(archivePath);
  const manifest = (await sha256(archivePath)) + '  ' + archive + '\n';
  const metadata = release('v0.1.0', { assets: [
    { id: 1, name: archive, size: bytes.length }, { id: 2, name: 'SHA256SUMS', size: manifest.length },
  ] });
  let downloads = 0;
  const fetcher = async url => {
    if (url.includes('/releases?')) return Response.json([metadata]);
    downloads++;
    return new Response(url.endsWith('/1') ? bytes : manifest);
  };
  const opts = { selector: 'latest', token: '', cacheRoot: path.join(temp, 'cache'), tempRoot: temp, fetcher };
  const first = await install(opts);
  assert.equal(first.version, '0.1.0');
  assert.equal((await exec(first.executable, ['--version'])).stdout.trim(), 'tuki 0.1.0');
  assert.equal(downloads, 2);
  assert.deepEqual(await install(opts), first);
  assert.equal(downloads, 2);
  const local = await install({ ...opts, cacheRoot: undefined });
  assert.equal((await exec(local.executable, ['--version'])).stdout.trim(), 'tuki 0.1.0');
  assert.equal(downloads, 4);
});
