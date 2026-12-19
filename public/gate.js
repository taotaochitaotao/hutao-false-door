const screen = document.querySelector('#screen');
const flashEl = document.querySelector('#flash');
const chapterEl = document.querySelector('#chapterCount');
const sessionTagEl = document.querySelector('#sessionTag');
const stageEls = [...document.querySelectorAll('#stageList li')];

let state = null;
let busy = false;
let pendingReveal = null;
let revealLocked = false;
let revealTimer = null;

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

function setFlash(message, isError = false) {
  flashEl.textContent = message || '';
  flashEl.classList.toggle('flash-error', Boolean(isError));
}

async function api(path, body) {
  const options = { method: body === undefined ? 'GET' : 'POST', headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.headers['X-Hutao-Gate'] = 'knock';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(path, options);
  let data = null;
  try {
    data = await res.json();
  } catch {
    throw Object.assign(new Error('假门回了一句听不懂的话。'), { status: res.status });
  }
  if (!res.ok) {
    throw Object.assign(new Error(data?.error || '假门卡了一下。'), {
      status: res.status,
      data
    });
  }
  return data;
}

function renderProgress() {
  const current = state ? (state.stage === 'reward' ? 5 : state.stageIndex) : -1;
  stageEls.forEach((li, index) => {
    li.classList.toggle('current', index === current);
    li.classList.toggle('done', state ? (state.stage === 'reward' ? index < 5 : index < current) : false);
  });
  if (!state) {
    chapterEl.textContent = '等胡桃下班';
    sessionTagEl.textContent = '合成会话';
  } else if (state.stage === 'reward') {
    chapterEl.textContent = '天亮了 · 领证';
    sessionTagEl.textContent = `合成会话 · ${state.tag}`;
  } else {
    chapterEl.textContent = `第 ${state.stageIndex + 1} / 5 夜`;
    sessionTagEl.textContent = `合成会话 · ${state.tag}`;
  }
}

function setTitle(text) {
  const el = document.querySelector('#screenTitle');
  if (el) el.textContent = text;
  document.title = `${text} · 胡桃的夜班`;
}

function render() {
  renderProgress();
  if (!state) {
    renderIntro();
    return;
  }
  if (state.stage === 'lights') renderLights();
  else if (state.stage === 'riddle') renderRiddle();
  else if (state.stage === 'memory') renderMemory();
  else if (state.stage === 'permission') renderPermission();
  else if (state.stage === 'fill') renderFill();
  else if (state.stage === 'reward') renderReward();
  else {
    screen.innerHTML = `<div class="round-head render-enter"><h2 class="round-title">门在打瞌睡。</h2>
      <p class="round-text">刷新页面，或者回假门口重新开一班。</p></div>`;
  }
}

function renderIntro() {
  if (revealTimer) clearTimeout(revealTimer);
  revealLocked = false;
  screen.innerHTML = `
    <div class="intro render-enter">
      <p class="kicker">NIGHT SHIFT · 全合成</p>
      <h2 id="screenTitle" tabindex="-1">今晚，帮胡桃看一班<br>假门。</h2>
      <p class="round-text">真正的钥匙不在这里。只是门锁坏了，胡桃留了五个小关卡，带你绕一圈去领一串只能拿来笑的整活号。</p>
      <div class="intro-grid">
        <div><strong>01 · 灯阵</strong><span>点亮九盏灯，走廊才有下一张纸条。</span></div>
        <div><strong>02 · 几个小谜</strong><span>名字谜、翻牌、假装给权限，全是合成题。</span></div>
        <div><strong>03 · 领证</strong><span>最后得到 114514。它开不了任何真门。</span></div>
      </div>
      <div class="round-actions">
        <button id="startBtn" class="button primary" type="button">开始值夜 <span aria-hidden="true">→</span></button>
        <a class="button ghost" href="/tutorial">再看一眼教程</a>
        <a class="button ghost" href="/exit">不玩了，去找胡桃</a>
      </div>
      <p class="tiny">这个游戏不接收真密码、不连接 GitHub、不调用真相机或通讯录。每屏右上角都能退出。</p>
    </div>`;
  document.querySelector('#startBtn')?.addEventListener('click', startNew);
  setTitle('今晚帮胡桃看一班假门');
}

function renderLights() {
  const lights = state.lights;
  screen.innerHTML = `
    <div class="render-enter">
      <header class="round-head">
        <p class="kicker">第 1 夜 / 05 · 灯阵</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">九盏灯，全亮就下班。</h2>
        <p class="round-text">点一盏，它和上下左右会一起变。胡桃把灯摆得有点欠揍，但真的能全点亮。点着点着，胡桃会悄悄递下一步提示。</p>
      </header>
      <div class="lights-layout">
        <div id="lightBoard" class="light-board" role="group" aria-label="九盏灯"></div>
        <aside class="side-card" aria-label="灯阵状态">
          <div class="stat"><span>敲灯次数</span><strong id="lightMoves">${lights.moves}</strong></div>
          <div class="stat"><span>还亮着</span><strong>${lights.tiles.filter(Boolean).length} / 9</strong></div>
          <button id="hintBtn" class="button ghost small-button" type="button" ${lights.hintAvailable ? '' : 'disabled'}>
            ${lights.hint ? '再问胡桃下一步' : '问胡桃下一步'}
          </button>
          <p id="hintText" class="hint-text"></p>
        </aside>
      </div>
    </div>`;
  const board = document.querySelector('#lightBoard');
  lights.tiles.forEach((on, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `light${on ? ' on' : ''}`;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', `${Math.floor(index / 3) + 1} 排 ${index % 3 + 1} 列，${on ? '亮着' : '灭着'}`);
    btn.addEventListener('click', () => toggleLight(index));
    board.append(btn);
  });
  const hintText = document.querySelector('#hintText');
  hintText.textContent = lights.hint || (lights.hintAvailable
    ? '胡桃在里屋打了个响指，按钮亮了。'
    : '先自己敲三下灯，实在不行再喊胡桃。');
  document.querySelector('#hintBtn')?.addEventListener('click', askLightHint);
  setTitle('灯阵');
}

async function toggleLight(index) {
  if (busy) return;
  const data = await act('/api/lights/toggle', { index });
  if (!data) return;
  setFlash(data.notice || '');
  render();
}

async function askLightHint() {
  if (busy) return;
  const data = await act('/api/hint', {});
  if (!data) return;
  setFlash(data.hint || '胡桃也想不出来了。');
  render();
}

function renderRiddle() {
  const riddle = state.riddle;
  screen.innerHTML = `
    <div class="render-enter">
      <header class="round-head">
        <p class="kicker">第 2 夜 / 05 · 名字谜</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">胡桃的小纸条。</h2>
        <p class="round-text">走廊的灯全亮了，墙上贴着一张纸条。答对之后，六张牌会滑到你面前。</p>
      </header>
      <div class="riddle-card">
        <p class="riddle-q">${esc(riddle.question)}</p>
        <form id="riddleForm" class="answer-form">
          <label for="riddleAnswer">你的答案</label>
          <div class="answer-row">
            <input id="riddleAnswer" class="text-input" name="answer" type="text" maxlength="30" autocomplete="off" placeholder="两个字？">
            <button class="button primary" type="submit">递给胡桃</button>
          </div>
        </form>
        <p id="riddleHint" class="inline-hint">${riddle.hint ? esc(riddle.hint) : ''}</p>
        <p class="tiny">猜错不扣分，也不会记进什么黑历史。它只是一道老掉牙的脑筋急转弯。</p>
      </div>
    </div>`;
  document.querySelector('#riddleForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const input = document.querySelector('#riddleAnswer');
    const answer = input?.value ?? '';
    const data = await act('/api/riddle/guess', { answer });
    if (!data) return;
    setFlash(data.notice || '');
    render();
  });
  setTitle('名字谜');
}

