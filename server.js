// Couch Confidential web server. No extra installs needed: just Node.js 18+.
// Run:  node server.js   then open http://localhost:3000 on the TV/computer.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Room, COLORS, MIN_PLAYERS, MAX_PLAYERS } = require('./game');
const { ACTIVITIES } = require('./activities');
const C = require('./content');

const PORT = Number(process.env.PORT) || 3000;
const rooms = new Map();

function newCode() {
  const L = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes never spell words
  let c;
  do c = Array.from({ length: 4 }, () => L[crypto.randomInt(L.length)]).join('');
  while (rooms.has(c));
  return c;
}

// ---------- what each screen is allowed to see ----------
function view(room, me) {
  const host = room.host;
  const s = {
    code: room.code, phase: room.phase, quick: room.quick, minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS,
    serverNow: Date.now(), colors: COLORS,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, isBot: p.isBot, score: p.score, online: p.isBot || p.clients.size > 0,
      isHost: host && host.id === p.id,
      aboutMeDone: p.aboutMe ? Object.keys(p.aboutMe.answers).length : 0, aboutMeTotal: p.aboutMe ? p.aboutMe.prompts.length : 0,
    })),
  };
  if (room.rounds.length && room.phase !== 'lobby' && room.phase !== 'aboutme') {
    const r = room.rounds[room.ri];
    s.round = { index: room.ri, count: room.rounds.length, name: r.name, tagline: r.tagline, mult: r.mult, finale: !!r.finale, itemIndex: room.ii, itemCount: r.items.length };
  }
  if (room.item && (room.phase === 'question' || room.phase === 'reveal')) {
    const it = room.item, act = ACTIVITIES[it.type];
    s.item = { uid: it.uid, type: it.type, kind: it.kind, title: act.title, howTo: act.howTo, subjectId: it.subjectId || null, startedAt: it.startedAt, endsAt: it.endsAt, data: act.publicData(it) };
    s.answered = room.players.filter((p) => {
      const a = room.answers.get(p.id);
      return act.steps ? act.answeredStep(it, a) : !!a;
    }).map((p) => p.id);
  }
  if (room.phase === 'warn') s.warn = room.warn;
  if (room.phase === 'reveal') s.outcome = room.outcome;
  if (room.phase === 'scores' || room.phase === 'intro' || room.phase === 'results') s.prevRanks = room.prevRanks;
  if (room.phase === 'results') s.results = room.results;

  if (me) {
    s.me = { id: me.id, name: me.name, color: me.color, score: me.score, isHost: !!(host && host.id === me.id) };
    if (room.phase === 'aboutme' && me.aboutMe) {
      s.aboutMe = me.aboutMe.prompts.map((pid) => {
        const pr = C.ABOUT_ME.find((x) => x.id === pid);
        return { id: pid, kind: pr.kind, ask: pr.ask, options: pr.options, max: pr.max, done: me.aboutMe.answers[pid] !== undefined };
      });
    }
    if (s.item) { s.myAnswer = room.answers.get(me.id) || null; s.canAnswer = room.eligible(me); }
  }
  return s;
}

function send(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }
function broadcast(room) {
  const tvState = view(room, null);
  for (const res of room.tvClients) send(res, tvState);
  for (const p of room.players) if (p.clients.size) { const st = view(room, p); for (const res of p.clients) send(res, st); }
}

function createRoom() {
  const room = new Room(newCode(), broadcast);
  room.tvClients = new Set();
  rooms.set(room.code, room);
  return room;
}

function lanUrls() {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) urls.push(`http://${n.address}:${PORT}`);
  return urls;
}

