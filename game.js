// The game engine: one Room per party. Knows nothing about web pages;
// server.js turns room state into live updates for the TV and phones.
const crypto = require('crypto');
const C = require('./content');
const { ACTIVITIES } = require('./activities');

const COLORS = [
  { id: 'coral', hex: '#ff5d73' }, { id: 'sun', hex: '#ffb627' }, { id: 'mint', hex: '#3ddc97' }, { id: 'sky', hex: '#4cc9f0' },
  { id: 'grape', hex: '#b388ff' }, { id: 'bubblegum', hex: '#ff8fab' }, { id: 'lime', hex: '#c5f467' }, { id: 'peach', hex: '#ffa463' },
];
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 8;
const TIMES = { intro: 4, warn: 5, reveal: 8, scores: 7, aboutMe: 180 };
const BOT_NAMES = ['Robo Rita', 'Beep Bob', 'Sir Bolt', 'Pixel Pam', 'Gizmo Gus', 'Chip Chloe', 'Data Dan', 'Byte Bea'];
const BOT_WORDS = ['Mime school', 'A song about tacos', 'Juggling spoons', 'A lamp shaped like a duck', 'Celery', 'Escalators', 'Night shift at a car wash', 'Whistling with my nose'];

const id = () => crypto.randomBytes(8).toString('hex');
const rand = (n) => crypto.randomInt(n);
const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = rand(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const fill = (s, name) => s.replace('{name}', name);

class Room {
  constructor(code, onChange) {
    this.code = code;
    this.hostToken = id();
    this.onChange = onChange || (() => {});
    this.players = [];
    this.phase = 'lobby';
    this.quick = false;
    this.rounds = [];
    this.ri = 0; this.ii = 0;
    this.item = null; this.answers = new Map(); this.outcome = null;
    this.used = { pick: new Set(), closest: new Set(), order: new Set(), tf: new Set(), rank: new Set() };
    this.timer = null; this.stepTimer = null; this.botTimers = [];
    this.touched = Date.now();
    this.prevRanks = {};
    this.results = null;
  }

  // ---------- helpers ----------
  get host() { return this.players.find((p) => !p.isBot) || null; }
  changed() { this.touched = Date.now(); this.onChange(this); }
  // Quick test mode shortens the waiting screens only, never the time players get to answer.
  scale(sec, answering = false) { return sec * (this.quick && !answering ? 0.4 : 1) * 1000; }
  after(sec, fn) { clearTimeout(this.timer); this.timer = setTimeout(fn, this.scale(sec)); }
  clearTimers() { clearTimeout(this.timer); clearTimeout(this.stepTimer); this.botTimers.forEach(clearTimeout); this.botTimers = []; }
  bot(ms, fn) { this.botTimers.push(setTimeout(fn, ms)); }
  player(pid) { return this.players.find((p) => p.id === pid); }
  destroy() { this.clearTimers(); }

  // ---------- lobby ----------
  addPlayer({ name, color, isBot = false }) {
    if (this.phase !== 'lobby' && this.phase !== 'results') return { error: 'That game already started. Wait for the next one!' };
    if (this.players.length >= MAX_PLAYERS) return { error: 'This room is full (8 players).' };
    name = String(name || '').replace(/[^\p{L}\p{N} _.!'-]/gu, '').trim().slice(0, 12);
    if (!name) return { error: 'Please enter a nickname.' };
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { error: 'Someone already has that name.' };
    const taken = new Set(this.players.map((p) => p.color));
    let c = COLORS.find((x) => x.id === color && !taken.has(x.hex)) || COLORS.find((x) => !taken.has(x.hex));
    const p = { id: id(), secret: id(), name, color: c.hex, isBot, score: 0, clients: new Set(), aboutMe: null, seenPrompts: new Set(), stats: null };
    this.players.push(p);
    this.changed();
    return { player: p };
  }

  addBot() {
    const name = BOT_NAMES.find((n) => !this.players.some((p) => p.name === n));
    if (!name) return { error: 'No more bots' };
    return this.addPlayer({ name, isBot: true });
  }

  removePlayer(pid) {
    if (this.phase !== 'lobby' && this.phase !== 'results') return;
    this.players = this.players.filter((p) => p.id !== pid);
    this.changed();
  }

  // ---------- game start + About Me ----------
  start() {
    if (this.players.length < MIN_PLAYERS) return { error: `Need at least ${MIN_PLAYERS} players. Add a bot to test!` };
    this.clearTimers();
    for (const p of this.players) {
      p.score = 0;
      p.stats = { mysteryPoints: 0, mysteryCount: 0, friendPoints: 0, generalPoints: 0, fooled: 0 };
      p.aboutMe = { prompts: this.dealPrompts(p), answers: {} };
    }
    this.prevRanks = {};
    this.results = null;
    this.phase = 'aboutme';
    this.after(TIMES.aboutMe, () => this.finishAboutMe());
    for (const p of this.players.filter((x) => x.isBot)) this.botAboutMe(p);
    this.changed();
    return { ok: true };
  }

  dealPrompts(p) {
    const take = (kind, n) => {
      const all = C.ABOUT_ME.filter((x) => x.kind === kind);
      let fresh = all.filter((x) => !p.seenPrompts.has(x.id));
      if (fresh.length < n) { all.forEach((x) => p.seenPrompts.delete(x.id)); fresh = all; }
      return shuffle(fresh).slice(0, n);
    };
    const picks = [...take('number', 2), ...take('pick', 2), ...take('words', 1)];
    picks.forEach((x) => p.seenPrompts.add(x.id));
    return shuffle(picks).map((x) => x.id);
  }

  answerAboutMe(p, promptId, value) {
    if (this.phase !== 'aboutme' || !p.aboutMe || !p.aboutMe.prompts.includes(promptId)) return { error: 'Not now' };
    if (p.aboutMe.answers[promptId] !== undefined) return { error: 'Already answered' };
    const pr = C.ABOUT_ME.find((x) => x.id === promptId);
    let v;
    if (pr.kind === 'number') { v = Math.round(Number(value)); if (!Number.isFinite(v) || v < 0 || v > pr.max) return { error: `Pick a number from 0 to ${pr.max}` }; }
    else if (pr.kind === 'pick') { v = Number(value); if (!Number.isInteger(v) || v < 0 || v >= pr.options.length) return { error: 'Pick one' }; }
    else { v = String(value || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!v) return { error: 'Type a few words' }; }
    p.aboutMe.answers[promptId] = v;
    if (this.players.every((x) => Object.keys(x.aboutMe.answers).length === x.aboutMe.prompts.length)) this.finishAboutMe();
    else this.changed();
    return { ok: true };
  }

  finishAboutMe() {
    if (this.phase !== 'aboutme') return;
    this.clearTimers();
    this.buildPlan();
    this.ri = 0;
    this.showIntro();
  }

  // ---------- building the game ----------
  buildPlan() {
    const pool = { number: [], pick: [], words: [] };
    for (const p of this.players) for (const [pid, v] of Object.entries(p.aboutMe.answers)) {
      const pr = C.ABOUT_ME.find((x) => x.id === pid);
      pool[pr.kind].push({ subject: p, pr, v });
    }
    // Spread friend questions across players: always use the least-asked-about player next.
    const asked = Object.fromEntries(this.players.map((p) => [p.id, 0]));
    const takeFriend = (kind) => {
      const list = shuffle(pool[kind]).sort((a, b) => asked[a.subject.id] - asked[b.subject.id]);
      const got = list[0];
      if (!got) return null;
      pool[kind] = pool[kind].filter((x) => x !== got);
      asked[got.subject.id]++;
      return got;
    };
    const fromList = (list, key) => {
      let free = list.map((_, i) => i).filter((i) => !this.used[key].has(i));
      if (!free.length) { this.used[key].clear(); free = list.map((_, i) => i); }
      const i = free[rand(free.length)];
      this.used[key].add(i);
      return list[i];
    };
    const build = (slot) => {
      if (slot === 'fpick') {
        const f = takeFriend('pick');
        if (!f) return build('pick');
        return { type: 'pick', kind: 'friend', subjectId: f.subject.id, data: { q: fill(f.pr.friend, f.subject.name), choices: f.pr.options, answer: f.v } };
      }
      if (slot === 'fclosest') {
        const f = takeFriend('number');
        if (!f) return build('closest');
        return { type: 'closest', kind: 'friend', subjectId: f.subject.id, data: { q: fill(f.pr.friend, f.subject.name), answer: f.v, unit: '' } };
      }
      if (slot === 'ffriend') return build(rand(2) ? 'fpick' : 'fclosest');
      if (slot === 'rank') {
        if (this.players.length < 3) return build('pick');
        return { type: 'rank', kind: 'friend', data: { q: `Who is most likely to ${fromList(C.RANK, 'rank')}?`, playerIds: shuffle(this.players.map((p) => p.id)) } };
      }
      if (slot === 'pick') return { type: 'pick', kind: 'general', data: { ...fromList(C.PICK, 'pick') } };
      if (slot === 'closest') return { type: 'closest', kind: 'general', data: { ...fromList(C.CLOSEST, 'closest') } };
      if (slot === 'order') {
        const o = fromList(C.ORDER, 'order');
        let sh; do sh = shuffle(o.items.map((_, i) => i)); while (sh.every((v, i) => v === i));
        return { type: 'order', kind: 'general', data: { q: o.q, items: o.items, shuffle: sh } };
      }
      if (slot === 'tf') {
        const st = []; for (let k = 0; k < 5; k++) st.push(fromList(C.TRUE_FALSE, 'tf'));
        return { type: 'tf', kind: 'general', data: { statements: st } };
      }
      throw new Error('unknown slot ' + slot);
    };
    const R = (name, tagline, mult, slots) => ({ name, tagline, mult, items: slots.map(build) });
    this.rounds = [
      R('Warm Up', 'Mostly trivia, with one question about someone here.', 1, ['pick', 'tf', 'ffriend', 'order', 'closest']),
      R('Getting Personal', 'Half trivia, half about you.', 1, ['fpick', 'pick', 'rank', 'closest', 'fclosest']),
      R('Full Exposure', 'Almost all about you. Points are DOUBLED!', 2, ['fpick', 'rank', 'fclosest', 'tf', 'ffriend']),
    ];
    const words = shuffle(pool.words).slice(0, 3);
    if (words.length >= 1) {
      this.rounds.push({
        name: 'Finale: Who Said It?', tagline: 'Guess who wrote each answer. Fool everyone for bonus points!', mult: 1, finale: true,
        items: words.map((w) => ({ type: 'whosaid', kind: 'friend', subjectId: w.subject.id, data: { label: w.pr.finale, answer: w.v, playerIds: shuffle(this.players.map((p) => p.id)) } })),
      });
    }
    for (const r of this.rounds) for (const it of r.items) it.uid = id();
  }

  // ---------- flow ----------
  showIntro() {
    this.clearTimers();
    this.phase = 'intro';
    this.ii = 0;
    this.item = null; this.outcome = null;
    this.prevRanks = this.ranks();
    this.after(TIMES.intro, () => this.startItem());
    this.changed();
  }

  startItem() {
    this.clearTimers();
    const it = this.rounds[this.ri].items[this.ii];
    const act = ACTIVITIES[it.type];
    if (act.warning && this.phase !== 'warn') {
      // Heads-up screen before fast activities, so nobody is caught off guard.
      this.phase = 'warn';
      this.item = null; this.outcome = null;
      this.warn = { ...act.warning, title2: act.title };
      this.after(TIMES.warn, () => this.startItem());
      return this.changed();
    }
    const now = Date.now();
    it.startedAt = now;
    it.endsAt = now + this.scale(act.seconds, true);
    if (act.steps) { it.step = 0; it.stepEndsAt = now + this.scale(act.stepSeconds, true); this.stepTimer = setTimeout(() => this.advanceStep(), this.scale(act.stepSeconds, true)); }
    this.item = it;
    this.answers = new Map();
    this.outcome = null;
    this.phase = 'question';
    if (!act.steps) { clearTimeout(this.timer); this.timer = setTimeout(() => this.reveal(), this.scale(act.seconds, true)); }
    this.scheduleBots();
    this.changed();
  }

  advanceStep() {
    const it = this.item, act = ACTIVITIES[it.type];
    if (this.phase !== 'question' || !act.steps) return;
    clearTimeout(this.stepTimer);
    if (it.step >= act.steps - 1) return this.reveal();
    it.step++;
    it.stepEndsAt = Date.now() + this.scale(act.stepSeconds, true);
    this.stepTimer = setTimeout(() => this.advanceStep(), this.scale(act.stepSeconds, true));
    this.scheduleBots();
    this.changed();
  }

  eligible(p, it = this.item) { return !(it.subjectId && it.subjectId === p.id); }

  answer(p, uid, input) {
    if (this.phase !== 'question' || !this.item || (uid && uid !== this.item.uid)) return { error: 'Too late!' };
    if (!this.eligible(p)) return { error: "This one's about you. Sit back and watch!" };
    const act = ACTIVITIES[this.item.type];
    const next = act.accept(this.item, this.answers.get(p.id), input, Date.now());
    if (!next) return { error: 'That answer did not count' };
    this.answers.set(p.id, next);
    const voters = this.players.filter((x) => this.eligible(x));
    if (act.steps) {
      if (voters.every((x) => act.answeredStep(this.item, this.answers.get(x.id)))) this.advanceStep();
      else this.changed();
    } else if (voters.every((x) => this.answers.has(x.id))) this.reveal();
    else this.changed();
    return { ok: true };
  }

  reveal() {
    if (this.phase !== 'question') return;
    this.clearTimers();
    const it = this.item, act = ACTIVITIES[it.type], mult = this.rounds[this.ri].mult;
    const out = act.score(it, this.answers, this.players);
    for (const p of this.players) {
      const r = out.results[p.id];
      r.delta *= mult;
      p.score += r.delta;
      if (r.delta > 0) p.stats[it.kind === 'friend' ? 'friendPoints' : 'generalPoints'] += r.delta;
    }
    out.mystery = null;
    if (it.subjectId) {
      const s = this.player(it.subjectId);
      const each = out.bonusEach || 30;
      const delta = each * out.wrong * mult;
      if (s) {
        s.score += delta; s.stats.mysteryPoints += delta; s.stats.fooled += out.wrong;
        if (out.wrong > 0) s.stats.mysteryCount++;
        out.results[s.id] = { ...out.results[s.id], delta: (out.results[s.id].delta || 0) + delta, detail: delta ? `Mystery bonus! Fooled ${out.wrong}` : out.results[s.id].detail };
      }
      out.mystery = { pid: it.subjectId, delta, fooled: out.wrong };
    }
    this.outcome = out;
    this.phase = 'reveal';
    this.after(TIMES.reveal, () => this.next());
    this.changed();
  }

  next() {
    this.clearTimers();
    const round = this.rounds[this.ri];
    if (this.phase === 'reveal' && this.ii < round.items.length - 1) { this.ii++; return this.startItem(); }
    if (this.phase === 'reveal' && !round.finale && this.ri < this.rounds.length - 1) {
      this.phase = 'scores'; this.item = null;
      this.after(TIMES.scores, () => this.next());
      return this.changed();
    }
    if (this.phase === 'scores') { this.ri++; return this.showIntro(); }
    this.finish();
  }

  finish() {
    this.clearTimers();
    const sorted = this.standings();
    const best = (key) => {
      const top = this.players.filter((p) => p.stats[key] > 0).sort((a, b) => b.stats[key] - a.stats[key])[0];
      return top ? top.id : null;
    };
    this.results = {
      winners: sorted.filter((p) => p.score === sorted[0].score && p.stats.mysteryCount === sorted[0].stats.mysteryCount).map((p) => p.id),
      awards: [
        { title: 'Best Kept Secret', why: 'Hardest to figure out', pid: best('mysteryPoints') },
        { title: 'Best Friend', why: 'Knew everyone best', pid: best('friendPoints') },
        { title: 'Trivia Brain', why: 'Most trivia points', pid: best('generalPoints') },
      ].filter((a) => a.pid),
    };
    this.phase = 'results';
    this.item = null; this.outcome = null;
    this.changed();
  }

  // Host button: skip ahead from wherever we are.
  skip() {
    if (this.phase === 'aboutme') this.finishAboutMe();
    else if (this.phase === 'intro' || this.phase === 'warn') this.startItem();
    else if (this.phase === 'question') this.reveal();
    else if (this.phase === 'reveal' || this.phase === 'scores') this.next();
  }

  standings() { return this.players.slice().sort((a, b) => b.score - a.score || b.stats.mysteryCount - a.stats.mysteryCount); }
  ranks() { return Object.fromEntries(this.standings().map((p, i) => [p.id, i + 1])); }

  // ---------- bots (for testing alone) ----------
  botAboutMe(p) {
    p.aboutMe.prompts.forEach((pid, i) => {
      this.bot(this.scale(1.5 + i * 1.5 + Math.random() * 2) / 1, () => {
        const pr = C.ABOUT_ME.find((x) => x.id === pid);
        const v = pr.kind === 'number' ? rand(Math.min(pr.max, 30) + 1) : pr.kind === 'pick' ? rand(pr.options.length) : BOT_WORDS[rand(BOT_WORDS.length)];
        this.answerAboutMe(p, pid, v);
      });
    });
  }

  scheduleBots() {
    const it = this.item, act = ACTIVITIES[it.type];
    const window = this.scale(act.steps ? act.stepSeconds : act.seconds, true) * (this.quick ? 0.4 : 1); // bots answer sooner in quick mode
    for (const p of this.players.filter((x) => x.isBot && this.eligible(x))) {
      const wait = window * (0.15 + Math.random() * 0.55);
      const uid = it.uid, step = it.step;
      this.bot(wait, () => {
        if (!this.item || this.item.uid !== uid || (act.steps && this.item.step !== step)) return;
        this.answer(p, uid, botGuess(it, p));
      });
    }
  }
}

function botGuess(it, p) {
  const d = it.data, lucky = Math.random() < 0.55;
  switch (it.type) {
    case 'pick': return { choice: lucky ? d.answer : rand(d.choices.length) };
    case 'closest': return { number: Math.max(0, Math.round(d.answer * (0.6 + Math.random() * 0.8) + (lucky ? 0 : rand(5)))) };
    case 'rank': return { order: shuffle(d.playerIds) };
    case 'order': return { order: lucky && Math.random() < 0.5 ? d.items.map((_, i) => d.shuffle.indexOf(i)) : shuffle(d.items.map((_, i) => i)) };
    case 'tf': return { i: it.step, value: lucky ? d.statements[it.step][1] : Math.random() < 0.5 };
    case 'whosaid': { const others = d.playerIds.filter((x) => x !== p.id); return { pid: lucky ? it.subjectId : others[rand(others.length)] }; }
  }
}

module.exports = { Room, COLORS, MIN_PLAYERS, MAX_PLAYERS };
