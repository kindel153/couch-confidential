// The TV (shared screen). Shows everything; players act on their phones.
const app = $('#app');
const params = new URLSearchParams(location.search);
let room, state, joinBase = location.origin;

async function init() {
  if (params.get('code') && params.get('token')) room = { code: params.get('code'), hostToken: params.get('token') };
  else room = JSON.parse(sessionStorage.getItem('cc-tv') || 'null') || (await api('/api/create', {}));
  sessionStorage.setItem('cc-tv', JSON.stringify(room));
  const info = await api('/api/info');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (info.publicUrl) joinBase = info.publicUrl.replace(/\/$/, '');
  else if (local && info.lan && info.lan.length) joinBase = info.lan[0];
  listen(`/events?room=${room.code}&tv=${room.hostToken}`, (s) => { state = s; render(); }, newRoom);
}
function newRoom() { sessionStorage.removeItem('cc-tv'); location.href = '/tv'; }
const act = (action, extra = {}) => api('/api/act', { code: room.code, hostToken: room.hostToken, action, ...extra });

const chip = (p, cls = '') => `<span class="chip ${cls} ${p.online ? '' : 'offline'}" style="background:${p.color}">${p.isBot ? '🤖 ' : ''}${esc(p.name)}</span>`;
const dots = (s, ids) => (ids || []).map((id) => `<span class="dot" style="background:${playerById(s, id).color}" title="${esc(playerById(s, id).name)}"></span>`).join('');

function header(s) {
  let mid = '';
  if (s.round && ['question', 'reveal', 'warn'].includes(s.phase)) mid = `${esc(s.round.name)} · ${s.round.itemIndex + 1} of ${s.round.itemCount}${s.round.mult > 1 ? ' <span class="badge">2× POINTS</span>' : ''}`;
  return `<header><div class="logo">Couch <span>Confidential</span></div><div>${mid}</div><div class="muted">Room <b>${esc(s.code)}</b></div></header>`;
}

function hostbar(s) {
  const b = [];
  if (s.phase === 'aboutme') b.push('<button class="ghost small" data-act="skip">Skip waiting ▶</button>');
  if (['intro', 'warn', 'reveal', 'scores'].includes(s.phase)) b.push('<button class="ghost small" data-act="skip">Next ▶</button>');
  if (s.phase === 'question') b.push('<button class="ghost small" data-act="skip">End timer</button>');
  return `<div class="hostbar">${b.join('')}</div>`;
}