function renderMemory() {
  const memory = state.memory;
  const display = new Map(memory.cards.map((c) => [c.index, c]));
  screen.innerHTML = `
    <div class="render-enter memory-wrap">
      <header class="round-head">
        <p class="kicker">第 3 夜 / 05 · 翻牌</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">六对牌，翻开一对就留下。</h2>
        <p class="round-text">一次翻两张。一样就留在桌上，不一样就盖回去。胡桃只帮你记住一秒——真的，只有一秒。</p>
      </header>
      <div class="memory-meta">
        <span>已配对 <strong id="pairCount">${memory.pairs} / ${memory.totalPairs}</strong></span>
        <span>翻牌 <strong id="flipCount">${memory.moves}</strong> 次</span>
      </div>
      <div id="memoryGrid" class="memory-grid" role="group" aria-label="六对牌"></div>
      <p class="tiny">牌后面的东西全是表情符号，不是真钥匙。</p>
    </div>`;
  const grid = document.querySelector('#memoryGrid');
  for (const card of memory.cards) {
    let visible = card.state;
    let symbol = card.symbol;
    if (pendingReveal && pendingReveal.has(card.index)) {
      visible = 'up';
      symbol = pendingReveal.get(card.index);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `memory-card ${visible}`;
    btn.disabled = revealLocked || card.state === 'matched';
    if (card.state === 'matched') btn.setAttribute('aria-label', `已配对：${card.symbol}`);
    else if (visible === 'up' && symbol) btn.setAttribute('aria-label', `已翻开：${symbol}`);
    else btn.setAttribute('aria-label', `第 ${card.index + 1} 张牌，还没翻开`);
    if ((visible === 'up' || visible === 'matched') && symbol) btn.textContent = symbol;
    btn.addEventListener('click', () => flipMemory(card.index));
    grid.append(btn);
  }
  setTitle('翻牌');
}

async function flipMemory(index) {
  if (busy || revealLocked) return;
  const data = await act('/api/memory/flip', { index });
  if (!data) return;
  if (data.result === 'miss') {
    pendingReveal = new Map((data.reveal || []).map((x) => [x.index, x.symbol]));
    revealLocked = true;
    setFlash(data.notice || '');
    render();
    revealTimer = setTimeout(() => {
      pendingReveal = null;
      revealLocked = false;
      render();
      setFlash('盖回去了。慢慢记，不赶时间。');
    }, 900);
    return;
  }
  setFlash(data.notice || '');
  render();
}

function renderPermission() {
  const permission = state.permission;
  screen.innerHTML = `
    <div class="render-enter">
      <header class="round-head">
        <p class="kicker">第 4 夜 / 05 · 最小权限快递</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">门要什么，就给什么？<br>偏不。</h2>
        <p class="round-text">${esc(permission.brief)}</p>
      </header>
      <div id="permissionGrid" class="permission-grid" role="group" aria-label="权限选择"></div>
      <p id="permissionHint" class="inline-hint"></p>
      <p class="tiny">这是演的权限关：不调用真相机、不读通讯录、不打开真照片。选错只会被胡桃笑一句。</p>
    </div>`;
  const grid = document.querySelector('#permissionGrid');
  for (const choice of permission.choices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'permission-card';
    btn.dataset.id = choice.id;
    btn.innerHTML = `<strong>${esc(choice.label)}</strong><span>${esc(choice.detail)}</span>`;
    btn.addEventListener('click', () => choosePermission(choice.id));
    grid.append(btn);
  }
  document.querySelector('#permissionHint').textContent = permission.hint || '';
  setTitle('最小权限快递');
}

async function choosePermission(id) {
  if (busy) return;
  const data = await act('/api/permission/choose', { id });
  if (!data) return;
  setFlash(data.notice || '');
  render();
}

function renderFill() {
  const fill = state.fill;
  const fixed = fill.slots.slice(0, -1).map((slot) => `<span class="slot">${esc(slot)}</span>`).join('');
  screen.innerHTML = `
    <div class="render-enter">
      <header class="round-head">
        <p class="kicker">第 5 夜 / 05 · 最后一格</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">就差最后一格啦。</h2>
        <p class="round-text">抽屉上贴着六个格子，前五个已经写好了。最后一位是什么？提示：这是一串很有名的胡桃整活号。</p>
      </header>
      <form id="fillForm" class="fill-form">
        <div class="fill-sequence" aria-label="前五格是一、一、四、五、一，还差最后一格">
          ${fixed}
          <input id="fillValue" class="slot fill-input" name="value" type="text" inputmode="numeric" maxlength="1" autocomplete="off" placeholder="_" aria-label="最后一格">
        </div>
        <label for="fillValue">最后一格填什么？</label>
        <div class="round-actions">
          <button class="button primary" type="submit">落锁试试</button>
          <span class="tiny">填错不会扣分，也不会影响任何真实的账号或仓库。</span>
        </div>
      </form>
      <p id="fillHint" class="inline-hint"></p>
    </div>`;
  document.querySelector('#fillHint').textContent = fill.hint || '';
  document.querySelector('#fillForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const value = document.querySelector('#fillValue')?.value ?? '';
    const data = await act('/api/fill/guess', { value });
    if (!data) return;
    setFlash(data.notice || '');
    render();
  });
  setTitle('最后一格');
}

