// Installs a local tde (model, binary and ONNX Runtime) into ~/.tde, and remembers which tde to use.
// Every download is pinned by SHA-256: nothing is kept if it does not match.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { configFile, readConfig } from './config.js';

const HF = 'https://huggingface.co/jul879n/tde-es-en-lite-spec/resolve/1c3f0cb3f6d6c9ea2872e51ac509c0276138610d';
const ORT = 'https://github.com/microsoft/onnxruntime/releases/download/v1.20.1';
const model = (file, sha256, to = file) => ({ url: `${HF}/${file}`, to, sha256 });

/** The published model (CC BY-NC 4.0). Platforms without a prebuilt binary are not listed. */
export const RELEASE = {
  name: 'tde-es-en-lite-spec',
  files: [
    model('encoder_int8.onnx', 'c4a5f90d5e6d663850aadc203511406521281c40a53d243d8e46ba1273c9cb59'),
    model('heads.bin', '9993bb997d614e8c71f7612d21089bbf65aad6448230c52410562be019407c65'),
    model('universal.bin', '2bcc0fec58307ababaad5577e0d0ff166a82c47805cb4305c99d9d6ea7bae372'),
    model('tokenizer.bin', '52cb10d8ac991a303c30b6445c70dedf3af744e495894649d68fe6e66d203232'),
    model('tokenizer.json', 'ca7e0f9db53a86d8f9b255b883902389c84f99cf824ca4aacfa11d7f3701e766'),
    model('tokenizer_config.json', 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b'),
    model('manifest.json', '85d410404dff6b350289692d29eb3af38832b49a804614d0175976bb0ba0c9b6'),
  ],
  platforms: {
    'darwin-x64': {
      binary: model('bin/tde-macos-x86_64', '842a4d7178711759813a3b2a0f954d4cccb8c11e703ab41a814551219c2c9153', 'bin/tde'),
      runtime: { url: `${ORT}/onnxruntime-osx-x86_64-1.20.1.tgz`, sha256: '0f73006813af2a1a5d1723ed7dfb694fc629d15037124081bb61b7bf7d99fc78' },
    },
  },
};

async function download({ url, sha256 }, target, fetcher) {
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`descarga fallida (${res.status}): ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`el SHA-256 de ${url} no coincide; no se instala`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

/** installTde() -> {dir}. Throws, without downloading, when the platform has no prebuilt binary. */
export async function installTde({ home = os.homedir(), release = RELEASE, platform = `${process.platform}-${process.arch}`, fetch: fetcher = fetch, run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' }) } = {}) {
  const target = release.platforms[platform];
  if (!target) throw new Error(`todavía no hay binario de tde para ${platform} (disponible: ${Object.keys(release.platforms).join(', ')}). Usa un servidor: reposynapse setup --tde <url>`);
  const dir = path.join(home, '.tde', 'models', release.name);
  for (const file of release.files) await download(file, path.join(dir, file.to), fetcher);
  const binary = path.join(dir, target.binary.to);
  await download(target.binary, binary, fetcher);
  fs.chmodSync(binary, 0o755);
  const archive = path.join(dir, 'vendor', path.basename(target.runtime.url));
  await download(target.runtime, archive, fetcher);
  run('tar', ['-xf', archive, '-C', path.dirname(archive)]); // bsdtar (macOS, Windows 10+) also reads zip
  fs.rmSync(archive, { force: true });
  return { dir };
}

/** setTde({tde, tdeToken}) — tde is 'off', 'local' or a server URL. -> config file path */
export function setTde(choice, env = process.env) {
  const file = configFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { tdeToken: _old, ...rest } = readConfig(env);
  fs.writeFileSync(file, `${JSON.stringify({ ...rest, ...choice }, null, 2)}\n`, { mode: 0o600 });
  return file;
}