// ---------------- activity screens ----------------
const SCREENS = {
  pick: {
    question: (s) => `<div class="q">${esc(s.item.data.q)}</div>
      <div class="choices">${s.item.data.choices.map((c, i) => `<div class="choice"><span class="tag" style="background:${CHOICE_COLORS[i]}">${LETTERS[i]}</span>${esc(c)}</div>`).join('')}</div>`,
    reveal: (s) => `<div class="q">${esc(s.item.data.q)}</div>
      <div class="choices">${s.item.data.choices.map((c, i) => `<div class="choice ${i === s.outcome.reveal.correctIndex ? 'correct' : 'wrong'}"><span class="tag" style="background:${CHOICE_COLORS[i]}">${LETTERS[i]}</span>${esc(c)}<span class="who">${dots(s, s.outcome.reveal.picks[i])}</span></div>`).join('')}</div>`,
  },
  closest: {
    question: (s) => `<div class="q">${esc(s.item.data.q)}</div><div class="center bigword muted">🔢</div>`,
    reveal: (s) => {
      const r = s.outcome.reveal, vals = [r.answer, ...r.guesses.map((g) => g.n)];
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi === lo) { lo -= 1; hi += 1; }
      const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
      const x = (v) => ((v - lo) / (hi - lo)) * 100;
      return `<div class="q">${esc(s.item.data.q)}</div>
        <div class="numline"><div class="axis"></div>
          ${(() => {
            // Group equal guesses, and stagger labels that would overlap.
            const groups = {};
            for (const g of r.guesses) (groups[g.n] = groups[g.n] || []).push(g.id);
            let lastX = -99, level = 0;
            return Object.keys(groups).map(Number).sort((a, b) => a - b).map((n) => {
              const pos = x(n);
              level = pos - lastX < 14 ? (level + 1) % 3 : 0;
              lastX = pos;
              const ids = groups[n];
              return `<div class="mark" style="left:${pos}%"><span style="margin-bottom:${level * 2.2}vw">${ids.map((id) => esc(playerById(s, id).name)).join(', ')}: ${n}</span><span>${ids.map((id) => `<span class="dot" style="background:${playerById(s, id).color}"></span>`).join('')}</span></div>`;
            }).join('');
          })()}
          <div class="target" style="left:${x(r.answer)}%"><span>${esc(r.correctText)}</span></div>
        </div>`;
    },
  },
  rank: {
    question: (s) => `<div class="q">${esc(s.item.data.q)}</div>
      <div class="howto">Rank everyone from most likely to least likely. Match the group to score!</div>
      <div class="players">${s.item.data.players.map((id) => chip({ ...playerById(s, id), online: true }, 'done')).join('')}</div>`,
    reveal: (s) => `<div class="q">${esc(s.item.data.q)}</div><div class="howto">The group says…</div>
      <div class="olist">${s.outcome.reveal.consensus.map((id, i) => `<div class="row rise" style="animation-delay:${i * 0.15}s"><span class="rank">${i + 1}.</span><span class="dot" style="background:${playerById(s, id).color}"></span><span class="name">${esc(playerById(s, id).name)}</span></div>`).join('')}</div>`,
  },
  order: {
    question: (s) => `<div class="q">Put it in order: ${esc(s.item.data.q)}</div>
      <div class="olist">${s.item.data.items.map((t) => `<div class="row"><span class="name">${esc(t)}</span></div>`).join('')}</div>`,
    reveal: (s) => `<div class="q">${esc(s.item.data.q)}</div>
      <div class="olist">${s.outcome.reveal.correct.map((t, i) => `<div class="row rise" style="animation-delay:${i * 0.15}s;background:rgba(61,220,151,.25)"><span class="rank">${i + 1}.</span><span class="name">${esc(t)}</span></div>`).join('')}</div>`,
  },
  tf: {
    question: (s) => `<div class="tf"><div class="pips">${Array.from({ length: s.item.data.total }, (_, i) => `<span class="${i <= s.item.data.step ? 'on' : ''}"></span>`).join('')}</div>
      <div class="statement pop" key="${s.item.data.step}">${esc(s.item.data.text)}</div><div class="bigword"><span style="color:var(--mint)">TRUE</span> or <span style="color:var(--pink)">FALSE</span>?</div></div>`,
    reveal: (s) => `<div class="olist" style="width:min(80vw,1200px)">${s.outcome.reveal.statements.map(([t, v], i) => `<div class="row rise" style="animation-delay:${i * 0.12}s;font-size:1.7vw"><span class="name">${esc(t)}</span><b class="${v ? 'up' : 'down'}">${v ? 'TRUE' : 'FALSE'}</b></div>`).join('')}</div>`,
  },
  whosaid: {
    question: (s) => `<div class="center" style="gap:1.5vw"><div class="howto" style="font-size:2vw">${esc(s.item.data.label)}…</div><div class="quote pop">“${esc(s.item.data.answer)}”</div><div class="q" style="font-size:2.4vw">Who said it?</div></div>`,
    reveal: (s) => {
      const w = playerById(s, s.outcome.reveal.writerId);
      return `<div class="center" style="gap:1.5vw"><div class="quote">“${esc(s.item.data.answer)}”</div>
        <div class="bigword pop" style="color:${w.color}">${esc(w.name)}!</div></div>`;
    },
  },
};

function resultsStrip(s) {
  const rows = s.players.slice().sort((a, b) => (s.outcome.results[b.id]?.delta || 0) - (s.outcome.results[a.id]?.delta || 0));
  return `<div class="players">${rows.map((p) => {
    const r = s.outcome.results[p.id] || { delta: 0 };
    return `<span class="chip" style="background:${p.color}">${esc(p.name)} <b>${r.delta > 0 ? '+' + r.delta : r.delta || '0'}</b></span>`;
  }).join('')}</div>`;
}

