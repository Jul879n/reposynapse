import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installTde, setTde } from '../src/tde-install.js';
import { tdeClient } from '../src/semantic.js';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const FILES = { 'https://models.example/encoder.onnx': 'weights', 'https://models.example/tde-mac': 'binary', 'https://ort.example/ort.tgz': 'runtime' };
const release = {
  name: 'tiny',
  files: [{ url: 'https://models.example/encoder.onnx', to: 'encoder_int8.onnx', sha256: sha('weights') }],
  platforms: {
    'darwin-x64': {
      binary: { url: 'https://models.example/tde-mac', to: 'bin/tde', sha256: sha('binary') },
      runtime: { url: 'https://ort.example/ort.tgz', sha256: sha('runtime') },
    },
  },
};
const fakeFetch = async (url) => new Response(FILES[url] ?? '', { status: FILES[url] ? 200 : 404 });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-install-'));

test('installTde downloads, verifies and unpacks into ~/.tde, and is then found', async () => {
  const home = tmp();
  const unpacked = [];
  const options = { home, release, platform: 'darwin-x64', fetch: fakeFetch, run: (cmd, args) => unpacked.push([cmd, ...args]) };
  const { dir } = await installTde(options);
  assert.equal(dir, path.join(home, '.tde', 'models', 'tiny'));
  assert.equal(fs.readFileSync(path.join(dir, 'encoder_int8.onnx'), 'utf8'), 'weights');
  assert.ok(fs.statSync(path.join(dir, 'bin', 'tde')).mode & 0o100, 'binary is executable');
  assert.equal(unpacked[0][0], 'tar');
  assert.equal(tdeClient({ TDE_HOME: path.join(home, '.tde'), REPOSYNAPSE_HOME: tmp(), REPOSYNAPSE_TDE: 'local' }).model, dir);
  fs.rmSync(home, { recursive: true, force: true });
});

test('installTde refuses a file whose checksum does not match', async () => {
  const home = tmp();
  const bad = { ...release, files: [{ ...release.files[0], sha256: sha('something else') }] };
  await assert.rejects(installTde({ home, release: bad, platform: 'darwin-x64', fetch: fakeFetch, run: () => {} }), /SHA-256/);
  assert.ok(!fs.existsSync(path.join(home, '.tde', 'models', 'tiny', 'encoder_int8.onnx')));
  fs.rmSync(home, { recursive: true, force: true });
});

test('installTde says so, before downloading, when there is no binary for the platform', async () => {
  const home = tmp();
  let calls = 0;
  await assert.rejects(installTde({ home, release, platform: 'linux-arm64', fetch: () => { calls++; }, run: () => {} }), /linux-arm64/);
  assert.equal(calls, 0);
  fs.rmSync(home, { recursive: true, force: true });
});

test('setTde remembers the choice: remote, local or off', () => {
  const home = tmp();
  const tdeHome = tmp();
  fs.writeFileSync(path.join(tdeHome, 'config.json'), JSON.stringify({ url: 'https://shared.example', token: 'k' }));
  const env = { REPOSYNAPSE_HOME: path.join(home, '.reposynapse'), TDE_HOME: tdeHome };
  setTde({ tde: 'off' }, env);
  assert.equal(tdeClient(env), null);
  setTde({ tde: 'https://mine.example/', tdeToken: 't' }, env);
  assert.deepEqual(tdeClient(env), { url: 'https://mine.example', token: 't' });
  setTde({ tde: 'local' }, env);
  assert.equal(tdeClient(env), null, 'local never falls back to a remote server');
  fs.mkdirSync(path.join(tdeHome, 'models', 'm', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(tdeHome, 'models', 'm', 'bin', process.platform === 'win32' ? 'tde.exe' : 'tde'), '');
  assert.match(tdeClient(env).url, /127\.0\.0\.1/);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(tdeHome, { recursive: true, force: true });
});
