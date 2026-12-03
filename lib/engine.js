/* Kammul Paara — shared match engine.
   Runs in the browser (bot, one-phone, career) and on the server (/api/game.js),
   so online grades and damage are always worked out by the server. */
(function (root) {
  'use strict';
  const R0 = 200;            // ring start radius (px)
  const TARGET = 0.68;       // ring progress where it meets the gold circle
  const FAKE_END = 0.45;     // a fake swing vanishes here
  const LATE = 0.12;         // after TARGET+LATE an untouched real swing lands at full force
  const AIM_TIMEOUT = 5000;  // turn timer
  const NEXT_TURN = 1300;    // pause after a slap before the next aim
  const WIND = 550;          // wind-up before the ring appears
  const ROUND_GAP = 3400;    // pause between rounds
  const COMBO_AT = 3;        // PERFECTs in a row for a Pattaa Slap
  const COMBO_X = 1.5;       // Pattaa Slap damage multiplier
  const GRADES = [[0.035, 'PERFECT', 2.2], [0.12, 'GREAT', 1.4], [0.28, 'OK', 0.9], [2, 'WEAK', 0.45]];
  const TAUNTS = ['එන්නකෝ!', 'බයද?', 'කම්මුල ලෑස්තිද?', 'හරි හරි…', 'ආයුබෝවන්!', 'අම්මෝ!'];

  const rid = () => Math.random().toString(36).slice(2, 10);

  function needle(st, t) {
    if (t < st.turnStart) return st.phase0;
    const e = (t - st.turnStart) / 1000 * st.cfg.spd + st.phase0;
    const f = e % 2;
    return f < 1 ? f : 2 - f;
  }
  function grade(v) {
    const d = Math.abs(v - 0.5);
    for (const g of GRADES) if (d < g[0]) return { g: g[1], m: g[2] };
  }
  function push(st, now, e) {
    e.n = ++st.seq; e.t = now;
    st.ev.push(e);
    if (st.ev.length > 24) st.ev.shift();
  }
  /* signature moves (Career / vs Bot only — online matches never set cfg.sig):
     kottu: 3 fakes a round · thambili: +12 HP every 4th turn · fan: one free IRON brace a round
     raja: long wind-up (cfg.wind) and heavy trunk (cfg.dmg) */
  const sig = (st, p) => (st.cfg.sig && st.cfg.sig[p]) || null;
  const fakesFor = (st, p) => (sig(st, p) === 'kottu' ? 3 : st.cfg.fakes);
  function startAim(st, now, delay, fresh) {
    st.phase = 'aim'; st.swing = null;
    st.turnStart = now + delay; st.phase0 = Math.random();
    if (fresh) {
      const p = st.turn; st.turns[p]++;
      if (sig(st, p) === 'thambili' && st.turns[p] % 4 === 0 && st.hp[p] < st.cfg.maxHp[p]) {
        const amt = Math.min(12, st.cfg.maxHp[p] - st.hp[p]); st.hp[p] += amt;
        push(st, now, { type: 'heal', by: p, amt, hp: st.hp.slice() });
      }
    }
  }
  function create(cfg, now) {
    const c = Object.assign({ bestOf: 3, spd: 1.25, maxHp: [100, 100], dmg: [26, 26], ringD: [1150, 1150], fakes: 2, first: 0 }, cfg || {});
    const st = {
      id: rid(), cfg: c, hp: c.maxHp.slice(), wins: [0, 0], round: 1, turn: c.first,
      status: 'play', phase: 'aim', turnStart: 0, phase0: 0, swing: null,
      fakes: [c.fakes, c.fakes], streak: [0, 0], turns: [0, 0], fanUsed: [false, false], ev: [], seq: 0, winner: -1, nextAt: 0, lastTaunt: [0, 0]
    };
    st.fakes = [fakesFor(st, 0), fakesFor(st, 1)];
    push(st, now, { type: 'round', round: 1, turn: st.turn });
    startAim(st, now, 1900, true);
    return st;
  }
  function startSwing(st, now, fake, g) {
    const a = st.turn;
    st.phase = 'swing';
    if (!fake) st.streak[a] = g && g.g === 'PERFECT' ? st.streak[a] + 1 : 0;
    const combo = !fake && st.streak[a] >= COMBO_AT;
    st.swing = { start: now + (st.cfg.wind ? st.cfg.wind[a] : WIND), D: st.cfg.ringD[a], fake: !!fake, g: g ? g.g : null, m: g ? g.m : 0, by: a, combo };
    push(st, now, { type: 'swing', by: a, start: st.swing.start, D: st.swing.D, combo });
  }
  function resolve(st, now, brace, bl) {
    const a = st.turn, d = 1 - a, s = st.swing;
    if (sig(st, d) === 'fan' && !st.fanUsed[d] && brace > 0.22) { st.fanUsed[d] = true; brace = 0.22; bl = 'FAN'; }
    const dmg = Math.max(1, Math.round(st.cfg.dmg[a] * s.m * (s.combo ? COMBO_X : 1) * brace * (0.92 + Math.random() * 0.16)));
    st.hp[d] = Math.max(0, st.hp[d] - dmg);
    if (s.combo) st.streak[a] = 0;
    push(st, now, { type: 'slap', by: a, g: s.g, m: s.m, brace, bl, dmg, hp: st.hp.slice(), combo: !!s.combo, streak: st.streak.slice() });
    st.swing = null;
    if (st.hp[d] <= 0) {
      st.wins[a]++;
      st.phase = 'done';
      if (st.wins[a] >= Math.ceil(st.cfg.bestOf / 2)) {
        st.status = 'over'; st.winner = a;
        push(st, now, { type: 'over', winner: a, wins: st.wins.slice() });
      } else {
        st.status = 'gap'; st.nextAt = now + ROUND_GAP;
        push(st, now, { type: 'ko', by: a, wins: st.wins.slice() });
      }
    } else {
      st.turn = d;
      startAim(st, now, NEXT_TURN, true);
    }
  }
  function newRound(st, now) {
    const loser = st.hp[0] <= 0 ? 0 : 1;
    st.hp = st.cfg.maxHp.slice(); st.round++; st.turn = loser;
    st.fakes = [fakesFor(st, 0), fakesFor(st, 1)]; st.streak = [0, 0]; st.fanUsed = [false, false]; st.status = 'play';
    push(st, now, { type: 'round', round: st.round, turn: st.turn });
    startAim(st, now, 1900, true);
  }
  function tick(st, now) {
    if (st.status === 'gap' && now >= st.nextAt) newRound(st, now);
    if (st.status !== 'play') return st;
    if (st.phase === 'aim' && now > st.turnStart + AIM_TIMEOUT) {
      startSwing(st, now, false, { g: 'TOO SLOW', m: 0.3 });
    } else if (st.phase === 'swing') {
      const s = st.swing, k = (now - s.start) / s.D;
      if (s.fake && k >= FAKE_END) { push(st, now, { type: 'fakeEnd', by: s.by }); startAim(st, now, 700); }
      else if (!s.fake && k > TARGET + LATE) resolve(st, now, 1, 'LATE');
    }
    return st;
  }
  /* a = {p, type:'tap'|'fake'|'taunt', at, i}. `at` is the tap time on the server clock. */
  function act(st, a, now) {
    if (st.status === 'gap') tick(st, now);
    if (st.status !== 'play') return { ok: false };
    const p = a.p === 1 ? 1 : 0;
    const at = Math.min(now, Math.max(+a.at || now, now - 1500));
    let ok = false;
    if (a.type === 'taunt') {
      if (now - st.lastTaunt[p] >= 2000) {
        st.lastTaunt[p] = now;
        push(st, now, { type: 'taunt', by: p, i: Math.abs(a.i | 0) % TAUNTS.length });
        ok = true;
      }
    } else if (st.phase === 'aim' && p === st.turn && at >= st.turnStart && at <= st.turnStart + AIM_TIMEOUT) {
      if (a.type === 'fake' && st.fakes[p] > 0) { st.fakes[p]--; startSwing(st, now, true); ok = true; }
      else if (a.type === 'tap') { startSwing(st, now, false, grade(needle(st, at))); ok = true; }
    } else if (st.phase === 'swing' && p !== st.turn && a.type === 'tap') {
      const s = st.swing, k = (at - s.start) / s.D;
      if (s.fake) {
        if (k < FAKE_END) {
          st.hp[p] = Math.max(1, st.hp[p] - 6);
          push(st, now, { type: 'flinch', by: p, hp: st.hp.slice() });
          startAim(st, now, 900); ok = true;
        }
      } else if (k <= TARGET + LATE) {
        const px = Math.abs(k - TARGET) * R0;
        const b = px < 10 ? [0.22, 'IRON'] : px < 24 ? [0.5, 'BRACED'] : [1, k < TARGET ? 'EARLY' : 'LATE'];
        resolve(st, now, b[0], b[1]); ok = true;
      }
    }
    tick(st, now);
    return { ok };
  }
  function forfeit(st, loser, now) {
    if (st.status === 'over') return;
    st.status = 'over'; st.phase = 'done'; st.swing = null; st.winner = 1 - loser;
    push(st, now, { type: 'over', winner: 1 - loser, wins: st.wins.slice(), forfeit: true });
  }
  /* what player p may see: the defender is never told a swing is a fake */
  function view(st, p) {
    if (!st || !st.swing || st.swing.by === p) return st;
    const c = JSON.parse(JSON.stringify(st));
    c.swing.fake = false; c.swing.g = null; c.swing.m = 0;
    return c;
  }

  const E = { create, tick, act, forfeit, view, needle, grade, TAUNTS, COMBO_AT, COMBO_X, R0, TARGET, FAKE_END, LATE, AIM_TIMEOUT, WIND, NEXT_TURN };
  if (typeof module === 'object' && module.exports) module.exports = E;
  else root.KPEngine = E;
})(typeof window !== 'undefined' ? window : globalThis);