function standings(s, final) {
  const rows = s.players.slice().sort((a, b) => b.score - a.score);
  return `<div class="board">${rows.map((p, i) => {
    const before = s.prevRanks && s.prevRanks[p.id];
    const mv = before && !final ? before - (i + 1) : 0;
    return `<div class="row rise" style="animation-delay:${i * 0.08}s"><span class="rank">${i + 1}.</span><span class="dot" style="background:${p.color}"></span><span class="name">${p.isBot ? '🤖 ' : ''}${esc(p.name)}</span>
      <span class="move ${mv > 0 ? 'up' : mv < 0 ? 'down' : ''}">${mv > 0 ? '▲' + mv : mv < 0 ? '▼' + -mv : ''}</span><span>${p.score}</span></div>`;
  }).join('')}</div>`;
}

// ---------------- main render ----------------
let lastKey = '';
function render() {
  const s = state;
  const key = JSON.stringify([s.phase, s.item && s.item.uid, s.item && s.item.data.step, s.answered, s.players.map((p) => [p.id, p.online, p.aboutMeDone, p.score]), s.quick]);
  if (key === lastKey) return;
  lastKey = key;
  let body = '';

  if (s.phase === 'lobby') {
    const url = `${joinBase}/play?room=${s.code}`;
    let qr = '';
    try { const q = qrcode(0, 'M'); q.addData(url); q.make(); qr = q.createSvgTag(8, 0); } catch {}
    const n = s.players.length;
    body = `<div class="stage"><div class="lobby">
        <div class="qr">${qr}</div>
        <div><div class="muted" style="font-size:2vw">Scan the code, or go to</div>
          <div style="font-size:2.4vw;font-weight:800">${esc(joinBase.replace(/^https?:\/\//, ''))}/play</div>
          <div class="muted" style="font-size:2vw;margin-top:1vw">Room code</div><div class="code">${esc(s.code)}</div></div>
      </div>
      <div class="players">${s.players.map((p) => chip(p, 'done pop') .replace('</span>', p.isBot ? ` <span class="x" data-kick="${p.id}">✕</span></span>` : '</span>')).join('') || '<span class="muted">Waiting for players…</span>'}</div>
      <div class="center muted">${n < s.minPlayers ? `Need ${s.minPlayers - n} more player${s.minPlayers - n === 1 ? '' : 's'}. Testing alone? Add bots.` : 'The first player to join is the host and starts the game from their phone.'}</div></div>
      <div class="hostbar">
        <button class="ghost small" data-act="addBot" ${n >= s.maxPlayers ? 'disabled' : ''}>🤖 Add a bot</button>
        <button class="ghost small" data-quick>${s.quick ? '⚡ Quick test mode: ON' : 'Quick test mode: off'}</button>
        <button data-act="start" ${n < s.minPlayers ? 'disabled' : ''}>▶ Start game</button>
      </div>`;
  } else if (s.phase === 'aboutme') {
    body = `<div class="stage center"><div class="bigword pop">About Me</div>
      <div style="font-size:2vw" class="muted">Answer 5 quick questions about yourself on your phone. Keep it secret!</div>
      <div class="board">${s.players.map((p) => `<div class="row"><span class="dot" style="background:${p.color}"></span><span class="name">${p.isBot ? '🤖 ' : ''}${esc(p.name)}</span><span>${p.aboutMeDone === p.aboutMeTotal ? '✅ Done' : `${p.aboutMeDone} / ${p.aboutMeTotal}`}</span></div>`).join('')}</div></div>${hostbar(s)}`;
  } else if (s.phase === 'intro') {
    body = `<div class="stage center"><div class="muted" style="font-size:2vw">${s.round.finale ? 'Last up' : `Round ${s.round.index + 1}`}</div>
      <div class="bigword pop" style="font-size:7vw">${esc(s.round.name)}</div>
      <div style="font-size:2.2vw" class="rise">${esc(s.round.tagline)}</div>
      ${s.round.mult > 1 ? '<div class="badge pop" style="font-size:2.5vw;padding:.4em 1em">DOUBLE POINTS</div>' : ''}</div>${hostbar(s)}`;
  } else if (s.phase === 'warn') {
    body = `${header(s)}<div class="stage center"><div class="bigword pop" style="font-size:7vw">⚡ ${esc(s.warn.title)}</div>
      <div style="font-size:2.6vw;font-weight:800" class="rise">${esc(s.warn.title2)}</div>
      <div style="font-size:2.2vw" class="rise muted">${esc(s.warn.text)}</div></div>${hostbar(s)}`;
  } else if (s.phase === 'question') {
    const it = s.item, sub = it.subjectId && playerById(s, it.subjectId);
    const voters = s.players.filter((p) => p.id !== it.subjectId);
    body = `${header(s)}<div class="stage">
      <div class="howto"><b>${esc(it.title)}</b> · ${esc(it.howTo)}</div>
      ${sub && it.type !== 'whosaid' ? `<div class="about">🔍 This one's about ${esc(sub.name)}! ${esc(sub.name)} sits back and hopes you get it wrong.</div>` : ''}
      ${SCREENS[it.type].question(s)}
      <div class="timerrow"><div class="bar"><div id="bar"></div></div><div class="timer" id="t"></div></div>
      <div class="players">${voters.map((p) => chip(p, s.answered.includes(p.id) ? 'done' : 'waiting')).join('')}</div></div>${hostbar(s)}`;
  } else if (s.phase === 'reveal') {
    const m = s.outcome.mystery;
    body = `${header(s)}<div class="stage">${SCREENS[s.item.type].reveal(s)}
      ${m && m.delta > 0 ? `<div class="about pop">🕵️ ${esc(playerById(s, m.pid).name)} fooled ${m.fooled} and gets a Mystery bonus of +${m.delta}!</div>` : ''}
      ${resultsStrip(s)}</div>${hostbar(s)}`;
  } else if (s.phase === 'scores') {
    body = `${header(s)}<div class="stage"><div class="center bigword" style="font-size:4vw">Scores after ${esc(s.round.name)}</div>${standings(s)}</div>${hostbar(s)}`;
  } else if (s.phase === 'results') {
    const w = s.results.winners.map((id) => playerById(s, id));
    body = `${header(s)}<div class="stage"><div class="center"><div class="bigword pop">🏆 ${w.map((p) => `<span style="color:${p.color}">${esc(p.name)}</span>`).join(' & ')} win${w.length > 1 ? '' : 's'}!</div></div>
      <div class="awards">${s.results.awards.map((a, i) => { const p = playerById(s, a.pid); return `<div class="award rise" style="animation-delay:${0.4 + i * 0.25}s"><b>${esc(a.title)}</b><span style="color:${p.color};font-weight:900;font-size:2vw">${esc(p.name)}</span><div class="muted">${esc(a.why)}</div></div>`; }).join('')}</div>
      ${standings(s, true)}</div>
      <div class="hostbar"><button data-act="start">▶ Play again</button><button class="ghost small" data-new>New room</button></div>`;
  }
  app.innerHTML = body;
  $$('[data-act]').forEach((b) => (b.onclick = () => act(b.dataset.act)));
  $$('[data-kick]').forEach((b) => (b.onclick = () => act('kick', { target: b.dataset.kick })));
  const q = $('[data-quick]'); if (q) q.onclick = () => act('quick', { on: !s.quick });
  const nr = $('[data-new]'); if (nr) nr.onclick = newRoom;
  tick();
}

function tick() {
  if (!state || state.phase !== 'question') return;
  const it = state.item;
  const end = it.type === 'tf' ? it.data.stepEndsAt : it.endsAt;
  const total = it.type === 'tf' ? (it.endsAt - it.startedAt) / it.data.total : it.endsAt - it.startedAt;
  const left = secondsLeft(state, end);
  const t = $('#t'), bar = $('#bar');
  if (t) t.textContent = Math.ceil(left);
  if (bar) bar.style.width = `${Math.min(100, (left * 1000 / total) * 100)}%`;
}
setInterval(tick, 200);
init();
