import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/game.mjs';

function flipLights(tiles, index) {
  const a = [...tiles];
  const r = Math.floor(index / 3);
  const c = index % 3;
  for (const [rr, cc] of [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
    if (rr >= 0 && rr < 3 && cc >= 0 && cc < 3) a[rr * 3 + cc] ^= 1;
  }
  return a;
}

function shortestLightPath(start) {
  const queue = [start.join('')];
  const how = new Map([[start.join(''), []]]);
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    if (cur === '111111111') return how.get(cur);
    for (let i = 0; i < 9; i += 1) {
      const nxt = flipLights(cur.split('').map(Number), i).join('');
      if (!how.has(nxt)) {
        how.set(nxt, [...how.get(cur), i]);
        queue.push(nxt);
      }
    }
  }
  throw new Error('灯阵不可解');
}

function memoryPairs(session) {
  const map = new Map();
  session.deck.forEach((sym, index) => {
    if (!map.has(sym)) map.set(sym, []);
    map.get(sym).push(index);
  });
  return [...map.values()];
}

function toMemory(session) {
  const path = shortestLightPath(session.lights);
  for (const i of path) game.toggleLight(session, i);
  assert.equal(session.stage, 'riddle');
  assert.equal(game.guessRiddle(session, '名字').correct, true);
  assert.equal(session.stage, 'memory');
}

function toPermission(session) {
  toMemory(session);
  for (const [a, b] of memoryPairs(session)) {
    assert.equal(game.flipMemoryCard(session, a).result, 'first');
    assert.equal(game.flipMemoryCard(session, b).result, 'match');
  }
  assert.equal(session.stage, 'permission');
}

function toReward(session) {
  toPermission(session);
  assert.equal(game.choosePermission(session, 'photo-once').correct, true);
  assert.equal(session.stage, 'fill');
  assert.equal(game.guessFill(session, '4').correct, true);
  assert.equal(session.stage, 'reward');
}

test('灯阵：初始可解，最少四步，提示给的是当前局面的有效下一步', () => {
  const session = game.createSession({ rng: () => 0.5 });
  assert.equal(session.stage, 'lights');
  assert.deepEqual(session.lights, [...game.INITIAL_LIGHTS]);
  const path = shortestLightPath(session.lights);
  assert.equal(path.length, 4);
  for (const i of path.slice(0, 3)) game.toggleLight(session, i);
  assert.equal(session.stage, 'lights');
  assert.throws(() => game.lightsHintFor(game.createSession()), { code: 'NO_HINT_YET' });
  const hint = game.lightsHintFor(session);
  const m = hint.match(/第 (\d) 排、第 (\d) 列/);
  assert.ok(m, hint);
  game.toggleLight(session, (Number(m[1]) - 1) * 3 + (Number(m[2]) - 1));
  assert.equal(session.stage, 'riddle');
});

test('灯阵：非法格子拒绝，不会跳到下一关；过关后不可再点', () => {
  const session = game.createSession();
  for (const bad of [-1, 9, 1.5, '1', null]) {
    assert.throws(() => game.toggleLight(session, bad), { code: 'BAD_LIGHT' });
  }
  assert.equal(session.stage, 'lights');
  for (const i of shortestLightPath(session.lights)) game.toggleLight(session, i);
  assert.equal(session.stage, 'riddle');
  assert.throws(() => game.toggleLight(session, 0), { code: 'WRONG_STAGE' });
});

test('名字谜：错两次给提示，接受标点/空格/“是”，对后进入翻牌', () => {
  const session = game.createSession();
  for (const i of shortestLightPath(session.lights)) game.toggleLight(session, i);
  let r = game.guessRiddle(session, '水');
  assert.equal(r.correct, false);
  assert.equal(session.riddleAttempts, 1);
  assert.equal(game.publicState(session).riddle.hint, null);
  r = game.guessRiddle(session, '锤子');
  assert.equal(r.correct, false);
  assert.ok(game.publicState(session).riddle.hint.length > 0);
  r = game.guessRiddle(session, ' 你 的 名 字。');
  assert.equal(r.correct, true);
  assert.equal(session.stage, 'memory');
  assert.throws(() => game.guessRiddle(session, '名字'), { code: 'WRONG_STAGE' });
});

