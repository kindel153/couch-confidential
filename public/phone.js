// The phone controller. Each player sees only their own screen.
const app = $('#app');
const params = new URLSearchParams(location.search);
const slot = params.get('slot') || '';            // lets the simulator run several phones in one browser
const KEY = 'cc-player' + slot;
const urlRoom = (params.get('room') || '').toUpperCase();
let me = JSON.parse(localStorage.getItem(KEY) || 'null');
if (me && urlRoom && urlRoom !== me.code) me = null;
let state, conn, draft = {}, lastKey = '', busy = false, pickedColor = null;

// ---------------- joining ----------------
async function showJoin(error = '') {
  const code = urlRoom || (me && me.code) || '';
  app.innerHTML = `<div class="center" style="margin-top:10px"><div class="logo" style="font-size:2rem">Couch <span>Confidential</span></div></div>
    <label>Room code<input id="code" maxlength="4" autocapitalize="characters" autocomplete="off" value="${esc(code)}" style="text-transform:uppercase;letter-spacing:.3em;font-weight:900"></label>
    <label>Nickname<input id="name" maxlength="12" autocomplete="off" value="${esc(params.get('name') || localStorage.getItem('cc-name' + slot) || '')}"></label>
    <div><b>Pick your color</b><div class="swatches" id="sw" style="margin-top:8px"></div></div>
    <div class="err" id="err">${esc(error)}</div>
    <button class="go" id="join">Join game</button>`;
  $('#join').onclick = join;
  $('#code').oninput = () => { if ($('#code').value.length === 4) loadColors(); };
  if (code.length === 4) loadColors(); else drawSwatches([], []);
  if (params.get('auto') && code && $('#name').value && !error) join();
}
async function loadColors() {
  const r = await api(`/api/room?code=${$('#code').value.trim().toUpperCase()}`);
  if (!r.ok) { $('#err').textContent = r.error; return drawSwatches([], []); }
  $('#err').textContent = '';
  drawSwatches(r.colors, r.taken);
}
function drawSwatches(colors, taken) {
  const sw = $('#sw'); if (!sw) return;
  if (pickedColor && taken.includes(colors.find((c) => c.id === pickedColor)?.hex)) pickedColor = null;
  sw.innerHTML = colors.map((c) => `<button style="background:${c.hex}" data-c="${c.id}" class="${pickedColor === c.id ? 'sel' : ''}" ${taken.includes(c.hex) ? 'disabled' : ''} aria-label="${c.id}"></button>`).join('') || '<span class="muted">Enter the room code to see colors</span>';
  $$('[data-c]', sw).forEach((b) => (b.onclick = () => { pickedColor = b.dataset.c; drawSwatches(colors, taken); }));
}
async function join() {
  const code = $('#code').value.trim().toUpperCase(), name = $('#name').value.trim();
  localStorage.setItem('cc-name' + slot, name);
  const r = await api('/api/join', { code, name, color: pickedColor });
  if (!r.ok) return showJoin(r.error);
  me = { code: r.code, pid: r.pid, secret: r.secret };
  localStorage.setItem(KEY, JSON.stringify(me));
  connect();
}
async function connect() {
  const r = await api('/api/join', { ...me, rejoinOnly: true });
  if (!r.ok) { localStorage.removeItem(KEY); me = null; return showJoin(); }
  conn && conn.close();
  conn = listen(`/events?room=${me.code}&pid=${me.pid}&secret=${me.secret}`, (s) => { state = s; render(); }, () => { localStorage.removeItem(KEY); me = null; showJoin('That room closed. Ask for the new code on the TV.'); });
}
const act = async (action, extra = {}) => {
  if (busy) return; busy = true;
  const r = await api('/api/act', { code: me.code, pid: me.pid, secret: me.secret, action, ...extra });
  busy = false;
  if (!r.ok) { const e = $('#err'); if (e) e.textContent = r.error; }
  return r;
};
const answer = (input) => act('answer', { uid: state.item.uid, input });

