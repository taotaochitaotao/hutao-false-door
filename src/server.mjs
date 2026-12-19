import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAudit } from './audit.mjs';
import * as game from './game.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(HERE, '..');
export const APP_NAME = '小虫·假门';
export const APP_VERSION = '0.1.0';
export const DEFAULT_PORT = 18790;
export const DEFAULT_HOST = '127.0.0.1';

const IDLE_MS = 30 * 60 * 1000;
const MAX_LIFETIME_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 120;
const BODY_LIMIT = 4096;

const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
});

const STATIC_ROUTES = Object.freeze({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/tutorial': ['tutorial.html', 'text/html; charset=utf-8'],
  '/gate': ['gate.html', 'text/html; charset=utf-8'],
  '/exit': ['exit.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/door.js': ['door.js', 'text/javascript; charset=utf-8'],
  '/gate.js': ['gate.js', 'text/javascript; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml']
});

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function bodyAllowed(req) {
  return req.method === 'POST';
}

function send(res, status, type, body, extraHeaders = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': type,
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

function sendJson(res, status, value, extraHeaders = {}) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value), extraHeaders);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > BODY_LIMIT) {
        tooBig = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) {
        reject(new HttpError(413, 'TOO_BIG', '这一下敲太大了。'));
        return;
      }
      if (total === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'BAD_JSON', '看不懂这个请求。'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'BAD_JSON', '看不懂这个请求。'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'REQUEST_ERROR', '请求断了。')));
  });
}

function parseCookies(req) {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const result = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

function sessionIdFrom(req) {
  const sid = parseCookies(req).fd_sid;
  if (typeof sid !== 'string' || !/^[A-Za-z0-9_-]{20,80}$/.test(sid)) return null;
  return sid;
}

function fakeDoorQuip(password) {
  if (typeof password !== 'string' || password.trim() === '') {
    return '门没有听见。先随便写点什么——反正是整活，写什么都不会开。';
  }
  const p = password.trim().toLowerCase();
  if (p === '0000' || p === '000000') {
    return '新手教程里的示例密码你也真的试呀。门笑到打嗝，但还是没开。';
  }
  if (p === '114514') {
    return '这是奶茶铺的取餐号，不是口令。门吸了一口气：真香。';
  }
  if (p === '123456' || p === 'password' || p === 'admin' || p === '888888' || p === '666666') {
    return '这个太常见啦。门连验证都懒得验证——它今天根本就不想开。';
  }
  return '口令不对。别认真，这扇门从第一天起就是坏的。';
}

function jsonError(res, status, code, message, extra = {}) {
  sendJson(res, status, { ok: false, code, error: message, ...extra });
}

function isAllowedOrigin(req, allowedHosts) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && allowedHosts.has(parsed.host.toLowerCase());
  } catch {
    return false;
  }
}