test('翻牌：不对的两张会盖回，配上的留桌，六对后进权限快递', () => {
  const session = game.createSession({ rng: () => 0.42 });
  toMemory(session);
  const st = game.publicState(session);
  assert.equal(st.memory.cards.length, 12);
  assert.ok(st.memory.cards.every((c) => c.state === 'down' && c.symbol === null));

  const first = session.deck.findIndex((x) => x === session.deck[0]);
  const other = session.deck.findIndex((x) => x !== session.deck[0]);
  const a = game.flipMemoryCard(session, first);
  assert.equal(a.result, 'first');
  assert.equal(a.reveal[0].symbol, session.deck[first]);
  assert.throws(() => game.flipMemoryCard(session, first), { code: 'CARD_ALREADY_UP' });
  const b = game.flipMemoryCard(session, other);
  assert.equal(b.result, 'miss');
  assert.equal(session.flipped.length, 0);
  assert.equal(session.matched.length, 0);
  const twin = session.deck.lastIndexOf(session.deck[first]);
  assert.notEqual(twin, first);
  assert.equal(game.flipMemoryCard(session, first).result, 'first');
  assert.equal(game.flipMemoryCard(session, twin).result, 'match');
  assert.equal(session.matched.length, 2);
});

test('完整流程：翻牌 → 最小权限 → 最后一格 → 114514 整活证', () => {
  const session = game.createSession({ rng: () => 0.33 });
  toPermission(session);
  const perm = game.publicState(session).permission;
  assert.equal(perm.choices.length, 5);
  assert.ok(perm.choices.some((c) => c.id === 'photo-once'));
  const wrong = game.choosePermission(session, 'all');
  assert.equal(wrong.correct, false);
  assert.equal(session.stage, 'permission');
  assert.ok(game.publicState(session).permission.hint);
  assert.equal(game.choosePermission(session, 'photo-once').correct, true);
  assert.equal(session.stage, 'fill');
  assert.deepEqual(game.publicState(session).fill.slots, ['1', '1', '4', '5', '1', '_']);
  assert.equal(game.guessFill(session, '9').correct, false);
  assert.equal(game.guessFill(session, '不是数').correct, false);
  assert.ok(game.publicState(session).fill.hint);
  assert.equal(game.guessFill(session, ' 4 ').correct, true);
  assert.equal(session.stage, 'reward');
  const reward = game.publicState(session).reward;
  assert.equal(reward.key, '114514');
  assert.equal(reward.number, 'No.114514');
  assert.match(reward.validFor, /不能打开任何仓库/);
  assert.deepEqual(reward.badges, ['夜班守门员', '最小授权大师']);
  assert.equal(game.useFakeKey(session).ok, false);
  assert.equal(game.useFakeKey(session).ok, false);
  assert.equal(session.fakeKeyTries, 2);
  assert.equal(session.stage, 'reward');
});

test('奖励接口永远打不开真门：只改假计数器，不携带也不产生任何凭据', () => {
  const session = game.createSession();
  toReward(session);
  for (let i = 1; i <= 5; i += 1) {
    const r = game.useFakeKey(session);
    assert.equal(r.ok, false);
    assert.equal(session.fakeKeyTries, i);
    assert.equal(session.stage, 'reward');
  }
});

test('公开状态不把答案和暗牌提前给前端', () => {
  const session = game.createSession();
  const lightsState = game.publicState(session);
  assert.equal(JSON.stringify(lightsState).includes('114514'), false);
  assert.equal(JSON.stringify(lightsState).includes('111111111'), false);
  assert.equal(Object.hasOwn(lightsState, 'reward'), false);
  assert.equal(Object.hasOwn(game.publicState(session), 'riddle'), false);
  toMemory(session);
  const mem = game.publicState(session);
  assert.equal(mem.memory.cards.every((c) => c.symbol === null), true);
  assert.equal(JSON.stringify(mem).includes('114514'), false);
  assert.equal(JSON.stringify(mem).includes('photo-once'), false);
  const copy = game.publicState(session);
  copy.memory.cards[0].state = 'matched';
  assert.equal(game.publicState(session).memory.cards[0].state, 'down');
});