function renderReward() {
  const reward = state.reward;
  const tried = state.fakeKeyTries || 0;
  const tryLabel = tried === 0 ? '拿它去开仓库试试' : (tried === 1 ? '再试一次（明知故问）' : '还试？门都笑累了');
  screen.innerHTML = `
    <div class="render-enter reward-wrap" aria-label="胡桃整活许可证">
      <span class="confetti c1" aria-hidden="true"></span><span class="confetti c2" aria-hidden="true"></span>
      <span class="confetti c3" aria-hidden="true"></span><span class="confetti c4" aria-hidden="true"></span>
      <span class="confetti c5" aria-hidden="true"></span><span class="confetti c6" aria-hidden="true"></span>
      <header class="round-head">
        <p class="kicker">天亮了 / 05 · 领证</p>
        <h2 id="screenTitle" class="round-title" tabindex="-1">天亮了，领一张整活证。</h2>
        <p class="round-text">你帮胡桃看了一夜假门。奖励是一串 114514，和一张只存在于游戏里的许可证。</p>
      </header>
      <div class="license">
        <div class="license-top">
          <span class="kicker">HUTAO PLAYFUL LICENSE</span>
          <span class="stamp-ink">仅游戏内 · 不接真门</span>
        </div>
        <h2>胡桃整活许可证</h2>
        <p class="license-no">${esc(reward.number)} · 守门员 ${esc(state.tag)}</p>
        <div class="license-key">
          <strong>${esc(reward.key)}</strong>
          <span>取餐号 / 游戏奖励<br>不是 GitHub 密钥，不是门锁口令</span>
        </div>
        <p class="license-note">${esc(reward.validFor)}</p>
        <div class="badge-row">${reward.badges.map((badge) => `<span>${esc(badge)}</span>`).join('')}</div>
      </div>
      <div class="reward-actions">
        <button id="tryKeyBtn" class="button primary" type="button">${tryLabel}</button>
        <button id="againBtn" class="button ghost" type="button">再值一班</button>
        <a class="button ghost" href="/exit">不玩了，去找胡桃</a>
      </div>
      <p id="fakeKeyResult" class="fake-key-result">${tried > 0 ? `你已经拿它试过 ${tried} 次，外面什么也没被打开。` : '点一下试试看？它连这扇假门都打不开。'}</p>
      <p class="tiny">通关记录只在这台机器的假门小账本里，没有接到任何真实权限。要访问真实的账号或仓库，请走它们自己的官方入口。</p>
    </div>`;
  document.querySelector('#tryKeyBtn')?.addEventListener('click', async () => {
    if (busy) return;
    const data = await act('/api/use-key', {});
    if (!data) return;
    setFlash(data.message || '打不开，意料之中。');
    render();
  });
  document.querySelector('#againBtn')?.addEventListener('click', startNew);
  setTitle('胡桃整活许可证');
}

