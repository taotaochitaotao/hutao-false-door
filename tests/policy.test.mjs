import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createAudit } from '../src/audit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('程序源码约束（仅静态扫描）：不读环境密钥、不起子进程、不连 GitHub 或外网', () => {
  for (const file of ['src/game.mjs', 'src/server.mjs', 'src/audit.mjs']) {
    const src = read(file);
    for (const forbidden of [
      'api.github.com', 'https://', 'child_process', 'process.env',
      'Authorization', 'GITHUB_TOKEN', 'GH_TOKEN', 'credential', 'BEGIN PRIVATE KEY'
    ]) {
      assert.equal(src.includes(forbidden), false, `${file} 不应出现 ${forbidden}`);
    }
    assert.equal(/\bfetch\s*\(/.test(src), false, `${file} 不应发任何出站请求`);
    assert.equal(/\b(?:http|https)\.(?:get|request)\s*\(/.test(src), false, `${file} 不应起客户端连接`);
  }
});

test('浏览器端只请求同源相对路径；不内联脚本/样式，不带外链资源', () => {
  for (const file of ['public/gate.js', 'public/door.js']) {
    const src = read(file);
    assert.equal(/https?:\/\//.test(src), false, `${file} 有绝对外链`);
    const calls = [...src.matchAll(/fetch\(([^,\n]+)/g)].map((m) => m[1].trim());
    for (const arg of calls) {
      assert.ok(arg === 'path' || arg.startsWith("'/api/"), `${file} 只应调用同源本机 API: ${arg.slice(0, 60)}`);
    }
  }
  for (const file of ['public/index.html', 'public/tutorial.html', 'public/gate.html', 'public/exit.html']) {
    const html = read(file);
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(html), false, `${file} 有内联脚本`);
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, `${file} 有内联事件处理器`);
    assert.equal(/https?:\/\//i.test(html), false, `${file} 有外链`);
  }
  const css = read('public/styles.css');
  assert.equal(/url\(\s*['"]?https?:\/\//i.test(css), false, 'CSS 不应带外链');
});

test('每个主要页面首屏都写明整活/不是登录，并始终有“去找胡桃”出口', () => {
  for (const file of ['public/index.html', 'public/tutorial.html', 'public/gate.html', 'public/exit.html']) {
    const html = read(file);
    assert.match(html, /整活小游戏 · 不是登录/, `${file} 没写明是整活不是登录`);
    if (file !== 'public/exit.html') {
      assert.match(html, /href="\/exit"/, `${file} 没有常驻出口`);
      assert.match(html, /不玩了，去找胡桃/, `${file} 出口文案不明确`);
    }
  }
  const exit = read('public/exit.html');
  assert.match(exit, /真门不在这里/);
  assert.match(exit, /随时可走/);
});

test('配置只列四把示例假锁，不对应真实仓库，也没有任何真凭据', () => {
  const repos = JSON.parse(read('config/repos.json'));
  assert.equal(repos.repos.length, 4);
  assert.deepEqual(repos.repos.map((r) => r.name).sort(), [
    'example-1', 'example-2', 'example-3', 'example-4'
  ]);
  assert.ok(repos.repos.every((r) => r.visibility === 'example'));
  const raw = JSON.stringify(repos);
  for (const forbidden of ['ghp_', 'github_pat_', 'token=', 'password=', 'cookie', 'Authorization']) {
    assert.equal(raw.includes(forbidden), false);
  }
  assert.equal(raw.includes('github.com'), false);
});

test('门卫命令只有启动/停业/复工/复位/状态/测试，后路是退出/复位而不是万能口令', () => {
  const cli = read('门卫.mjs');
  for (const cmd of ["'start'", "'stop'", "'resume'", "'reset'", "'status'", "'verify'"]) {
    assert.ok(cli.includes(cmd), `门卫缺少命令 ${cmd}`);
  }
  assert.equal(/万能|master.?key|backdoor|isAdmin/i.test(cli), false);
  assert.match(cli, /真实 GitHub 通道完全不经这扇假门/);
});

test('审计字段是白名单：误传 password/answer 直接抛错，不落盘', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hutao-audit-'));
  try {
    const audit = createAudit(path.join(dir, 'audit.jsonl'));
    audit.write('stage_advance', { tag: 'abcd1234', from: 'lights', to: 'riddle' });
    assert.throws(() => audit.write('leak', { password: 'SHOULD-NOT-LAND' }), /不接受的字段/);
    assert.throws(() => audit.write('leak', { answer: 'SHOULD-NOT-LAND' }), /不接受的字段/);
    const text = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8');
    assert.equal(text.includes('SHOULD-NOT-LAND'), false);
    assert.match(text, /stage_advance/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