export function createGateServer({
  root = APP_ROOT,
  dataDir = path.join(root, 'data'),
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  now = Date.now,
  rng = Math.random,
  auditEnabled = true
} = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const sessions = new Map();
  const auditPath = path.join(dataDir, 'audit.jsonl');
  const audit = createAudit(auditPath, { now });
  const reposPath = path.join(root, 'config', 'repos.json');
  const reposConfig = JSON.parse(fs.readFileSync(reposPath, 'utf8'));
  const stopFile = path.join(dataDir, 'STOP');
  let currentPort = port;

  const allowedHostnames = ['127.0.0.1', 'localhost'];
  function hostSet() {
    const set = new Set();
    for (const h of allowedHostnames) {
      set.add(`${h}:${currentPort}`);
      if (currentPort === 80) set.add(h);
    }
    return set;
  }

  function log(event, fields = {}) {
    if (!auditEnabled) return;
    try {
      audit.write(event, fields);
    } catch {
      // 诱饵层的纸笔掉了，不应该把玩家卡在门外。
    }
  }

  function cleanupSessions() {
    const t = now();
    for (const [sid, s] of sessions) {
      if (t - s.seenAt > IDLE_MS || t - s.createdAt > MAX_LIFETIME_MS) sessions.delete(sid);
    }
  }

  function activeSession(req) {
    cleanupSessions();
    const sid = sessionIdFrom(req);
    if (!sid) return null;
    const s = sessions.get(sid);
    if (!s) return null;
    const t = now();
    if (t - s.seenAt > IDLE_MS || t - s.createdAt > MAX_LIFETIME_MS) {
      sessions.delete(sid);
      return null;
    }
    s.seenAt = t;
    return { sid, s };
  }

  function newSession(res) {
    cleanupSessions();
    while (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      sessions.delete(oldest);
    }
    const sid = crypto.randomBytes(24).toString('base64url');
    const session = game.createSession({ now: now(), rng });
    sessions.set(sid, session);
    log('session_new', { tag: session.tag });
    return { sid, session, cookie: `fd_sid=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=7200` };
  }

  function actionGate(req, body, allowedStage) {
    const a = activeSession(req);
    if (!a) throw new HttpError(401, 'NO_SESSION', '会话已经结束。回门口重新进一趟吧。');
    const s = a.s;
    if (allowedStage && s.stage !== allowedStage) {
      throw new HttpError(409, 'WRONG_STAGE', '这一步已经过去了，或还没轮到它。');
    }
    if (typeof body.ticket !== 'string' || body.ticket !== s.ticket) {
      throw new HttpError(409, 'STALE_TICKET', '这张票过期了。门口给你换一张。');
    }
    return s;
  }

  function afterAction(res, s, result) {
    game.rotateTicket(s);
    sendJson(res, 200, {
      ok: true,
      ...result,
      state: game.publicState(s)
    });
  }

  async function handleApi(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET') {
      if (p === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          app: APP_NAME,
          version: APP_VERSION,
          host: currentPort,
          holdsRealCredentials: false,
          connectsToGitHub: false,
          activeSessions: sessions.size
        });
        return;
      }
      if (p === '/api/repos') {
        sendJson(res, 200, {
          ok: true,
          note: '这是登记清单，不是 GitHub 访问控制；程序不读任何凭据。',
          ...reposConfig
        });
        return;
      }
      if (p === '/api/state') {
        const a = activeSession(req);
        if (!a) {
          jsonError(res, 401, 'NO_SESSION', '现在没有值班中的会话。从第一夜开始吧。');
          return;
        }
        sendJson(res, 200, { ok: true, state: game.publicState(a.s) });
        return;
      }
      jsonError(res, 404, 'NOT_FOUND', '没有这个接口。');
      return;
    }

    if (!bodyAllowed(req)) {
      jsonError(res, 405, 'METHOD_NOT_ALLOWED', '这扇门只认敲门和看门。');
      return;
    }
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      jsonError(res, 415, 'BAD_CONTENT_TYPE', '要给门递 JSON。');
      return;
    }
    if (req.headers['x-hutao-gate'] !== 'knock') {
      jsonError(res, 403, 'NOT_FROM_DOOR', '这是整活门，不接别处的请求。');
      return;
    }

    const body = await readJson(req);

    if (p === '/api/login') {
      // 故意全部失败；不保存、不记录、不回显。网页上早就写明这是整活。
      sendJson(res, 401, {
        ok: false,
        code: 'FAKE_DOOR_ALWAYS_LOCKED',
        error: fakeDoorQuip(body.password),
        hint: '这是整活小游戏，不是登录。别交出真密码；想接着玩就走检修通道。',
        links: { tutorial: '/tutorial', gate: '/gate', exit: '/exit' }
      });
      return;
    }

    if (p === '/api/session/new') {
      // 不信任客户端给的身份/阶段/奖励字段，直接新建。
      const fresh = newSession(res);
      sendJson(res, 200, { ok: true, state: game.publicState(fresh.session) }, { 'Set-Cookie': fresh.cookie });
      return;
    }

    if (p === '/api/session/reset') {
      const sid = sessionIdFrom(req);
      if (sid) sessions.delete(sid);
      sendJson(res, 200, { ok: true }, {
        'Set-Cookie': 'fd_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'
      });
      return;
    }

    if (p === '/api/lights/toggle') {
      const s = actionGate(req, body, 'lights');
      const before = s.stage;
      const result = game.toggleLight(s, body.index);
      if (s.stage !== before) log('stage_advance', { tag: s.tag, from: before, to: s.stage });
      afterAction(res, s, result);
      return;
    }

    if (p === '/api/hint') {
      const s = actionGate(req, body, 'lights');
      const hint = game.lightsHintFor(s);
      log('hint_requested', { tag: s.tag, stage: 'lights' });
      afterAction(res, s, { hint });
      return;
    }

    if (p === '/api/riddle/guess') {
      const s = actionGate(req, body, 'riddle');
      const before = s.stage;
      const result = game.guessRiddle(s, body.answer);
      if (s.stage !== before) log('stage_advance', { tag: s.tag, from: before, to: s.stage });
      afterAction(res, s, result);
      return;
    }

    if (p === '/api/memory/flip') {
      const s = actionGate(req, body, 'memory');
      const before = s.stage;
      const result = game.flipMemoryCard(s, body.index);
      if (s.stage !== before) log('stage_advance', { tag: s.tag, from: before, to: s.stage });
      afterAction(res, s, result);
      return;
    }

    if (p === '/api/permission/choose') {
      const s = actionGate(req, body, 'permission');
      const before = s.stage;
      const result = game.choosePermission(s, body.id);
      if (s.stage !== before) log('stage_advance', { tag: s.tag, from: before, to: s.stage });
      afterAction(res, s, result);
      return;
    }

    if (p === '/api/fill/guess') {
      const s = actionGate(req, body, 'fill');
      const before = s.stage;
      const result = game.guessFill(s, body.value);
      if (s.stage !== before) {
        s.completedAt = now();
        log('stage_advance', { tag: s.tag, from: before, to: s.stage });
        log('reward_issued', { tag: s.tag, reward: 'fake-license-114514' });
      }
      afterAction(res, s, result);
      return;
    }

    if (p === '/api/use-key') {
      const s = actionGate(req, body, 'reward');
      const result = game.useFakeKey(s);
      log('fake_key_used', { tag: s.tag, attempt: s.fakeKeyTries, realAccess: false });
      afterAction(res, s, { ...result, ok: true, opened: false });
      return;
    }

    jsonError(res, 404, 'NOT_FOUND', '没有这个接口。');
  }

  async function handle(req, res) {
    if (fs.existsSync(stopFile)) {
      jsonError(res, 503, 'GATE_STOPPED', '假门挂上了“停业”牌。真门不在这里，去找胡桃本人。');
      return;
    }
    if (!req.headers.host || !hostSet().has(String(req.headers.host).toLowerCase())) {
      jsonError(res, 403, 'BAD_HOST', '只认本机的 127.0.0.1 / localhost。');
      return;
    }
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host}`);
    } catch {
      jsonError(res, 400, 'BAD_URL', '看不懂这个地址。');
      return;
    }
    const allowed = hostSet();
    if (req.method === 'POST' && !isAllowedOrigin(req, allowed)) {
      jsonError(res, 403, 'BAD_ORIGIN', '只收本机这扇门里递来的请求。');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'text/plain; charset=utf-8', '只许看门，不许在这儿放东西。');
      return;
    }
    const route = STATIC_ROUTES[url.pathname];
    if (!route) {
      send(res, 404, 'text/html; charset=utf-8',
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>没有这扇门</title>' +
        '<link rel="stylesheet" href="/styles.css"><body class="doc-page"><main class="doc-layout">' +
        '<article class="paper"><h1>这里没有门。</h1><p class="lead">走错入口啦，假门只开了几扇玩笑门。</p>' +
        '<p><a class="button ghost" href="/">回假门</a> <a class="button ghost" href="/exit">去找胡桃</a></p>' +
        '</article></main></body></html>');
      return;
    }
    try {
      const file = path.join(root, 'public', route[0]);
      const data = fs.readFileSync(file);
      send(res, 200, route[1], data);
    } catch {
      send(res, 500, 'text/plain; charset=utf-8', '这页假门没带出来，找胡桃修一下。');
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        jsonError(res, err.status, err.code, err.message);
      } else if (err instanceof game.GameError) {
        jsonError(res, 400, err.code, err.message);
      } else {
        jsonError(res, 500, 'GATE_ERROR', '假门卡了一下，不是你的错。');
      }
    });
  });

  server.on('clientError', (_err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });

  return {
    server,
    auditPath,
    sessions,
    async listen(listenPort = port, listenHost = host) {
      currentPort = listenPort;
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(listenPort, listenHost, () => {
          server.off('error', reject);
          resolve();
        });
      });
      currentPort = server.address().port;
      return { port: currentPort, host: listenHost };
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
    log
  };
}

export { STATIC_ROUTES };
