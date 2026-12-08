// Shared helpers for the TV and phone screens.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const LETTERS = 'ABCD';
const CHOICE_COLORS = ['#ff5d73', '#4cc9f0', '#ffb627', '#3ddc97'];

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  let data = {};
  try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, ...data };
}

// Live updates with automatic reconnect.
function listen(url, onState, onGone) {
  let es, skew = 0, dead = false;
  const open = () => {
    es = new EventSource(url);
    es.onmessage = (e) => { const s = JSON.parse(e.data); skew = s.serverNow - Date.now(); s.now = () => Date.now() + skew; onState(s); };
    es.onerror = async () => {
      es.close();
      if (dead) return;
      // Find out if the room is gone (server restarted) or it was just a hiccup.
      const code = new URL(url, location.href).searchParams.get('room');
      const r = await fetch(`/api/room?code=${code}`).catch(() => null);
      if (r && r.status === 404) { dead = true; return onGone && onGone(); }
      setTimeout(open, 1500);
    };
  };
  open();
  return { close: () => { dead = true; es && es.close(); } };
}

const playerById = (s, id) => s.players.find((p) => p.id === id) || { name: '?', color: '#888' };
const secondsLeft = (s, endsAt) => Math.max(0, (endsAt - s.now()) / 1000);