// ---------- HTTP ----------
function readJson(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

const PAGES = { '/': 'index.html', '/tv': 'tv.html', '/play': 'phone.html', '/sim': 'sim.html' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const PUBLIC = path.join(__dirname, 'public');

function serveStatic(p, res) {
  const rel = PAGES[p] || p;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
  return true;
}

function findPlayer(room, body) { return room && room.players.find((x) => !x.isBot && x.id === body.pid && x.secret === body.secret); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/events') {
    const room = rooms.get((url.searchParams.get('room') || '').toUpperCase());
    if (!room) return json(res, 404, { error: 'Room not found' });
    let player = null;
    if (url.searchParams.get('tv') === room.hostToken) room.tvClients.add(res);
    else if ((player = findPlayer(room, { pid: url.searchParams.get('pid'), secret: url.searchParams.get('secret') }))) player.clients.add(res);
    else return json(res, 403, { error: 'Not in this room' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': hi\n\n');
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => {
      clearInterval(ping);
      room.tvClients.delete(res);
      if (player) player.clients.delete(res);
      broadcast(room);
    });
    return broadcast(room);
  }

  if (req.method === 'GET' && p === '/api/info') {
    // The TV asks which address phones should use.
    return json(res, 200, { lan: lanUrls(), publicUrl: process.env.PUBLIC_URL || null });
  }

  if (req.method === 'GET' && p === '/api/room') {
    const room = rooms.get((url.searchParams.get('code') || '').toUpperCase());
    if (!room) return json(res, 404, { error: "That room code doesn't exist." });
    return json(res, 200, { code: room.code, phase: room.phase, taken: room.players.map((x) => x.color), colors: COLORS, full: room.players.length >= MAX_PLAYERS });
  }

  if (req.method === 'POST' && p === '/api/create') {
    const room = createRoom();
    return json(res, 200, { code: room.code, hostToken: room.hostToken });
  }

  if (req.method === 'POST' && p === '/api/join') {
    const body = await readJson(req);
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    if (!room) return json(res, 404, { error: "That room code doesn't exist." });
    const existing = findPlayer(room, body);
    if (existing) return json(res, 200, { code: room.code, pid: existing.id, secret: existing.secret });
    if (body.rejoinOnly) return json(res, 404, { error: 'Not in this room' });
    const r = room.addPlayer({ name: body.name, color: body.color });
    if (r.error) return json(res, 400, r);
    return json(res, 200, { code: room.code, pid: r.player.id, secret: r.player.secret });
  }

  if (req.method === 'POST' && p === '/api/act') {
    const body = await readJson(req);
    const room = rooms.get(String(body.code || '').toUpperCase());
    if (!room) return json(res, 404, { error: 'Room not found' });
    const player = findPlayer(room, body);
    const isTv = body.hostToken === room.hostToken;
    const isHost = isTv || (player && room.host && room.host.id === player.id);
    if (!player && !isTv) return json(res, 403, { error: 'Not in this room' });
    let r = { ok: true };
    switch (body.action) {
      case 'aboutme': r = player ? room.answerAboutMe(player, body.promptId, body.value) : { error: 'Players only' }; break;
      case 'answer': r = player ? room.answer(player, body.uid, body.input) : { error: 'Players only' }; break;
      case 'start': r = isHost ? room.start() : { error: 'Only the host can start' }; break;
      case 'skip': if (isHost) room.skip(); break;
      case 'addBot': r = isHost ? room.addBot() : { error: 'Host only' }; if (r.player) r = { ok: true }; break;
      case 'kick': if (isHost) room.removePlayer(body.target); break;
      case 'quick': if (isHost) { room.quick = !!body.on; room.changed(); } break;
      case 'newRoom': break;
      default: r = { error: 'Unknown action' };
    }
    return json(res, r.error ? 400 : 200, r);
  }

  if (req.method === 'GET' && serveStatic(p, res)) return;
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
});

// Clean up rooms nobody has touched for 3 hours.
setInterval(() => {
  for (const [code, room] of rooms) if (Date.now() - room.touched > 3 * 3600e3) { room.destroy(); rooms.delete(code); }
}, 600e3).unref();

server.listen(PORT, () => {
  const lan = lanUrls();
  console.log('\nCouch Confidential is running!\n');
  console.log(`  TV screen:          http://localhost:${PORT}/tv`);
  console.log(`  Test alone (sim):   http://localhost:${PORT}/sim`);
  if (lan.length) console.log(`  Phones on Wi-Fi:    ${lan[0]}/play`);
  console.log('\nLeave this window open while you play. Press Ctrl+C to stop.\n');
});