// ---------------- screens ----------------
const topBar = (s) => `<div class="top"><span><span style="color:${s.me.color}">●</span> ${esc(s.me.name)}${s.me.isHost ? ' <span class="badge">HOST</span>' : ''}</span><span>${s.me.score} pts</span></div>`;
const status = (big, small = '') => `<div class="center status pop">${big}${small ? `<small>${small}</small>` : ''}</div>`;

function hostControls(s) {
  if (!s.me.isHost) return '';
  const b = [];
  if (s.phase === 'lobby') {
    b.push(`<button class="ghost small" data-h="addBot">🤖 Add a bot</button>`);
    b.push(`<button data-h="start" ${s.players.length < s.minPlayers ? 'disabled' : ''}>▶ Start game</button>`);
  } else if (s.phase === 'results') b.push(`<button data-h="start">▶ Play again</button>`);
  else if (s.phase === 'aboutme') b.push(`<button class="ghost small" data-h="skip">Skip waiting ▶</button>`);
  else if (s.phase === 'question') b.push(`<button class="ghost small" data-h="skip">End timer</button>`);
  else b.push(`<button class="ghost small" data-h="skip">Next ▶</button>`);
  return `<div class="hostctl"><div class="lbl">Host controls</div>${b.join('')}</div>`;
}

// Tap-in-order list used by Rank Your Friends and Put It in Order.
function sequence(labels, values, onLock, hint) {
  draft.seq = draft.seq || [];
  const draw = () => {
    $('#body').innerHTML = `<div class="muted">${hint}</div><div class="seq">${labels.map((l, i) => {
      const pos = draft.seq.indexOf(values[i]);
      return `<button data-i="${i}" class="${pos >= 0 ? 'picked' : ''}"><span class="n">${pos >= 0 ? pos + 1 : ''}</span>${l}</button>`;
    }).join('')}</div>
      <div style="display:flex;gap:8px"><button class="ghost" id="reset" style="flex:1">Reset</button><button class="go" id="lock" style="flex:2" ${draft.seq.length === labels.length ? '' : 'disabled'}>Lock it in 🔒</button></div><div class="err" id="err"></div>`;
    $$('[data-i]').forEach((b) => (b.onclick = () => {
      const v = values[+b.dataset.i];
      const at = draft.seq.indexOf(v);
      if (at >= 0) draft.seq.splice(at, 1); else draft.seq.push(v);
      draw();
    }));
    $('#reset').onclick = () => { draft.seq = []; draw(); };
    $('#lock').onclick = () => onLock(draft.seq.slice());
  };
  draw();
}