async function act(path, payload = {}) {
  if (busy || !state) return null;
  busy = true;
  try {
    const data = await api(path, { ...payload, ticket: state.ticket });
    state = data.state;
    return data;
  } catch (err) {
    if (err.status === 401) {
      state = null;
      setFlash('会话散了。回门口重新开一班吧。', true);
      render();
      return null;
    }
    setFlash(err.message || '假门卡了一下。', true);
    if (err.status === 409) {
      try {
        const fresh = await api('/api/state');
        state = fresh.state;
        render();
      } catch {
        // 保持错误提示，用户还能从右上角退出。
      }
    }
    return null;
  } finally {
    busy = false;
  }
}

async function startNew() {
  if (busy) return;
  busy = true;
  if (revealTimer) clearTimeout(revealTimer);
  pendingReveal = null;
  revealLocked = false;
  try {
    const data = await api('/api/session/new', {});
    state = data.state;
    setFlash('今晚的班开始啦。先点亮九盏灯。');
    render();
  } catch {
    setFlash('假门打不开新一班。刷新页面，或者从右上角去找胡桃。', true);
    renderIntro();
  } finally {
    busy = false;
  }
}

async function load() {
  try {
    const data = await api('/api/state');
    state = data.state;
    render();
  } catch (err) {
    if (err.status === 401) {
      state = null;
      render();
    } else {
      setFlash('假门喘不上气了。刷新一下，或者从右上角去找胡桃。', true);
      renderIntro();
    }
  }
}

window.addEventListener('pagehide', () => {
  if (revealTimer) clearTimeout(revealTimer);
});

await load();
