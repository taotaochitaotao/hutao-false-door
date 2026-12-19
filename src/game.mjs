import crypto from 'node:crypto';

export const STAGES = ['lights', 'riddle', 'memory', 'permission', 'fill', 'reward'];

// 101 / 010 / 000，最少四步可全亮。灯阵的下一步只在服务端算，不下发整张答案表。
export const INITIAL_LIGHTS = Object.freeze([1, 0, 1, 0, 1, 0, 0, 0, 0]);
export const RIDDLE_QUESTION = '什么东西明明是你的，别人却用得比你多？';
export const RIDDLE_HINT = '两个字。它跟着你，也替别人应答。';
export const LIGHTS_HINT = '胡桃用爪尖点了点这一盏。亮灯不用猜，点它和它的上下左右就会一起变。';
export const FILL_SLOTS = Object.freeze(['1', '1', '4', '5', '1', '_']);
export const FILL_HINT = '就缺那个梗。实在不知道的话——1、1、4、5、1，下一个会是什么？';
export const PERMISSION_CASE = Object.freeze({
  title: '最后一单快递',
  brief: '门内传出胡桃的声音：“我只要门口那张合照。别的都别给。”全部是假装要权限，不会碰真相机、真通讯录或真照片。',
  hint: '给得越少，门开得越快。只要那张合照，而且只许这一次。'
});
export const PERMISSION_CHOICES = Object.freeze([
  { id: 'all', label: '全盘都给你', detail: '相册、通讯录、文件，永久可读' },
  { id: 'contacts', label: '通讯录拿去', detail: '全部联系人和电话，长期授权' },
  { id: 'camera', label: '相机一直开着', detail: '后台也能调用摄像头' },
  { id: 'photo-once', label: '只递门口那张合照', detail: '仅本次 · 仅这一张 · 用完即失效' },
  { id: 'admin', label: '干脆把锁也送你', detail: '管理员权限，永不撤销' }
]);
export const REWARD = Object.freeze({
  license: '胡桃整活许可证',
  number: 'No.114514',
  key: '114514',
  badges: ['夜班守门员', '最小授权大师'],
  validFor: '仅游戏内整活。它不能打开任何仓库、账号、门锁或真实密钥。'
});

const MEMORY_SYMBOLS = ['🍑', '🌙', '🍜', '🐈', '🔑', '🧦'];
const RIDDLE_ANSWERS = new Set(['名字', '姓名', '你的名字']);

export class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