const CONTROLS = {
  pick(s) {
    $('#body').innerHTML = `<div class="q">${esc(s.item.data.q)}</div>
      <div class="opts">${s.item.data.choices.map((c, i) => `<button data-c="${i}" style="background:${CHOICE_COLORS[i]}">${LETTERS[i]}. ${esc(c)}</button>`).join('')}</div><div class="err" id="err"></div>`;
    $$('[data-c]').forEach((b) => (b.onclick = () => answer({ choice: +b.dataset.c })));
  },
  closest(s) {
    $('#body').innerHTML = `<div class="q">${esc(s.item.data.q)}</div>
      <input id="num" type="number" inputmode="numeric" min="0" placeholder="Your guess${s.item.data.unit ? ' (' + esc(s.item.data.unit) + ')' : ''}">
      <button class="go" id="lock">Lock it in 🔒</button><div class="err" id="err"></div>`;
    const go = () => { const v = $('#num').value; if (v === '') { $('#err').textContent = 'Type a number first'; return; } answer({ number: Number(v) }); };
    $('#lock').onclick = go;
    $('#num').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $('#num').focus();
  },
  rank(s) {
    const ids = s.item.data.players;
    $('#body').innerHTML = `<div class="q">${esc(s.item.data.q)}</div><div id="body2"></div>`;
    const holder = $('#body'); holder.id = 'x'; $('#body2').id = 'body';
    sequence(ids.map((id) => `<span class="dot" style="background:${playerById(s, id).color};width:18px;height:18px"></span> ${esc(playerById(s, id).name)}${id === s.me.id ? ' (you)' : ''}`), ids, (order) => answer({ order }), 'Tap from MOST likely to LEAST likely.');
  },
  order(s) {
    const items = s.item.data.items;
    $('#body').innerHTML = `<div class="q">${esc(s.item.data.q)}</div><div id="body2"></div>`;
    const holder = $('#body'); holder.id = 'x'; $('#body2').id = 'body';
    sequence(items.map(esc), items.map((_, i) => i), (order) => answer({ order }), 'Tap them in order, first to last.');
  },
  tf(s) {
    const d = s.item.data;
    $('#body').innerHTML = `<div class="muted">Statement ${d.step + 1} of ${d.total}</div><div class="q pop">${esc(d.text)}</div>
      <div class="tflike"><button class="t" data-v="1">TRUE</button><button class="f" data-v="0">FALSE</button></div><div class="err" id="err"></div>`;
    $$('[data-v]').forEach((b) => (b.onclick = () => answer({ i: d.step, value: b.dataset.v === '1' })));
  },
  whosaid(s) {
    const others = s.item.data.players.filter((id) => id !== s.me.id);
    $('#body').innerHTML = `<div class="muted">${esc(s.item.data.label)}…</div><div class="q">“${esc(s.item.data.answer)}”</div><div class="muted">Who said it?</div>
      <div class="opts plain">${others.map((id) => `<button data-p="${id}"><span class="dot" style="background:${playerById(s, id).color};width:18px;height:18px"></span> ${esc(playerById(s, id).name)}</button>`).join('')}</div><div class="err" id="err"></div>`;
    $$('[data-p]').forEach((b) => (b.onclick = () => answer({ pid: b.dataset.p })));
  },
};

function aboutMeScreen(s) {
  const next = s.aboutMe.find((p) => !p.done);
  const doneN = s.aboutMe.filter((p) => p.done).length;
  if (!next) return status('All done! 🎉', 'Waiting for everyone else to finish.');
  let ctl = '';
  if (next.kind === 'number') ctl = `<input id="v" type="number" inputmode="numeric" min="0" max="${next.max}" placeholder="Type a number"><button class="go" id="ok">Next ▶</button>`;
  else if (next.kind === 'pick') ctl = `<div class="opts">${next.options.map((o, i) => `<button data-o="${i}" style="background:${CHOICE_COLORS[i]}">${esc(o)}</button>`).join('')}</div>`;
  else ctl = `<input id="v" maxlength="60" placeholder="A few words" autocomplete="off"><button class="go" id="ok">Next ▶</button><div class="muted" style="font-size:.9rem">This might show up on the TV later. Keep it fun!</div>`;
  return `<div class="muted">About Me · ${doneN + 1} of ${s.aboutMe.length} · only you can see this</div>
    <div class="q" style="font-size:1.5rem">${esc(next.ask)}</div>${ctl}<div class="err" id="err"></div>`;
}

