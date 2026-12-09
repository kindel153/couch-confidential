// The five mini activities (plus the "Who Said It?" finale).
// Each activity knows: how long it lasts, what to show, which answers are
// allowed, and how to score. The game engine (game.js) handles the rest.
//
// To add a new activity: add an entry here, a way to build its questions in
// game.js (buildItem), and its screens in public/tv.js and public/phone.js.

const isInt = (n) => Number.isInteger(n);
const okPerm = (arr, n) => Array.isArray(arr) && arr.length === n && new Set(arr).size === n;

const ACTIVITIES = {
  pick: {
    title: 'Pick It',
    howTo: 'Tap the right answer. Faster = more points.',
    seconds: 15,
    publicData: (it) => ({ q: it.data.q, choices: it.data.choices }),
    accept(it, prev, input, now) {
      if (prev) return null;
      const c = Number(input && input.choice);
      if (!isInt(c) || c < 0 || c >= it.data.choices.length) return null;
      return { choice: c, at: now };
    },
    score(it, answers, players) {
      const results = {}, picks = {};
      let wrong = 0;
      for (const p of players) {
        const a = answers.get(p.id);
        if (!a) { results[p.id] = { delta: 0, detail: it.subjectId === p.id ? "It's about you!" : 'No answer' }; continue; }
        (picks[a.choice] = picks[a.choice] || []).push(p.id);
        const right = a.choice === it.data.answer;
        if (!right) wrong++;
        const left = Math.max(0, it.endsAt - a.at) / (it.endsAt - it.startedAt);
        results[p.id] = { delta: right ? 100 + Math.round(50 * left) : 0, detail: it.data.choices[a.choice], right };
      }
      return { results, wrong, reveal: { correctIndex: it.data.answer, correctText: it.data.choices[it.data.answer], picks } };
    },
  },

  closest: {
    title: 'Closest Number',
    howTo: 'Type a number. Closest guess wins.',
    seconds: 20,
    publicData: (it) => ({ q: it.data.q, unit: it.data.unit }),
    accept(it, prev, input, now) {
      if (prev) return null;
      const n = Number(input && input.number);
      if (!Number.isFinite(n) || n < 0 || n > 1e7) return null;
      return { number: Math.round(n), at: now };
    },
    score(it, answers, players) {
      const target = it.data.answer;
      const results = {}, guesses = [];
      for (const p of players) {
        const a = answers.get(p.id);
        results[p.id] = { delta: 0, detail: it.subjectId === p.id ? "It's about you!" : 'No answer' };
        if (a) guesses.push({ id: p.id, n: a.number, off: Math.abs(a.number - target) });
      }
      const offs = [...new Set(guesses.map((g) => g.off))].sort((a, b) => a - b);
      let wrong = 0;
      const fooledBy = Math.max(1, Math.round(Math.abs(target) * 0.1)); // more than 10% off counts as "wrong"
      for (const g of guesses) {
        const delta = g.off === offs[0] ? 150 : g.off === offs[1] ? 75 : 0;
        if (g.off > fooledBy) wrong++;
        results[g.id] = { delta, detail: `Guessed ${g.n}`, right: g.off === 0 };
      }
      return { results, wrong, reveal: { answer: target, unit: it.data.unit, correctText: `${target} ${it.data.unit}`.trim(), guesses } };
    },
  },

  rank: {
    title: 'Rank Your Friends',
    howTo: 'Tap everyone in order, from MOST likely to LEAST likely.',
    seconds: 30,
    publicData: (it) => ({ q: it.data.q, players: it.data.playerIds }),
    accept(it, prev, input, now) {
      if (prev) return null;
      const order = input && input.order;
      if (!okPerm(order, it.data.playerIds.length) || !order.every((id) => it.data.playerIds.includes(id))) return null;
      return { order: order.slice(), at: now };
    },
    score(it, answers, players) {
      const ids = it.data.playerIds;
      const sum = Object.fromEntries(ids.map((id) => [id, 0]));
      let n = 0;
      for (const a of answers.values()) { n++; a.order.forEach((id, i) => (sum[id] += i)); }
      const names = Object.fromEntries(players.map((p) => [p.id, p.name]));
      const consensus = ids.slice().sort((a, b) => sum[a] - sum[b] || names[a].localeCompare(names[b]));
      const results = {};
      for (const p of players) {
        const a = answers.get(p.id);
        if (!a) { results[p.id] = { delta: 0, detail: 'No answer' }; continue; }
        const hits = a.order.filter((id, i) => consensus[i] === id).length;
        results[p.id] = { delta: 50 * hits, detail: `${hits} matched the group`, right: hits === ids.length };
      }
      return { results, wrong: 0, reveal: { consensus, voters: n } };
    },
  },

  order: {
    title: 'Put It in Order',
    howTo: 'Tap the items in the right order.',
    seconds: 25,
    publicData: (it) => ({ q: it.data.q, items: it.data.shuffle.map((i) => it.data.items[i]) }),
    accept(it, prev, input, now) {
      if (prev) return null;
      const order = input && input.order;
      if (!okPerm(order, it.data.items.length) || !order.every((i) => isInt(i) && i >= 0 && i < it.data.items.length)) return null;
      return { order: order.slice(), at: now };
    },
    score(it, answers, players) {
      const results = {};
      for (const p of players) {
        const a = answers.get(p.id);
        if (!a) { results[p.id] = { delta: 0, detail: 'No answer' }; continue; }
        // a.order lists positions in the shuffled list; map back to the true item index.
        const hits = a.order.filter((shownIdx, pos) => it.data.shuffle[shownIdx] === pos).length;
        results[p.id] = { delta: 50 * hits, detail: `${hits} of ${it.data.items.length} in place`, right: hits === it.data.items.length };
      }
      return { results, wrong: 0, reveal: { correct: it.data.items } };
    },
  },

  tf: {
    title: 'Lightning True or False',
    howTo: '5 quick statements, 8 seconds each. True or false?',
    steps: 5,
    stepSeconds: 8,
    seconds: 40,
    // Shown on a heads-up screen just before this activity starts.
    warning: { title: 'Speed round!', text: '5 statements, 8 seconds each. Get your thumbs ready on TRUE and FALSE.' },
    publicData: (it) => ({ step: it.step, total: it.data.statements.length, text: it.data.statements[it.step][0], stepEndsAt: it.stepEndsAt }),
    accept(it, prev, input, now) {
      const i = Number(input && input.i);
      if (i !== it.step || typeof (input && input.value) !== 'boolean') return null;
      const arr = prev ? prev.slice() : [];
      if (arr[i] !== undefined) return null;
      arr[i] = input.value;
      return arr;
    },
    answeredStep: (it, a) => !!a && a[it.step] !== undefined,
    score(it, answers, players) {
      const results = {};
      for (const p of players) {
        const a = answers.get(p.id) || [];
        const hits = it.data.statements.filter(([, truth], i) => a[i] === truth).length;
        results[p.id] = { delta: 40 * hits, detail: `${hits} of ${it.data.statements.length} right`, right: hits === it.data.statements.length };
      }
      return { results, wrong: 0, reveal: { statements: it.data.statements } };
    },
  },

  whosaid: {
    title: 'Who Said It?',
    howTo: 'Who wrote this? Pick the player.',
    seconds: 15,
    publicData: (it) => ({ label: it.data.label, answer: it.data.answer, players: it.data.playerIds }),
    accept(it, prev, input, now) {
      if (prev) return null;
      const id = input && input.pid;
      if (!it.data.playerIds.includes(id)) return null;
      return { pid: id, at: now };
    },
    score(it, answers, players) {
      const results = {}, picks = {};
      let wrong = 0;
      for (const p of players) {
        const a = answers.get(p.id);
        if (p.id === it.subjectId) { results[p.id] = { delta: 0, detail: 'You wrote this!' }; continue; }
        if (!a) { results[p.id] = { delta: 0, detail: 'No answer' }; continue; }
        (picks[a.pid] = picks[a.pid] || []).push(p.id);
        const right = a.pid === it.subjectId;
        if (!right) wrong++;
        results[p.id] = { delta: right ? 200 : 0, detail: right ? 'Got it!' : 'Fooled', right };
      }
      return { results, wrong, reveal: { writerId: it.subjectId, picks }, bonusEach: 100 };
    },
  },
};

module.exports = { ACTIVITIES };