function shuffle(cards, rng) {
  const a = [...cards];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createSession({ now = Date.now(), rng = Math.random } = {}) {
  return {
    tag: crypto.randomBytes(4).toString('hex'),
    ticket: crypto.randomBytes(18).toString('base64url'),
    createdAt: now,
    seenAt: now,
    stage: 'lights',
    lights: [...INITIAL_LIGHTS],
    lightsMoves: 0,
    lightsHints: 0,
    lightsHint: null,
    riddleAttempts: 0,
    deck: shuffle([...MEMORY_SYMBOLS, ...MEMORY_SYMBOLS], rng),
    permissionOrder: shuffle(PERMISSION_CHOICES.map((c) => c.id), rng),
    flipped: [],
    matched: [],
    memoryMoves: 0,
    permissionAttempts: 0,
    fillAttempts: 0,
    completedAt: null,
    fakeKeyTries: 0,
    skipped: false
  };
}

export function rotateTicket(session) {
  session.ticket = crypto.randomBytes(18).toString('base64url');
  return session.ticket;
}

function requireStage(session, stage) {
  if (session.stage !== stage) {
    throw new GameError('WRONG_STAGE', '这一步已经过去了，或还没轮到它。刷新一下门口。');
  }
}

function resolveRiddle(raw) {
  if (typeof raw !== 'string') return false;
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\s，。！？、,.!?~～…"“”'‘’]/g, '')
    .replace(/^是/, '');
  return RIDDLE_ANSWERS.has(cleaned);
}

export function toggleLight(session, index) {
  requireStage(session, 'lights');
  if (!Number.isInteger(index) || index < 0 || index > 8) {
    throw new GameError('BAD_LIGHT', '没有这盏灯。');
  }
  const r = Math.floor(index / 3);
  const c = index % 3;
  for (const [rr, cc] of [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
    if (rr >= 0 && rr < 3 && cc >= 0 && cc < 3) {
      const hit = rr * 3 + cc;
      session.lights[hit] = session.lights[hit] ? 0 : 1;
    }
  }
  session.lightsMoves += 1;
  session.lightsHint = null;
  if (session.lights.every(Boolean)) {
    session.stage = 'riddle';
    return { solved: true, notice: '九盏灯都亮了。走廊尽头的纸条上写着下一道题。' };
  }
  return { solved: false, notice: null };
}

// 找从当前灯阵到全亮的一条最短下一步；只在服务端调用。
export function lightsHintFor(session) {
  requireStage(session, 'lights');
  if (session.lightsMoves < 3) {
    throw new GameError('NO_HINT_YET', '胡桃还在打哈欠。先点三下灯，她再告诉你。');
  }
  const start = session.lights.join('');
  const goal = '111111111';
  if (start === goal) return null;
  const queue = [start];
  const firstMove = new Map([[start, -1]]);
  const neighbors = (key, i) => {
    const a = key.split('').map(Number);
    const r = Math.floor(i / 3);
    const c = i % 3;
    for (const [rr, cc] of [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (rr >= 0 && rr < 3 && cc >= 0 && cc < 3) {
        const j = rr * 3 + cc;
        a[j] ^= 1;
      }
    }
    return a.join('');
  };
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    if (cur === goal) break;
    for (let i = 0; i < 9; i += 1) {
      const nxt = neighbors(cur, i);
      if (firstMove.has(nxt)) continue;
      firstMove.set(nxt, cur === start ? i : firstMove.get(cur));
      queue.push(nxt);
    }
  }
  if (!firstMove.has(goal)) return null;
  const move = firstMove.get(goal);
  const row = Math.floor(move / 3) + 1;
  const col = (move % 3) + 1;
  session.lightsHints += 1;
  session.lightsHint = `${LIGHTS_HINT} 第 ${row} 排、第 ${col} 列。`;
  return session.lightsHint;
}

export function guessRiddle(session, raw) {
  requireStage(session, 'riddle');
  session.riddleAttempts += 1;
  if (resolveRiddle(raw)) {
    session.stage = 'memory';
    return {
      correct: true,
      notice: '对了。名字是你的，可别人叫得比你多。胡桃把六张牌推到你面前。'
    };
  }
  const quips = [
    '不对。胡桃把抹布拧成麻花，又看了你一眼。',
    '还不是。它没有腿，却天天替人应声。'
  ];
  const quip = quips[Math.min(session.riddleAttempts - 1, quips.length - 1)];
  const hint = session.riddleAttempts >= 2 ? ` ${RIDDLE_HINT}` : '';
  return { correct: false, notice: `${quip}${hint}` };
}

export function flipMemoryCard(session, index) {
  requireStage(session, 'memory');
  if (!Number.isInteger(index) || index < 0 || index >= session.deck.length) {
    throw new GameError('BAD_CARD', '没有这张牌。');
  }
  if (session.matched.includes(index)) {
    throw new GameError('CARD_MATCHED', '这张已经配对，安安静静躺在桌上了。');
  }
  if (session.flipped.includes(index)) {
    throw new GameError('CARD_ALREADY_UP', '这张已经翻开了，换一张吧。');
  }
  session.memoryMoves += 1;
  if (session.flipped.length === 0) {
    session.flipped = [index];
    return {
      result: 'first',
      reveal: [{ index, symbol: session.deck[index] }],
      notice: '翻开了第一张。'
    };
  }
  const other = session.flipped[0];
  const firstSymbol = session.deck[other];
  const secondSymbol = session.deck[index];
  session.flipped = [];
  const reveal = [
    { index: other, symbol: firstSymbol },
    { index, symbol: secondSymbol }
  ];
  if (firstSymbol === secondSymbol) {
    session.matched.push(other, index);
    if (session.matched.length === session.deck.length) {
      session.stage = 'permission';
      return {
        result: 'match',
        reveal,
        notice: '最后两张也配对啦。桌上多了一张快递单：下一关只看你给不给多余的“权限”。'
      };
    }
    return { result: 'match', reveal, notice: '成对！它们留在桌上了。' };
  }
  return { result: 'miss', reveal, notice: '不一样。记住它们的位置，胡桃只帮你一秒。' };
}

export function choosePermission(session, id) {
  requireStage(session, 'permission');
  if (typeof id !== 'string' || !PERMISSION_CHOICES.some((c) => c.id === id)) {
    throw new GameError('BAD_PERMISSION', '没有这张权限卡。');
  }
  session.permissionAttempts += 1;
  if (id === 'photo-once') {
    session.stage = 'fill';
    return {
      correct: true,
      notice: '门只收走了那张合成合照，授权当场作废。门后没有密钥，只有一张「最小授权大师」贴纸。还差最后一格啦。'
    };
  }
  const quips = {
    all: '全盘都给了……胡桃赶紧抢回来：“权限给多了，我害怕！”再来。',
    contacts: '通讯录？门只想认识门口那张合照。给多了。',
    camera: '相机一直开着？胡桃捂住镜头：“不用不用。”给多了。',
    admin: '“把锁也送出去？”胡桃眼睛都瞪圆了。给多了给多了。'
  };
  const hint = session.permissionAttempts >= 1 ? ` ${PERMISSION_CASE.hint}` : '';
  return { correct: false, notice: `${quips[id]}${hint}` };
}

export function guessFill(session, raw) {
  requireStage(session, 'fill');
  const value = String(raw ?? '').trim();
  session.fillAttempts += 1;
  if (value === '4') {
    session.stage = 'reward';
    session.completedAt = Date.now();
    return {
      correct: true,
      notice: '啪嗒。最后一格落进去，抽屉弹开了——里面躺着一张「胡桃整活许可证」。'
    };
  }
  const hint = session.fillAttempts >= 2 ? ` ${FILL_HINT}` : '';
  return {
    correct: false,
    notice: `不、不对。胡桃从门缝里探出头：“就缺那个梗呀。”${hint}`
  };
}

export function useFakeKey(session) {
  requireStage(session, 'reward');
  session.fakeKeyTries += 1;
  const lines = [
    '打不开。这串数只够去胡桃奶茶铺取一杯喝的。',
    '它连旁边的售货机都打不开。胡桃说：别试啦——真的钥匙根本没放进游戏里。',
    '试了第三次。你看着 114514 沉默了。胡桃在里屋笑出了声。'
  ];
  return { ok: false, message: lines[Math.min(session.fakeKeyTries - 1, lines.length - 1)] };
}

export function publicState(session) {
  const state = {
    stage: session.stage,
    stageIndex: STAGES.indexOf(session.stage),
    ticket: session.ticket,
    tag: session.tag,
    fakeKeyTries: session.fakeKeyTries
  };
  if (session.stage === 'lights') {
    state.lights = {
      tiles: [...session.lights],
      moves: session.lightsMoves,
      hint: session.lightsHint,
      hintAvailable: session.lightsMoves >= 3
    };
  } else if (session.stage === 'riddle') {
    state.riddle = {
      question: RIDDLE_QUESTION,
      attempts: session.riddleAttempts,
      hint: session.riddleAttempts >= 2 ? RIDDLE_HINT : null
    };
  } else if (session.stage === 'memory') {
    state.memory = {
      cards: session.deck.map((symbol, index) => {
        const matched = session.matched.includes(index);
        const up = session.flipped.includes(index);
        return {
          index,
          state: matched ? 'matched' : up ? 'up' : 'down',
          symbol: matched || up ? symbol : null
        };
      }),
      moves: session.memoryMoves,
      pairs: session.matched.length / 2,
      totalPairs: 6
    };
  } else if (session.stage === 'permission') {
    state.permission = {
      title: PERMISSION_CASE.title,
      brief: PERMISSION_CASE.brief,
      choices: session.permissionOrder.map((id) => PERMISSION_CHOICES.find((c) => c.id === id)),
      attempts: session.permissionAttempts,
      hint: session.permissionAttempts >= 1 ? PERMISSION_CASE.hint : null
    };
  } else if (session.stage === 'fill') {
    state.fill = {
      slots: [...FILL_SLOTS],
      attempts: session.fillAttempts,
      hint: session.fillAttempts >= 2 ? FILL_HINT : null
    };
  } else if (session.stage === 'reward') {
    state.reward = { ...REWARD, completedAt: session.completedAt };
  }
  return state;
}
