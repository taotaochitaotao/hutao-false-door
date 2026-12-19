import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createGateServer } from '../src/server.mjs';

const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Hutao-Gate': 'knock' };

async function makeGate(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hutao-false-door-test-'));
  const gate = createGateServer({ dataDir: dir, auditEnabled: true, ...options });
  const { port } = await gate.listen(0, '127.0.0.1');
  t.after(async () => {
    await gate.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { gate, dir, port, base: `http://127.0.0.1:${port}` };
}

function cookieFrom(res) {
  return (res.headers.get('set-cookie') || '').split(';')[0];
}

async function post(base, pathname, body = {}, cookie = '', extraHeaders = {}) {
  const headers = { ...JSON_HEADERS, Origin: base, ...extraHeaders };
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) delete headers[key];
  }
  if (cookie) headers.Cookie = cookie;
  return fetch(`${base}${pathname}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

async function json(res) {
  const data = await res.json();
  return { status: res.status, data };
}

async function start(base) {
  const res = await post(base, '/api/session/new', {});
  const data = await res.json();
  return { cookie: cookieFrom(res), state: data.state, setCookie: res.headers.get('set-cookie') || '' };
}

function allDataText(dir) {
  let text = '';
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) text += allDataText(full);
    else if (ent.isFile()) text += fs.readFileSync(full, 'utf8');
  }
  return text;
}

function shortestLightPath(start) {
  const flip = (tiles, index) => {
    const a = [...tiles];
    const r = Math.floor(index / 3);
    const c = index % 3;
    for (const [rr, cc] of [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (rr >= 0 && rr < 3 && cc >= 0 && cc < 3) a[rr * 3 + cc] ^= 1;
    }
    return a;
  };
  const queue = [start.join('')];
  const how = new Map([[start.join(''), []]]);
  for (let h = 0; h < queue.length; h += 1) {
    const cur = queue[h];
    if (cur === '111111111') return how.get(cur);
    for (let i = 0; i < 9; i += 1) {
      const nxt = flip(cur.split('').map(Number), i).join('');
      if (!how.has(nxt)) {
        how.set(nxt, [...how.get(cur), i]);
        queue.push(nxt);
      }
    }
  }
  throw new Error('灯阵不可解');
}

async function act(base, cookie, pathname, body, ticket) {
  const res = await post(base, pathname, { ...body, ticket }, cookie);
  const out = await json(res);
  return { ...out, ticket: out.data?.state?.ticket };
}

async function walkToReward(base, cookie, state) {
  let cur = state;
  for (const index of shortestLightPath(cur.lights.tiles)) {
    const out = await act(base, cookie, '/api/lights/toggle', { index }, cur.ticket);
    assert.equal(out.status, 200);
    cur = out.data.state;
  }
  assert.equal(cur.stage, 'riddle');

  let out = await act(base, cookie, '/api/riddle/guess', { answer: '错误答案-不应该进日志' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'riddle');
  out = await act(base, cookie, '/api/riddle/guess', { answer: '名字' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'memory');

  while (cur.stage === 'memory') {
    const remaining = cur.memory.cards.filter((c) => c.state !== 'matched').map((c) => c.index);
    let matched = false;
    for (let a = 0; a < remaining.length && !matched; a += 1) {
      for (let b = a + 1; b < remaining.length && !matched; b += 1) {
        let one = await act(base, cookie, '/api/memory/flip', { index: remaining[a] }, cur.ticket);
        assert.equal(one.status, 200);
        cur = one.data.state;
        let two = await act(base, cookie, '/api/memory/flip', { index: remaining[b] }, cur.ticket);
        assert.equal(two.status, 200);
        cur = two.data.state;
        if (two.data.result === 'match') matched = true;
        else assert.equal(two.data.result, 'miss');
      }
    }
    assert.equal(matched, true, '翻牌找不到可配的一对');
  }
  assert.equal(cur.stage, 'permission');

  out = await act(base, cookie, '/api/permission/choose', { id: 'all' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'permission');
  out = await act(base, cookie, '/api/permission/choose', { id: 'photo-once' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'fill');

  out = await act(base, cookie, '/api/fill/guess', { value: 'NO-LOG-9' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'fill');
  out = await act(base, cookie, '/api/fill/guess', { value: '4' }, cur.ticket);
  cur = out.data.state;
  assert.equal(cur.stage, 'reward');
  return cur;
}

test('首屏明确是整活小游戏，不是高仿登录；带 CSP、Host 限制只绑回环', async (t) => {
  const { gate, base } = await makeGate(t);
  const res = await fetch(`${base}/`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /整活小游戏 · 不是登录/);
  assert.match(html, /不玩了，去找胡桃/);
  assert.match(html, /假口令（不会被保存）/);
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(gate.server.address().address, '127.0.0.1');
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.holdsRealCredentials, false);
  assert.equal(health.connectsToGitHub, false);
});

test('假口令永远错误、不回显、不落审计，也不需任何真密码', async (t) => {
  const { dir, base } = await makeGate(t);
  const secretLooking = 'SUPER_SECRET_SHOULD_NOT_APPEAR_42';
  const tries = ['', '0000', '114514', '123456', 'admin', secretLooking];
  for (const password of tries) {
    const res = await post(base, '/api/login', { password });
    const data = await res.json();
    assert.equal(res.status, 401);
    assert.equal(data.ok, false);
    assert.equal(data.code, 'FAKE_DOOR_ALWAYS_LOCKED');
    assert.equal(JSON.stringify(data).includes(secretLooking), false);
    assert.equal(res.headers.get('set-cookie'), null);
  }
  // 会话里发生点事件，让审计文件落下来；假口令仍不得出现。
  const s = await start(base);
  assert.ok(s.cookie);
  const text = allDataText(dir);
  assert.equal(text.includes(secretLooking), false);
});

test('新建会话忽略客户端伪造字段；cookie HttpOnly / SameSite=Strict', async (t) => {
  const { base } = await makeGate(t);
  const res = await post(base, '/api/session/new', {
    stage: 'reward', reward: { key: '114514' }, granted: true, ticket: 'forged'
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.state.stage, 'lights');
  assert.notEqual(data.state.ticket, 'forged');
  assert.match(res.headers.get('set-cookie') || '', /HttpOnly/);
  assert.match(res.headers.get('set-cookie') || '', /SameSite=Strict/);
  assert.equal(Object.hasOwn(data.state, 'reward'), false);
});

test('接口只认自己的会话和票：重放旧票、跨会话、跳关、改客户端字段都拒绝', async (t) => {
  const { base } = await makeGate(t);
  const a = await start(base);
  const b = await start(base);
  assert.equal((await json(await fetch(`${base}/api/state`))).status, 401);

  // 跳关：还没到 fill，直接提交 4
  const skip = await post(base, '/api/fill/guess', { ticket: a.state.ticket, value: '4' }, a.cookie);
  assert.equal(skip.status, 409);
  assert.equal((await json(skip)).data.code, 'WRONG_STAGE');

  // 未带票、错票
  assert.equal((await post(base, '/api/lights/toggle', { index: 0 }, a.cookie)).status, 409);
  assert.equal((await post(base, '/api/lights/toggle', { index: 0, ticket: 'wrong' }, a.cookie)).status, 409);

  // 跨会话借票
  const cross = await post(base, '/api/lights/toggle', { index: 0, ticket: b.state.ticket }, a.cookie);
  assert.equal(cross.status, 409);
  assert.equal((await json(cross)).data.code, 'STALE_TICKET');

  // 正确票走一步，随后旧票重放
  const okRes = await post(base, '/api/lights/toggle', { index: 0, ticket: a.state.ticket }, a.cookie);
  assert.equal(okRes.status, 200);
  const next = (await okRes.json()).state;
  assert.notEqual(next.ticket, a.state.ticket);
  const replay = await post(base, '/api/lights/toggle', { index: 1, ticket: a.state.ticket }, a.cookie);
  assert.equal(replay.status, 409);
  assert.equal((await json(replay)).data.code, 'STALE_TICKET');

  // 即使正确票，也塞 granted/stage 字段：服务端只认阶段，下一阶段仍是 lights
  const tampered = await post(base, '/api/lights/toggle', {
    index: 8, ticket: next.ticket, granted: true, stage: 'reward', role: 'admin'
  }, a.cookie);
  assert.equal(tampered.status, 200);
  const after = (await tampered.json()).state;
  assert.equal(after.stage, 'lights');
  assert.equal(Object.hasOwn(after, 'reward'), false);
});

test('完整点击流程：灯阵→名字谜→翻牌→权限→114514 整活证；假 key 开不了真门', async (t) => {
  const { dir, base } = await makeGate(t);
  const s = await start(base);
  let cur = await walkToReward(base, s.cookie, s.state);
  assert.equal(cur.reward.key, '114514');
  assert.equal(cur.reward.number, 'No.114514');
  assert.match(cur.reward.validFor, /不能打开任何仓库/);
  assert.deepEqual(cur.reward.badges, ['夜班守门员', '最小授权大师']);
  assert.equal(cur.stage, 'reward');

  const tried = await act(base, s.cookie, '/api/use-key', {}, cur.ticket);
  assert.equal(tried.status, 200);
  assert.equal(tried.data.ok, true);
  assert.equal(tried.data.opened, false);
  assert.equal(tried.data.state.stage, 'reward');
  assert.equal(tried.data.state.fakeKeyTries, 1);
  assert.match(tried.data.message, /打不开|售货机|笑/);

  const logs = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.ok(logs.some((x) => x.event === 'reward_issued' && x.reward === 'fake-license-114514'));
  assert.ok(logs.some((x) => x.event === 'fake_key_used' && x.realAccess === false));
  const allLogKeys = new Set(logs.flatMap((x) => Object.keys(x)));
  for (const forbiddenKey of ['password', 'answer', 'value', 'input', 'cookie', 'token']) {
    assert.equal(allLogKeys.has(forbiddenKey), false, `审计不该收 ${forbiddenKey}`);
  }
  const raw = JSON.stringify(logs);
  assert.equal(raw.includes('SUPER_SECRET'), false);
  assert.equal(raw.includes('错误答案-不应该进日志'), false);
  assert.equal(raw.includes('NO-LOG-9'), false);
  assert.equal(raw.includes('名字'), false);
  const allData = allDataText(dir);
  for (const probe of ['SUPER_SECRET_SHOULD_NOT_APPEAR_42', '错误答案-不应该进日志', 'NO-LOG-9']) {
    assert.equal(allData.includes(probe), false, `data/ 中出现了探针 ${probe}`);
  }
});

test('session/reset 清会话；STOP 牌只停假门；旧 cookie 立刻失效', async (t) => {
  const { dir, base } = await makeGate(t);
  const s = await start(base);
  assert.equal((await json(await fetch(`${base}/api/state`, { headers: { Cookie: s.cookie } }))).status, 200);
  const reset = await post(base, '/api/session/reset', {}, s.cookie);
  assert.equal(reset.status, 200);
  assert.match(reset.headers.get('set-cookie') || '', /Max-Age=0/);
  assert.equal((await json(await fetch(`${base}/api/state`, { headers: { Cookie: s.cookie } }))).status, 401);

  const s2 = await start(base);
  fs.writeFileSync(path.join(dir, 'STOP'), 'stopped\n');
  const stopped = await fetch(`${base}/api/health`);
  assert.equal(stopped.status, 503);
  assert.equal((await json(stopped)).data.code, 'GATE_STOPPED');
  fs.rmSync(path.join(dir, 'STOP'));
  assert.equal((await json(await fetch(`${base}/api/state`, { headers: { Cookie: s2.cookie } }))).status, 200);
});

test('Host / Origin / 自定义头 / Content-Type 门栓：外站和简单跨站请求进不来', async (t) => {
  const { base, port } = await makeGate(t);
  const s = await start(base);
  const badOrigin = await post(base, '/api/lights/toggle', { index: 0, ticket: s.state.ticket }, s.cookie, {
    Origin: 'http://evil.example'
  });
  assert.equal(badOrigin.status, 403);
  assert.equal((await json(badOrigin)).data.code, 'BAD_ORIGIN');

  const missingOrigin = await post(base, '/api/lights/toggle', { index: 0, ticket: s.state.ticket }, s.cookie, {
    Origin: undefined
  });
  assert.equal(missingOrigin.status, 403);
  assert.equal((await json(missingOrigin)).data.code, 'BAD_ORIGIN');
  const nullOrigin = await post(base, '/api/lights/toggle', { index: 0, ticket: s.state.ticket }, s.cookie, {
    Origin: 'null'
  });
  assert.equal(nullOrigin.status, 403);
  assert.equal((await json(nullOrigin)).data.code, 'BAD_ORIGIN');

  const noHeader = await post(base, '/api/lights/toggle', { index: 0, ticket: s.state.ticket }, s.cookie, {
    'X-Hutao-Gate': ''
  });
  assert.equal(noHeader.status, 403);
  assert.equal((await json(noHeader)).data.code, 'NOT_FROM_DOOR');

  const wrongType = await fetch(`${base}/api/lights/toggle`, {
    method: 'POST',
    headers: { Cookie: s.cookie, 'X-Hutao-Gate': 'knock', 'Content-Type': 'text/plain', Origin: base },
    body: '{"index":0}'
  });
  assert.equal(wrongType.status, 415);

  const badHost = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/health', method: 'GET', headers: { Host: 'evil.example' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(badHost, 403);
});

test('会话空闲 30 分钟过期；超时后旧 cookie 无效', async (t) => {
  let clock = 1_800_000_000_000;
  const { base } = await makeGate(t, { now: () => clock });
  const s = await start(base);
  assert.equal((await json(await fetch(`${base}/api/state`, { headers: { Cookie: s.cookie } }))).status, 200);
  clock += 31 * 60 * 1000;
  assert.equal((await json(await fetch(`${base}/api/state`, { headers: { Cookie: s.cookie } }))).status, 401);
});

test('登记名单四座仓库、无秘密；页面和脚本不接真实 GitHub', async (t) => {
  const { base } = await makeGate(t);
  const repos = await (await fetch(`${base}/api/repos`)).json();
  assert.equal(repos.ok, true);
  assert.equal(repos.gate.realAccessControl, false);
  assert.equal(repos.gate.holdsCredentials, false);
  assert.equal(repos.repos.length, 4);
  const text = JSON.stringify(repos);
  for (const forbidden of ['ghp_', 'github_pat_', 'token=', 'password=', 'BEGIN PRIVATE KEY', 'Authorization']) {
    assert.equal(text.includes(forbidden), false);
  }
  // 页面上的“GitHub”只是文字说明；不出现真实 API 地址或凭据连接代码。
  const js = await (await fetch(`${base}/gate.js`)).text();
  assert.equal(js.includes('api.github.com'), false);
  assert.equal(js.includes('fetch("https://'), false);
});
