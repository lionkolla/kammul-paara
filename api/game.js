/* Kammul Paara — online 1v1 API (Vercel Function, no dependencies).
   Rooms live in Upstash Redis through its REST API. Locally (node dev-server.js)
   it falls back to an in-memory store. Every grade and damage number is decided here. */
const E = require('../lib/engine.js');

const RURL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const RTOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ROOM_TTL = 1800, QUEUE_TTL = 12, DROP_MS = 20000, SEEN_EVERY = 5000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- store: Upstash REST or memory ---------- */
const mem = globalThis.__kpMem || (globalThis.__kpMem = new Map());
async function cmd(...a) {
  if (RURL) {
    const r = await fetch(RURL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RTOK, 'Content-Type': 'application/json' },
      body: JSON.stringify(a.map(String))
    });
    const j = await r.json();
    if (j.error) throw new Error('Redis: ' + j.error);
    return j.result;
  }
  return memCmd(a);
}
function memCmd([c, ...x]) {
  const now = Date.now();
  const get = k => { const v = mem.get(k); if (!v) return null; if (v.exp && v.exp < now) { mem.delete(k); return null; } return v; };
  const obj = (k, f) => { let v = get(k); if (!v) { v = f(); mem.set(k, v); } return v; };
  switch (String(c).toUpperCase()) {
    case 'GET': { const v = get(x[0]); return v ? v.v : null; }
    case 'SET': {
      const [k, val, ...o] = x; let exp = 0, nx = false;
      for (let i = 0; i < o.length; i++) {
        const f = String(o[i]).toUpperCase();
        if (f === 'EX') exp = now + o[++i] * 1000; else if (f === 'PX') exp = now + +o[++i]; else if (f === 'NX') nx = true;
      }
      if (nx && get(k)) return null;
      mem.set(k, { v: String(val), exp }); return 'OK';
    }
    case 'DEL': return mem.delete(x[0]) ? 1 : 0;
    case 'GETDEL': { const v = get(x[0]); mem.delete(x[0]); return v ? v.v : null; }
    case 'HGET': { const h = get(x[0]); return h && h.h && x[1] in h.h ? h.h[x[1]] : null; }
    case 'HMGET': { const h = get(x[0]); return x.slice(1).map(f => (h && h.h && f in h.h ? h.h[f] : null)); }
    case 'HSET': { const h = obj(x[0], () => ({ h: {} })); h.h[x[1]] = String(x[2]); return 1; }
    case 'ZADD': { const z = obj(x[0], () => ({ z: {} })); z.z[x[2]] = +x[1]; return 1; }
    case 'ZREVRANGE': {
      const z = get(x[0]); if (!z) return [];
      const arr = Object.entries(z.z).sort((a, b) => b[1] - a[1]).slice(+x[1], +x[2] + 1);
      return x[3] ? arr.flatMap(([m, s]) => [m, String(s)]) : arr.map(a => a[0]);
    }
  }
  throw new Error('mem store: unsupported ' + c);
}