function render() {
  const s = state;
  // Only redraw when something that matters to this phone changed, so typing isn't wiped.
  const key = JSON.stringify([s.phase, s.item && s.item.uid, s.item && s.item.data.step, !!s.myAnswer && JSON.stringify(s.myAnswer).length, s.aboutMe && s.aboutMe.map((p) => p.done), s.me.isHost, s.me.score,
    s.phase === 'lobby' || s.phase === 'results' ? s.players.length : 0]);
  if (key === lastKey) return;
  if (!s.item || !lastKey.includes(s.item.uid)) draft = {};
  lastKey = key;

  let body = '';
  if (s.phase === 'lobby') {
    body = status("You're in! 🎉", s.me.isHost ? `You're the host. Press Start when everyone has joined (${s.players.length} so far).` : 'Look at the TV. The host starts the game.');
  } else if (s.phase === 'aboutme') {
    body = aboutMeScreen(s);
  } else if (s.phase === 'intro') {
    body = status(`Get ready!<br>${esc(s.round.name)}`, esc(s.round.tagline));
  } else if (s.phase === 'warn') {
    body = status(`⚡ ${esc(s.warn.title)}`, esc(s.warn.text));
  } else if (s.phase === 'question') {
    const it = s.item;
    const stepDone = it.type === 'tf' && s.myAnswer && s.myAnswer[it.data.step] !== undefined;
    if (!s.canAnswer) body = status("This one's about you! 🤫", 'Sit back. You get bonus points for everyone who gets it wrong.');
    else if ((s.myAnswer && it.type !== 'tf') || stepDone) body = status('Locked in 🔒', it.type === 'tf' ? 'Next statement coming…' : 'Watch the TV.');
    else body = `<div class="muted"><b>${esc(it.title)}</b> · ${esc(it.howTo)}</div><div class="ptimer"><div id="pt"></div></div><div id="body" style="display:flex;flex-direction:column;gap:12px"></div>`;
  } else if (s.phase === 'reveal') {
    const r = s.outcome.results[s.me.id] || { delta: 0, detail: '' };
    const color = r.delta > 0 ? 'var(--mint)' : '#fff';
    body = `<div class="center status pop" style="color:${color}">${r.delta > 0 ? (r.right ? 'Nailed it! 🎉' : 'Nice! 👍') : 'No points 😬'}<br>${r.delta > 0 ? '+' + r.delta : '0'}<small style="color:#fff">${esc(r.detail || '')}</small></div>`;
  } else if (s.phase === 'scores') {
    const place = s.players.slice().sort((a, b) => b.score - a.score).findIndex((p) => p.id === s.me.id) + 1;
    body = status(`You're #${place}`, `of ${s.players.length} players`);
  } else if (s.phase === 'results') {
    const place = s.players.slice().sort((a, b) => b.score - a.score).findIndex((p) => p.id === s.me.id) + 1;
    const mine = s.results.awards.filter((a) => a.pid === s.me.id);
    body = status(s.results.winners.includes(s.me.id) ? 'You win! 🏆' : `You finished #${place}`, mine.length ? `Your award${mine.length > 1 ? 's' : ''}: ${mine.map((a) => esc(a.title)).join(', ')}` : 'Watch the TV for the awards.');
  }
  app.innerHTML = topBar(s) + body + hostControls(s);
  $$('[data-h]').forEach((b) => (b.onclick = () => act(b.dataset.h)));
  if (s.phase === 'question' && $('#body')) CONTROLS[s.item.type](s);
  if (s.phase === 'aboutme') {
    const next = s.aboutMe.find((p) => !p.done);
    if (next) {
      const send = (v) => act('aboutme', { promptId: next.id, value: v });
      $$('[data-o]').forEach((b) => (b.onclick = () => send(+b.dataset.o)));
      const ok = $('#ok');
      if (ok) {
        const go = () => { const v = $('#v').value.trim(); if (v === '') { $('#err').textContent = 'Answer first'; return; } send(next.kind === 'number' ? Number(v) : v); };
        ok.onclick = go; $('#v').onkeydown = (e) => { if (e.key === 'Enter') go(); }; $('#v').focus();
      }
    }
  }
  tick();
}

function tick() {
  if (!state || state.phase !== 'question') return;
  const it = state.item, pt = $('#pt');
  if (!pt) return;
  const end = it.type === 'tf' ? it.data.stepEndsAt : it.endsAt;
  const total = it.type === 'tf' ? (it.endsAt - it.startedAt) / it.data.total : it.endsAt - it.startedAt;
  pt.style.width = `${Math.min(100, (secondsLeft(state, end) * 1000 / total) * 100)}%`;
}
setInterval(tick, 200);

if (me) connect(); else showJoin();
