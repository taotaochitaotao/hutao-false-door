#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGateServer, DEFAULT_HOST, DEFAULT_PORT } from './src/server.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');
const STOP = path.join(DATA, 'STOP');
const AUDIT = path.join(DATA, 'audit.jsonl');

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function portFrom(args) {
  const raw = argValue(args, '--port');
  const port = raw === undefined ? DEFAULT_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('端口要 1024–65535。');
  }
  return port;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function ensureData() {
  fs.mkdirSync(DATA, { recursive: true });
}

function printHelp() {
  console.log([
    '小虫·假门 v0.1.0 —— 整活小游戏，不是登录，不接真仓库。',
    '',
    '  node 门卫.mjs start [--port 18790]   起门（只监听 127.0.0.1）',
    '  node 门卫.mjs stop                   挂“停业”牌，之后请求 503；不改真权限',
    '  node 门卫.mjs resume                 摘掉“停业”牌',
    '  node 门卫.mjs reset --yes            归档游戏审计、清“停业”牌，回全新假门',
    '  node 门卫.mjs status                 看本机假门是否在跑',
    '  node 门卫.mjs verify                 跑单元/接口测试',
    '',
    '后路只有退出/复位：真实 GitHub 通道完全不经这扇假门。'
  ].join('\n'));
}

async function verify() {
  const testsDir = path.join(ROOT, 'tests');
  const files = fs.readdirSync(testsDir).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(testsDir, f));
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', ...files], { cwd: ROOT, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else resolve({ failed: true, code, signal });
    });
  }).then((result) => {
    if (result && result.failed) process.exitCode = result.code || 1;
  }).catch((err) => {
    console.error(`测试没跑成：${err.message}`);
    process.exitCode = 1;
  });
}

async function start(args) {
  const port = portFrom(args);
  const gate = createGateServer();
  const { port: actual } = await gate.listen(port, DEFAULT_HOST);
  gate.log('server_start', { version: '0.1.0', host: DEFAULT_HOST, port: actual });
  console.log('小虫·假门 v0.1.0');
  console.log('⚠ 这是整活小游戏，不是登录页；不接 GitHub，不读真凭据。');
  console.log(`门：http://${DEFAULT_HOST}:${actual}/`);
  console.log('停：Ctrl+C。复位：node 门卫.mjs reset --yes');
  if (args.includes('--open') && process.platform === 'win32') {
    const browser = spawn('cmd', ['/c', 'start', '', `http://${DEFAULT_HOST}:${actual}/`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    browser.unref();
  }

  let closing = false;
  const bye = async () => {
    if (closing) return;
    closing = true;
    gate.log('server_stop', { host: DEFAULT_HOST, port: actual });
    await gate.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
  await new Promise(() => {});
}

function stop() {
  ensureData();
  fs.writeFileSync(STOP, `stopped ${new Date().toISOString()}\n`, 'utf8');
  console.log('假门挂了“停业”牌。只影响这个游戏；别的门和真权限没动。');
}

function resume() {
  if (fs.existsSync(STOP)) fs.rmSync(STOP);
  console.log('“停业”牌摘了。若服务还在，刷新假门即可。');
}

function reset(args) {
  if (!args.includes('--yes')) {
    console.log('这会归档假门的审计并清除“停业”牌；不碰 GitHub/系统/凭据。确定的话加 --yes。');
    process.exitCode = 2;
    return;
  }
  ensureData();
  if (fs.existsSync(AUDIT)) {
    const archiveDir = path.join(DATA, 'archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    const dst = path.join(archiveDir, `audit-${stamp()}.jsonl`);
    fs.renameSync(AUDIT, dst);
    console.log(`旧审计归档：${dst}`);
  }
  if (fs.existsSync(STOP)) fs.rmSync(STOP);
  console.log('假门已复位。会话本来就在内存里；重起服务就是全新一班。');
  console.log('真 GitHub 权限、系统设置、凭据：一字没动。');
}

async function status(args) {
  const port = portFrom(args);
  try {
    const r = await fetch(`http://${DEFAULT_HOST}:${port}/api/health`);
    const j = await r.json();
    console.log(JSON.stringify({ status: r.status, ...j }, null, 2));
  } catch {
    console.log('假门没在跑（或端口不是这个）。');
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
const cmd = args[0] ?? 'help';
try {
  if (cmd === 'start') await start(args);
  else if (cmd === 'stop') stop();
  else if (cmd === 'resume') resume();
  else if (cmd === 'reset') reset(args);
  else if (cmd === 'status') await status(args);
  else if (cmd === 'verify') await verify();
  else if (cmd === 'help' || cmd === '--help' || cmd === '-h') printHelp();
  else {
    printHelp();
    process.exitCode = 2;
  }
} catch (err) {
  console.error(`假门没开成：${err.message}`);
  process.exitCode = 1;
}