/* ---------- helpers ---------- */
const roomKey = c => 'kp:room:' + c;
async function getRoom(code) { const raw = await cmd('GET', roomKey(code)); return raw ? JSON.parse(raw) : null; }
async function putRoom(room) { await cmd('SET', roomKey(room.code), JSON.stringify(room), 'EX', ROOM_TTL); }
async function withLock(code, fn) {
  const lk = 'kp:lock:' + code;
  for (let i = 0; i < 60; i++) {
    if ((await cmd('SET', lk, '1', 'NX', 'PX', 2500)) === 'OK') {
      try { return await fn(await getRoom(code)); } finally { await cmd('DEL', lk); }
    }
    await sleep(40);
  }
  throw new Error('Room busy, try again');
}
function fail(msg, status) { const e = new Error(msg); e.status = status || 400; throw e; }
const cleanName = n => String(n || '').replace(/[<>&"'`\\]/g, '').trim().slice(0, 16) || 'Player';
const cleanLook = l => Math.max(0, Math.min(10, l | 0));
const seat = (room, pid) => room.players.findIndex(p => p && p.pid === pid);
function pub(room, you) {
  return {
    code: room.code, you, waiting: !room.players[1],
    players: room.players.map(p => (p ? { name: p.name, look: p.look } : null)),
    st: room.st ? E.view(room.st, you) : null,
    rematch: room.rematch, elo: room.elo || null, left: room.left || [0, 0]
  };
}
function newMatch(room, now, first) {
  room.st = E.create({ bestOf: 3, first }, now);
  room.rematch = [0, 0]; room.rated = false; room.elo = null;
}
/* tick + disconnect forfeit + rating; returns true if the room changed */
async function advance(room, now) {
  if (!room.st) return false;
  const before = room.st.seq;
  E.tick(room.st, now);
  if (room.st.status !== 'over' && room.players[1]) {
    for (const p of [0, 1]) if (now - (room.seen[p] || now) > DROP_MS) { E.forfeit(room.st, p, now); break; }
  }
  let changed = room.st.seq !== before;
  if (room.st.status === 'over' && !room.rated) { await rate(room); changed = true; }
  return changed;
}
async function rate(room) {
  room.rated = true;
  const [a, b] = room.players, w = room.st.winner;
  const [ra, rb] = (await cmd('HMGET', 'kp:elo', a.pid, b.pid)).map(v => +v || 1000);
  const ea = 1 / (1 + Math.pow(10, (rb - ra) / 400)), sa = w === 0 ? 1 : 0, K = 32;
  const na = Math.round(ra + K * (sa - ea)), nb = Math.round(rb + K * ((1 - sa) - (1 - ea)));
  room.elo = [[ra, na], [rb, nb]];
  for (const [p, r] of [[a, na], [b, nb]]) {
    await cmd('HSET', 'kp:elo', p.pid, r);
    await cmd('HSET', 'kp:names', p.pid, p.name);
    await cmd('ZADD', 'kp:top', r, p.pid);
  }
}
async function createRoom(me, now, quick) {
  for (let i = 0; i < 25; i++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    const room = { code, quick: !!quick, created: now, players: [me, null], seen: [now, 0], st: null, rematch: [0, 0], rated: false, elo: null };
    if ((await cmd('SET', roomKey(code), JSON.stringify(room), 'NX', 'EX', ROOM_TTL)) === 'OK') return room;
  }
  fail('Could not make a room, try again', 503);
}
async function joinRoom(code, me, now) {
  return withLock(code, async room => {
    if (!room) fail('Room ' + code + ' not found', 404);
    let you = seat(room, me.pid);
    if (you < 0) {
      if (room.players[1]) fail('Room ' + code + ' is full', 409);
      room.players[1] = me; you = 1;
      newMatch(room, now, Math.random() < 0.5 ? 0 : 1);
    }
    room.seen[you] = now;
    await putRoom(room);
    return { ...pub(room, you) };
  });
}

/* ---------- actions ---------- */
const A = {
  async create(b, me, now) { const room = await createRoom(me, now, false); return pub(room, 0); },

  async join(b, me, now) {
    const code = String(b.code || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) fail('Enter the 4-digit room code');
    return joinRoom(code, me, now);
  },

  async quick(b, me, now) {
    for (let i = 0; i < 3; i++) {
      const code = await cmd('GETDEL', 'kp:queue');
      if (!code) break;
      const room = await getRoom(code);
      if (!room || room.players[1] || room.players[0].pid === me.pid || now - room.seen[0] > 6000) continue;
      try { return await joinRoom(code, me, now); } catch (e) { /* taken: keep looking */ }
    }
    const room = await createRoom(me, now, true);
    await cmd('SET', 'kp:queue', room.code, 'EX', QUEUE_TTL);
    return pub(room, 0);
  },

  async state(b, me, now) {
    const code = String(b.code || '');
    let room = await getRoom(code);
    if (!room) fail('Room closed', 404);
    const you = seat(room, me.pid);
    if (you < 0) fail('You are not in this room', 403);
    const probe = JSON.parse(JSON.stringify(room));
    const changed = await advanceDry(probe, now);
    if (changed || now - (room.seen[you] || 0) > SEEN_EVERY) {
      return withLock(code, async r => {
        if (!r) fail('Room closed', 404);
        r.seen[you] = now;
        if (room.quick && !r.players[1]) await cmd('SET', 'kp:queue', r.code, 'EX', QUEUE_TTL);
        await advance(r, now);
        await putRoom(r);
        return pub(r, you);
      });
    }
    return pub(room, you);
  },

  async act(b, me, now) {
    const type = ['tap', 'fake', 'taunt'].includes(b.type) ? b.type : null;
    if (!type) fail('Unknown move');
    return withLock(String(b.code || ''), async room => {
      if (!room || !room.st) fail('Match not running', 404);
      const you = seat(room, me.pid);
      if (you < 0) fail('You are not in this room', 403);
      room.seen[you] = now;
      const r = E.act(room.st, { p: you, type, at: +b.at, i: b.i }, now);
      await advance(room, now);
      await putRoom(room);
      return { ok: r.ok, ...pub(room, you) };
    });
  },

  async rematch(b, me, now) {
    return withLock(String(b.code || ''), async room => {
      if (!room || !room.st) fail('Room closed', 404);
      const you = seat(room, me.pid);
      if (you < 0) fail('You are not in this room', 403);
      room.seen[you] = now;
      if (room.st.status === 'over') {
        room.rematch[you] = 1;
        if (room.rematch[0] && room.rematch[1]) newMatch(room, now, 1 - room.st.winner);
      }
      await putRoom(room);
      return pub(room, you);
    });
  },

  async leave(b, me, now) {
    const code = String(b.code || '');
    return withLock(code, async room => {
      if (!room) return { ok: true };
      const you = seat(room, me.pid);
      if (you < 0) return { ok: true };
      if (!room.players[1]) {
        await cmd('DEL', roomKey(code));
        if ((await cmd('GET', 'kp:queue')) === code) await cmd('DEL', 'kp:queue');
        return { ok: true };
      }
      if (room.st && room.st.status !== 'over') { E.forfeit(room.st, you, now); await advance(room, now); }
      room.left = room.left || [0, 0]; room.left[you] = 1;
      await putRoom(room);
      return { ok: true };
    });
  },

  async top(b, me) {
    const flat = await cmd('ZREVRANGE', 'kp:top', 0, 9, 'WITHSCORES');
    const ids = [], scores = [];
    for (let i = 0; i < flat.length; i += 2) { ids.push(flat[i]); scores.push(+flat[i + 1]); }
    const names = ids.length ? await cmd('HMGET', 'kp:names', ...ids) : [];
    const mine = +(await cmd('HGET', 'kp:elo', me.pid)) || 1000;
    return { top: ids.map((id, i) => ({ name: names[i] || 'Player', rating: scores[i], me: id === me.pid })), rating: mine };
  }
};
async function advanceDry(room, now) {
  if (!room.st) return false;
  const before = room.st.seq;
  E.tick(room.st, now);
  if (room.st.status !== 'over' && room.players[1])
    for (const p of [0, 1]) if (now - (room.seen[p] || now) > DROP_MS) return true;
  if (room.st.status === 'over' && !room.rated) return true;
  return room.st.seq !== before;
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    if (!RURL && process.env.VERCEL) return send(res, 503, { error: 'Online needs a database: add Upstash for Redis to this Vercel project (Storage tab) and redeploy.' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const pid = String(b.pid || '');
    if (!/^[a-z0-9-]{8,40}$/i.test(pid)) return send(res, 400, { error: 'Bad player id' });
    const fn = A[b.action];
    if (!fn) return send(res, 400, { error: 'Unknown action' });
    const me = { pid, name: cleanName(b.name), look: cleanLook(b.look) };
    const out = await fn(b, me, Date.now());
    out.now = Date.now();
    send(res, 200, out);
  } catch (e) {
    send(res, e.status || 500, { error: String(e.message || e), now: Date.now() });
  }
};
