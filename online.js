// The Last Round: tables with room codes. One person's page runs the rules (the host); the others are sent what happens.
// Everything passes through a small Firebase database. Dice and answers are encrypted between the host and the one player they belong to.
(function () {
'use strict';
const DB = 'https://the-last-round-f7283-default-rtdb.firebaseio.com', SITE = 'https://smoothvisuals.github.io/last-round/'; // the database and the public page
const { Game, B, N } = Rules, $ = id => document.getElementById(id), here = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), db = (here && new URLSearchParams(location.search).get('db')) || DB;
const now = () => performance.now(), sleep = t => new Promise(r => setTimeout(r, t)), pad = (n, k) => String(n).padStart(k, '0'), hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => pad(b.toString(16), 2)).join('');
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ', CHARS = ['wick', 'brine', 'pendle', 'trill'], LOST = 20000, clean = s => String(s || '').normalize().replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 14) || 'Stranger';
const idOf = async raw => [...new Uint8Array(await crypto.subtle.digest('SHA-256', raw))].slice(0, 8).map(b => pad(b.toString(16), 2)).join('');
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))), un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const saved = { get() { try { return JSON.parse(sessionStorage.getItem('lastround.table')); } catch { return null; } }, set(v) { try { v ? sessionStorage.setItem('lastround.table', JSON.stringify(v)) : sessionStorage.removeItem('lastround.table'); } catch { } } };

// ---- the line to the other players
class Room {
  constructor(r, me, on) { Object.assign(this, { base: `${db}/rooms/${r}`, r, me, on, who: new Map(), age: new Map(), hb: new Map(), batch: {}, seen: new Set(), pubs: [], rx: Promise.resolve(), c: 0, shut: false }); }
  send(path, v) { if (this.shut) return; this.batch[path] = v; this.flush(); }
  async flush() {
    if (this.busy) return; this.busy = true;
    while (!this.shut && Object.keys(this.batch).length) {
      const body = JSON.stringify(this.batch); this.batch = {};
      for (let k = 0; !this.shut; k++) { try { const a = await fetch(this.base + '.json?print=silent', { method: 'PATCH', body, signal: AbortSignal.timeout(10000) }); if (a.ok) break; if (a.status < 500 && a.status !== 429) { console.error('The table refused a message', a.status); break; } } catch { } await sleep(Math.min(6000, 300 * 2 ** k)); }
    }
    this.busy = false;
  }
  open() {
    if (this.shut) return; this.openAt = now(); const es = this.es = new EventSource(this.base + '.json'), got = e => { const m = JSON.parse(e.data); if (m) this.take(m.path.split('/').filter(Boolean), m.data); };
    es.addEventListener('put', got); es.addEventListener('patch', got); es.addEventListener('cancel', () => es.close()); es.onerror = () => { if (es.readyState === 2 && !this.shut) setTimeout(() => this.es === es && this.open(), 2000); };
  }
  take(path, data) {
    const out = [], walk = (p, v) => { if (p.length >= 2) out.push([p[0], p[1], v]); else if (v && typeof v === 'object') for (const k in v) walk(p.concat(k.split('/')), v[k]); else if (!p.length && v === null) out.push(['gone', '', 0]); }; walk(path, data);
    const rank = { who: 0, hb: 1, pub: 2, up: 3, gone: 4 }; out.sort((a, b) => rank[a[0]] - rank[b[0]] || (a[1] < b[1] ? -1 : 1)); for (const x of out) this.rx = this.rx.then(() => this.shut || this.one(...x)).catch(e => console.error(e)); this.rx = this.rx.then(() => this.ready = true);
  }
  async one(dir, key, v) {
    if (dir === 'gone') { if (this.ready) this.on.gone(); return; }
    if (dir === 'hb') { if (this.hb.get(key) === v) return; this.hb.set(key, v); this.age.set(key, v ? now() : -1e9); }
    if (dir === 'who') {
      if (!v) { this.who.delete(key); return; } const w = JSON.parse(v), old = this.who.get(key); if (old && old.pub === w.k) { old.name = clean(w.n); return; } if (await idOf(un64(w.k)) !== key) return; // an id belongs to one key, so nobody can pose as someone else
      const pub = await crypto.subtle.importKey('raw', un64(w.k), { name: 'ECDH', namedCurve: 'P-256' }, false, []); this.who.set(key, { id: key, name: clean(w.n), pub: w.k, at: +w.t || 0, key: await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, this.me.key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) });
    }
    if (dir === 'pub' && v) { if (!this.pubs.includes(key)) this.pubs.push(key); const m = JSON.parse(v); if (m.from !== this.me.id) await this.on.pub(m); else this.on.mine(m); }
    if (dir === 'up' && v && !this.seen.has(key)) { const m = JSON.parse(v); if (m.to !== this.me.id) return; this.seen.add(key); this.send('up/' + key, null); const x = await this.unseal(m.from, m.x); if (x) this.on.up(m.from, x); }
  }
  fresh(id) { return now() - (this.age.get(id) ?? -1e9); }
  async seal(id, v) { const w = this.who.get(id); if (!w) return null; const iv = crypto.getRandomValues(new Uint8Array(12)); return b64(iv) + '.' + b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, w.key, new TextEncoder().encode(JSON.stringify(v)))); }
  async unseal(id, s) { const w = this.who.get(id); if (!w || !s) return null; try { const [a, b] = s.split('.'); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(a) }, w.key, un64(b)))); } catch { return null; } }
  async tell(to, v) { const x = await this.seal(to, v); if (x) this.send(`up/${Date.now()}${pad(this.c++ % 1000, 3)}_${this.me.id}`, JSON.stringify({ from: this.me.id, to, x })); }
  beat() { this.send('hb/' + this.me.id, { '.sv': 'timestamp' }); }
  bye() { try { fetch(`${this.base}/hb/${this.me.id}.json`, { method: 'PUT', body: '0', keepalive: true }).catch(() => {}); } catch { } }
  close() { this.shut = true; if (this.es) this.es.close(); }
}

// ---- what goes over the line: players and places become numbers
const encode = (v, E) => v === null || typeof v !== 'object' ? v : E.p.includes(v) ? { $p: v.n } : B.includes(v) ? { $b: v.i } : Array.isArray(v) ? v.map(x => encode(x, E)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x, E)]));
const decode = (v, G) => typeof v === 'string' ? v.replace(/[<>&]/g, '').slice(0, 300) : v === null || typeof v !== 'object' ? v : '$p' in v ? G.p[v.$p] : '$b' in v ? B[v.$b] : Array.isArray(v) ? v.map(x => decode(x, G)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x, G)]));
const place = i => Number.isInteger(i) && i >= 0 && i < N, places = a => Array.isArray(a) ? [...new Set(a.filter(place))] : [];
function check(kind, n, a) { // an answer from another computer, made safe; undefined when it makes no sense
  if (kind === 'claim') return Number.isInteger(a) && a >= 2 && a <= 12 ? a : undefined; if (kind === 'call' || kind === 'buy' || kind === 'offer') return a === true; if (kind === 'bid') return Number.isFinite(a) ? Math.max(0, Math.round(a)) : 0; if (kind === 'cell') return ['key', 'pay', 'wait'].includes(a) ? a : 'wait';
  if (!a || a.do === 'go' || a.do === 'fold') return { do: kind === 'debt' ? 'fold' : 'go' }; if (['build', 'sell', 'pawn', 'redeem'].includes(a.do) && place(a.i)) return { do: a.do, i: a.i };
  const o = a.offer; if (a.do === 'trade' && o && Number.isInteger(o.to) && Number.isFinite(o.cash)) return { do: 'trade', offer: { from: n, to: o.to, give: places(o.give), get: places(o.get), cash: Math.round(o.cash) } }; return undefined;
}

// ---- the host: runs the rules and tells everyone
const SECS = { main: 120, debt: 120, claim: 60, call: 40, offer: 60, buy: 45, bid: 30, cell: 45 };
class Host {
  constructor(t, ep) { Object.assign(this, { t, ep, n: 0, asks: new Map(), k: 0, tx: Promise.resolve(), live: true, E: null, key: '', mark: { turn: 0, moved: false, doom: -1 } }); }
  emit(m, priv) { // priv: {seat: something only that player may see}. Resolves when this page has finished showing it.
    if (!this.live) return new Promise(() => {}); const t = this.t, me = t.room.me.id; m = { ...m, ep: this.ep, n: ++this.n, from: me }; t.cur = { ep: this.ep, from: me, n: m.n };
    this.tx = this.tx.then(async () => { if (!this.live) return; const w = { ...m }; if (priv) { w.x = {}; for (const n in priv) { const id = this.seats[n].id; if (id && id !== me) w.x[id] = await t.room.seal(id, priv[n]); } } const key = `${pad(m.ep, 4)}_${pad(m.n, 6)}_${me.slice(0, 6)}`; t.room.send('pub/' + key, JSON.stringify(w)); const old = t.room.pubs; while (old.length > 90) t.room.send('pub/' + old.shift(), null); }).catch(e => console.error(e));
    return m.to && m.to !== me ? Promise.resolve() : t.deliver(m, priv && priv[this.mine()]);
  }
  mine() { return this.seats.findIndex(s => s.id === this.t.room.me.id); }
  lobby(h) { const r = this.t.room; const all = [...r.who.values()].filter(w => w.id === r.me.id || r.fresh(w.id) < LOST).sort((a, b) => (b.id === r.me.id) - (a.id === r.me.id) || a.at - b.at || (a.id < b.id ? -1 : 1)).slice(0, 4).map(w => ({ id: w.id, name: w.name })), key = JSON.stringify(all) + this.t.rounds; if (key === this.key && !h) return; this.key = key; this.emit({ t: 'lobby', all, rounds: this.t.rounds, ...(h && { h }) }); }
  make(rounds) { this.E = new Game({ rounds, players: this.seats.map(s => ({ kind: s.ch, name: s.name, human: !!(s.id && s.real) })), show: (e, d) => this.show(e, d), ask: (p, k, d) => this.ask(p, k, d), race: (ps, d) => this.race(ps, d) }); this.rounds = rounds; }
  deal(all, rounds) {
    const ch = shuffle(CHARS.slice()), used = new Set(), name = n => { let a = n; for (let k = 2; used.has(a.toLowerCase()); k++) a = `${n} ${k}`; used.add(a.toLowerCase()); return a; }; this.seats = all.map(w => ({ id: w.id, name: name(w.name), real: true })); while (this.seats.length < 4) this.seats.push({ id: '', real: false }); shuffle(this.seats).forEach((s, i) => { s.ch = ch[i]; if (!s.id) s.name = name(Rules.RIVALS[s.ch].name); });
    this.make(rounds); this.emit({ t: 'start', seats: this.seats, rounds, st: this.E.state(), k: this.mark }); this.go();
  }
  go(from) { this.E.run(from).catch(e => { console.error(e); LR.flash('Something broke', e.message, 9); }); }
  take(seats, rounds, last) { // carry a game on after the host has gone
    this.seats = seats; this.make(rounds); this.E.load(last.st); this.mark = { turn: last.turn, moved: last.moved, doom: last.doom }; this.emit({ t: 'sync', seats, rounds, st: this.E.state(), k: { ...this.mark } }); const d = last.doom >= 0 && this.E.p[last.doom], ready = d && !d.out ? this.E.out(d, 'shot', null) : Promise.resolve(); ready.then(() => this.go(last.moved ? last.turn + 1 : last.turn));
  }
  show(e, d) {
    const E = this.E, x = { ...d }; let priv; const k = this.mark = { ...this.mark }; if (e === 'round') { k.turn = 0; k.moved = false; } if (e === 'turn') { k.turn = d.p.n; k.moved = false; } if (['move', 'wait', 'cellar'].includes(e) || e === 'called' && d.lie) k.moved = true; if (e === 'called' && d.lie) k.doom = d.p.n; if (e === 'out') k.doom = -1; if (e === 'roll') { delete x.dice; priv = { [d.p.n]: { dice: d.dice } }; } if (e === 'claim' && d.p.human) x.nervous = false; if (e === 'end') this.done = true;
    return this.emit({ t: 'ev', e, d: encode(x, E), st: E.state(), k }, priv);
  }
  ask(p, kind, d) {
    if (kind === 'end') return { do: 'go' }; return new Promise(res => { const id = `${this.ep}-${++this.k}`, a = { id, n: p.n, kind, res, secs: SECS[kind], d: kind === 'claim' ? {} : encode(d, this.E), x: kind === 'claim' ? d : null, raw: d }; this.asks.set(id, a); a.timer = setTimeout(() => this.settle(id, this.auto(a)), (a.secs + 6) * 1000); this.put(a); });
  }
  put(a) { this.emit({ t: 'ask', id: a.id, seat: a.n, kind: a.kind, secs: a.secs, d: a.d }, a.x ? { [a.n]: a.x } : null); }
  auto(a) { const p = this.E.p[a.n]; return a.kind === 'main' ? { do: 'go' } : a.kind === 'debt' ? { do: 'auto' } : a.kind === 'claim' ? a.raw.real : a.kind === 'cell' ? 'wait' : a.kind === 'bid' ? 0 : a.kind === 'buy' ? this.E.ai(p, 'buy', a.raw) : false; }
  settle(id, v) { const a = this.asks.get(id); if (!a || !this.live) return; this.asks.delete(id); clearTimeout(a.timer); this.emit({ t: 'done', id }); a.res(v); }
  answer(n, id, v) { const a = this.asks.get(id); if (!a || a.n !== n) return; v = check(a.kind, n, v); this.settle(id, v === undefined ? this.auto(a) : v); }
  race(ps, d) { return new Promise(res => { let left = ps.length, won = false; const ids = []; ps.forEach(p => { const q = this.ask(p, 'call', d); ids.push(`${this.ep}-${this.k}`); q.then(yes => { left--; if (won) return; if (yes) { won = true; ids.forEach(i => this.settle(i, false)); res(p); } else if (!left) res(null); }); }); }); }
  lost(n) { const s = this.seats[n]; if (!s.real) return; s.real = false; const p = this.E.p[n]; p.human = false; this.emit({ t: 'seat', seat: n, real: false }); for (const a of [...this.asks.values()]) if (a.n === n) this.settle(a.id, a.kind === 'main' || a.kind === 'debt' ? this.auto(a) : this.E.ai(p, a.kind, a.raw)); }
  up(from, m) {
    if (m.hello) {
      if (!this.E) return this.lobby(m.hello); const n = this.seats.findIndex(s => s.id === from); if (n >= 0 && !this.seats[n].real) { this.seats[n].real = true; this.E.p[n].human = true; this.emit({ t: 'seat', seat: n, real: true }); }
      this.emit({ t: 'sync', to: from, h: m.hello, seats: this.seats, rounds: this.rounds, st: this.E.state(), k: this.mark, over: !!this.done }); for (const a of this.asks.values()) if (a.n === n) this.put(a); return;
    }
    if (m.id && this.E) { const n = this.seats.findIndex(s => s.id === from); if (n >= 0) this.answer(n, m.id, m.v); }
  }
  tick() { const r = this.t.room; if (r.fresh(r.me.id) > 12000) return; if (!this.E) return this.lobby(); if (!this.done) this.seats.forEach((s, n) => { if (s.real && s.id !== r.me.id && r.fresh(s.id) > LOST) this.lost(n); }); }
  stop() { this.live = false; for (const a of this.asks.values()) clearTimeout(a.timer); this.asks.clear(); }
}

// ---- one person's place at a table, host or not
class Table {
  constructor(me, r, code, name) { this.name = name; this.code = code; this.rounds = LR.rounds; this.cur = { ep: -1, from: '', n: 0 }; this.q = []; this.gen = 0; this.asks = new Map(); this.phase = 'join'; this.born = now(); this.room = new Room(r, me, { pub: m => this.pub(m), mine: m => this.newer(m) && !this.host && this.adopt(m), up: (f, m) => this.host && this.host.up(f, m), gone: () => this.end('The table has been cleared away.') }); }
  sit() { const r = this.room; r.send('who/' + r.me.id, JSON.stringify({ n: this.name, k: r.me.pub, t: r.me.t })); r.beat(); r.open(); this.keep(); }
  keep() { saved.set({ r: this.room.r, code: this.code, name: this.name, me: this.room.me.save, hosting: !!this.host && !this.host.E, ep: this.cur.ep, rounds: this.rounds, game: this.seats && this.last ? { seats: this.seats, rnds: this.rnds, last: this.last, over: this.over } : null }); }
  newer(m) { return m.ep > this.cur.ep || m.ep === this.cur.ep && m.from < this.cur.from; }
  adopt(m) { this.cur = { ep: m.ep, from: m.from, n: m.n }; }
  async pub(m) {
    if (this.newer(m)) { const was = this.host; if (was) { was.stop(); this.host = null; } this.cur = { ep: m.ep, from: m.from, n: m.n - 1 }; this.lostAt = 0; this.wait = null; if (was || this.phase === 'game' && !['lobby', 'start', 'sync'].includes(m.t)) this.hello(); } else if (m.ep !== this.cur.ep || m.from !== this.cur.from) return;
    if (this.host) return; if (this.phase === 'join' && !this.wait) this.hello();
    if (this.wait) { this.cur.n = Math.max(this.cur.n, m.n); if (m.h !== this.wait && !(m.t === 'sync' && !m.to && this.phase !== 'join')) return; this.wait = null; } else { if (m.n <= this.cur.n) return; if (m.n > this.cur.n + 1) { this.hello(); return; } this.cur.n = m.n; }
    if (m.to && m.to !== this.room.me.id) return; const x = m.x && m.x[this.room.me.id] ? await this.room.unseal(m.from, m.x[this.room.me.id]) : null; this.deliver(m, x);
  }
  hello() { if (!this.wait || this.askedOf !== this.cur.from) this.wait = hex(6); this.askedOf = this.cur.from; this.asked = now(); this.room.tell(this.cur.from, { hello: this.wait }); }
  deliver(m, x) {
    if (m.t === 'ev') { this.last = { st: m.st, ...m.k }; if (m.e === 'end') this.over = true; this.keep(); }
    if (['lobby', 'start', 'sync'].includes(m.t)) { this.gen++; this.q = []; this.busy = false; this.asks.clear(); this.open = null; if (m.st) { this.over = !!m.over; this.seats = m.seats; this.rnds = m.rounds; this.last = { st: m.st, ...m.k }; } }
    return new Promise(res => { this.q.push([m, x, res]); this.pump(); });
  }
  async pump() { if (this.busy) return; this.busy = true; const g = this.gen; while (g === this.gen && this.q.length) { const [m, x, res] = this.q.shift(); try { await this.handle(m, x); } catch (e) { console.error(e); } if (g !== this.gen) return; res(); } if (g === this.gen) this.busy = false; }
  get G() { return LR.net === this.hook ? LR.G : null; }
  async handle(m, x) {
    if (m.t === 'lobby') { if (LR.net) { LR.net = null; LR.leave(); } this.phase = 'lobby'; this.seats = null; this.rounds = m.rounds; this.keep(); return lobbyBox(this, m); }
    if (m.t === 'start' || m.t === 'sync') return this.begin(m); if (this.phase !== 'game') return; const G = this.G; if (!G) return;
    if (m.t === 'ev') { G.load(m.st); const d = decode(m.d, G); if (x && Array.isArray(x.dice)) d.dice = x.dice.map(v => Math.max(1, Math.min(6, v | 0 || 1))); this.fix(); return LR.show(m.e, d); }
    if (m.t === 'seat') { const p = G.p[m.seat]; if (this.host) p.real = m.real; else { this.seats[m.seat].real = m.real; p.real = m.real; } if (p.human) { if (!m.real && !this.host) this.hello(); return; } if (!p.out) LR.log(m.real ? `${p.name} is back.` : `${p.name} left. A computer rival has the seat.`); this.fix(); LR.hud(); return; }
    if (m.t === 'ask') { const p = G.p[m.seat]; if (!p) return; const had = this.asks.get(m.id); if (had && had.sent) { this.reply(m.id, had.v); return; } if (had) return; this.asks.set(m.id, { seat: m.seat, at: now(), until: now() + m.secs * 1000 }); if (!p.human) return; this.open = m.id; const d = decode({ ...m.d }, G); if (m.kind === 'claim') { const c = x && Array.isArray(x.dice) ? [0, 1].map(k => Math.max(1, Math.min(6, x.dice[k] | 0 || 1))) : [1, 1]; d.dice = c; d.real = c[0] + c[1]; } LR.ask(p, m.kind, d).then(v => { if (this.open !== m.id) return; this.open = null; const a = this.asks.get(m.id); if (a) { a.sent = true; a.v = v; } this.reply(m.id, v); }); return; }
    if (m.t === 'done') { this.asks.delete(m.id); if (this.open === m.id) { this.open = null; LR.drop(); LR.log('Time ran out, or someone else was quicker.'); } this.note(); }
  }
  fix() { const G = this.G; if (G) G.p.forEach((p, n) => { p.real = !!(this.seats[n].id && this.seats[n].real); }); }
  reply(id, v) { if (this.host) this.host.answer(this.host.mine(), id, v); else this.room.tell(this.cur.from, { id, v: v === undefined ? null : v }); }
  begin(m) {
    const mi = m.seats.findIndex(s => s.id && s.id === this.room.me.id); this.keep(); if (mi < 0 || m.over) { if (LR.net) { LR.net = null; LR.leave(); } this.phase = 'late'; return lateBox(this, m.over); }
    this.phase = 'game'; const G = new Game({ rounds: +m.rounds || 0, players: m.seats.map((s, n) => ({ kind: n === mi ? 'you' : CHARS.includes(s.ch) ? s.ch : 'wick', name: n === mi ? 'You' : clean(s.name), human: n === mi, real: !!(s.id && s.real) })) }).load(m.st);
    this.hook = { host: () => !!this.host, again: () => this.again(), leave: () => this.quit(), hurry: () => Math.min(5, 1 + Math.max(0, this.q.filter(a => a[0].t === 'ev').length - 2) * .5) }; LR.net = this.hook; LR.seatAll(G, [1, 2, 3].map(k => G.p[(mi + k) % 4].kind));
    if (m.t === 'sync') { Bar.place(G); for (const p of G.p) if (p.out) Bar.remains(p.kind, p.why); if (G.p[mi].out) Bar.spectate = true; LR.hud(); LR.slate(); LR.log('You are at the table.'); } if (!this.host && !m.seats[mi].real) this.hello();
  }
  again() { const h = this.host; if (!h) return; h.E = null; h.done = false; h.seats = null; h.key = ''; this.over = false; h.lobby(); }
  start(all) { if (this.host && !this.host.E) { this.host.deal(all, this.rounds); this.keep(); } }
  note() { // who the table is waiting for
    let t = '', mine = false; const G = this.G; if (G && this.phase === 'game') { const a = this.open && this.asks.get(this.open); if (a) { const s = Math.ceil((a.until - now()) / 1000); if (s <= 15) { t = s > 0 ? `${s} ${s === 1 ? 'second' : 'seconds'} left` : 'Time is up'; mine = true; } } else { const w = [...this.asks.values()].filter(a => !a.sent && now() - a.at > 900).map(a => G.p[a.seat]).filter(p => !p.human).map(p => p.name); if (w.length) t = 'Waiting for ' + w.join(' and '); } } $('wait').textContent = t; $('wait').className = mine ? 'mine' : '';
  }
  tick() {
    const r = this.room; if (now() - (this.beatAt || -1e9) > 5000) { this.beatAt = now(); r.beat(); } this.note(); if (!r.ready) { if (now() - this.born > 20000) this.end('Could not reach the table. Check your internet connection.'); return; }
    if (this.host) { if (r.fresh(r.me.id) > 15000 && now() - r.openAt > 15000) { r.es.close(); r.open(); } return this.host.tick(); }
    if (r.fresh(r.me.id) > 15000 && now() - r.openAt > 15000) { r.es.close(); r.open(); } const online = r.fresh(r.me.id) < 12000; if (!online) { this.lostAt = 0; return; } if (this.wait && now() - this.asked > 4000) this.hello();
    if (this.phase === 'join' && this.game && (this.cur.from === r.me.id || this.cur.from && r.fresh(this.cur.from) > LOST)) { this.alone = (this.alone || 0) + 1; if (this.alone > (this.cur.from === r.me.id ? 2 : 12)) this.resume(); return; } this.alone = 0;
    if (this.cur.from && r.fresh(this.cur.from) < LOST) { this.lostAt = 0; return; } if (!this.lostAt) { this.lostAt = now(); return; } const t = now() - this.lostAt;
    if (this.phase !== 'game' || this.over) { if (t > 15000) this.end('The person who started this table has left.'); return; }
    const old = this.seats.findIndex(s => s.id === this.cur.from), line = this.seats.filter((s, n) => s.id && s.real && n !== old && r.fresh(s.id) < LOST), rank = line.findIndex(s => s.id === r.me.id); if (rank < 0 || this.wait) { if (t > 40000) this.end('Nobody is at that table any more.'); return; }
    if (t > 1000 + rank * 7000) { const seats = this.seats.map((s, n) => ({ ...s, real: s.real && n !== old && (s.id === r.me.id || r.fresh(s.id) < LOST) })), gone = old >= 0 ? this.seats[old] : null, l = this.last; this.lostAt = 0; this.host = new Host(this, this.cur.ep + 1); this.host.take(seats, this.rnds, l); if (gone) LR.log(`${clean(gone.name)} left. A computer rival has the seat.`); }
  }
  resume() { // this page ran the game, was reloaded, and nobody else took over
    const g = this.game, r = this.room; this.game = null; this.host = new Host(this, this.cur.ep + 1); this.rounds = g.rnds; if (g.over) return this.host.lobby(); this.host.take(g.seats.map(s => ({ ...s, real: s.id === r.me.id || s.real && r.fresh(s.id) < LOST })), g.rnds, g.last);
  }
  async quit() { // leaving on purpose
    if (table === this) table = null; saved.set(null); const r = this.room, others = [...r.who.keys()].some(k => k !== r.me.id && r.fresh(k) < LOST), h = this.host; if (h) h.stop(); $('wait').textContent = '';
    if (r.ready && r.fresh(r.me.id) < 12000 && !others || h && this.phase === 'lobby') { r.close(); fetch(r.base + '.json', { method: 'DELETE' }).catch(() => {}); fetch(`${db}/codes/${this.code}.json`, { method: 'DELETE' }).catch(() => {}); } else { r.close(); r.bye(); }
  }
  end(why) { if (table !== this) return; table = null; saved.set(null); if (this.host) this.host.stop(); this.room.close(); this.gen++; $('wait').textContent = ''; if (LR.net) { LR.net = null; LR.leave(); } note('The table is closed', why); }
}

// ---- getting to a table
let table = null;
async function identity(old) { const alg = { name: 'ECDH', namedCurve: 'P-256' }; if (old) return { id: old.id, t: old.t, pub: old.pub, key: await crypto.subtle.importKey('jwk', old.jwk, alg, false, ['deriveKey']), save: old }; const k = await crypto.subtle.generateKey(alg, true, ['deriveKey']), raw = await crypto.subtle.exportKey('raw', k.publicKey), save = { id: await idOf(raw), t: Date.now(), pub: b64(raw), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) }; return { id: save.id, t: save.t, pub: save.pub, key: k.privateKey, save }; }
async function open(name) {
  const me = await identity(); for (let k = 0; k < 6; k++) { const code = [...crypto.getRandomValues(new Uint32Array(5))].map(x => LETTERS[x % LETTERS.length]).join(''), r = hex(16), a = await fetch(`${db}/codes/${code}.json`, { method: 'PUT', body: JSON.stringify({ r, t: { '.sv': 'timestamp' } }) }); if (a.status === 401 || a.status === 403) continue; if (!a.ok) throw new Error('busy'); const t = table = new Table(me, r, code, name); t.host = new Host(t, 1); t.room.who.set(me.id, { id: me.id, name, at: me.t, pub: me.pub }); t.sit(); t.host.lobby(); return; } throw new Error('busy');
}
async function join(code, name) {
  const a = await fetch(`${db}/codes/${code}.json`); if (!a.ok) throw new Error('busy'); const c = await a.json(); if (!c || !/^[0-9a-f]{32}$/.test(c.r)) return false; const t = table = new Table(await identity(), c.r, code, name); t.sit(); return true;
}
async function back() { // the page was reloaded in the middle of things
  const s = saved.get(); if (!s || !db) return false; const t = table = new Table(await identity(s.me), s.r, s.code, clean(s.name)); if (s.hosting) { t.host = new Host(t, s.ep + 1); t.room.who.set(s.me.id, { id: s.me.id, name: t.name, at: s.me.t, pub: s.me.pub }); t.rounds = s.rounds; } else note('Finding your table', 'One moment.', 'Give up', () => { const x = table; if (x) x.quit(); }); t.game = s.game; t.cur.ep = t.host ? s.ep : -1; t.sit(); addEventListener('pointerdown', () => LR.audio(), { once: true }); return true;
}

// ---- panels
const LENS = [[12, 'Quick game', '12 rounds'], [20, 'Full evening', '20 rounds'], [0, 'Till one is left', 'No round limit']], lenName = n => (LENS.find(l => l[0] === n) || LENS[1]).slice(1).join(', ').toLowerCase();
function note(a, b, l = 'All right', f) { LR.veil(`<h2>${a}</h2><p>${b}</p><button class="go" id="k">${l}</button>`, (e, close) => { e.querySelector('#k').onclick = () => { close(); if (f) f(); }; }); }
function friends(code = '') {
  if (!db) return note('Play with friends', 'Online tables are not switched on yet.');
  LR.veil(`<h2>Play with friends</h2><p>Up to four people at one table. Computer rivals take any empty seats.</p><label>Your name<br><input type="text" id="nm" maxlength="14" autocomplete="off"></label><div class="two"><div><h3>Start a table</h3><p>You get a code to send to your friends.</p><button class="go" id="mk">Start a table</button></div><div><h3>Join a table</h3><p>Type the code a friend sent you.</p><input type="text" class="big" id="cd" maxlength="5" autocomplete="off" aria-label="Table code"> <button class="go" id="jn">Join</button></div></div><p class="err" id="er" role="alert"></p><button id="no">Never mind</button>`, (e, close) => {
    const q = s => e.querySelector(s), er = t => q('#er').textContent = t; q('#nm').value = LR.store.get('name', ''); q('#cd').value = code; (q('#nm').value && code ? q('#jn') : q('#nm')).focus(); q('#no').onclick = () => close();
    const go = async f => { if (table) return; const raw = q('#nm').value.trim(); if (!raw) { er('Type your name first, so the others know who you are.'); q('#nm').focus(); return; } const name = clean(raw); LR.store.set('name', name); LR.audio(); er('One moment.'); e.querySelectorAll('button').forEach(b => b.disabled = true); try { const m = await f(name); if (table) return; if (m) er(m); } catch (x) { console.error(x); er('Could not reach the online tables. Check your internet connection and try again.'); } e.querySelectorAll('button').forEach(b => b.disabled = false); };
    q('#mk').onclick = () => go(open); q('#jn').onclick = () => go(async name => { const c = q('#cd').value.toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 5) return 'A table code has five letters.'; if (!await join(c, name)) return 'There is no table with that code. Check the letters with your friend.'; }); q('#cd').onkeydown = x => { if (x.key === 'Enter') q('#jn').click(); };
  });
}
function lobbyBox(t, m) {
  const me = t.room.me.id, host = !!t.host, all = m.all, link = (SITE || location.origin + location.pathname) + '#' + t.code; if (!all.some(w => w.id === me)) { if (all.length > 3) t.end('That table is full. Four people are already sitting there.'); else setTimeout(() => { if (table === t && !t.host) t.hello(); }, 1500); return; }
  LR.veil(`<h2>Your table</h2><p>Friends type this code, or open the link.</p><div class="code">${t.code}</div><p class="link">${link}</p>${host ? '<button id="cp">Copy the link</button>' : ''}<div class="lots" id="sl"></div><div class="pick" id="ln"></div><p id="nt"></p>${host ? '<button class="go" id="st">Deal everyone in</button> ' : ''}<button id="lv">Leave the table</button>`, (e, close) => {
    const q = s => e.querySelector(s); for (let i = 0; i < 4; i++) { const w = all[i], a = document.createElement('span'), b = document.createElement('small'); a.textContent = w ? clean(w.name) : 'Empty seat'; if (!w) a.style.color = 'var(--dim)'; b.textContent = w ? w.id === me ? 'you' : i === 0 ? 'started the table' : 'friend' : 'computer rival'; q('#sl').append(a, b); }
    if (host) { for (const [n, a, b] of LENS) { const k = document.createElement('button'); k.innerHTML = `${a}<small>${b}</small>`; k.className = n === t.rounds ? 'sel' : ''; k.onclick = () => { t.rounds = n; t.host.lobby(); }; q('#ln').append(k); } q('#nt').textContent = all.length < 2 ? 'Nobody else is here yet. Keep this page open while they join.' : 'Deal when everyone is here. Keep this page open during the game.'; q('#st').onclick = () => t.start(all); q('#cp').onclick = async () => { try { await navigator.clipboard.writeText(link); q('#cp').textContent = 'Copied'; } catch { q('#cp').textContent = 'Select the link above to copy it'; } }; }
    else q('#nt').textContent = `${clean(all[0].name)} will deal when everyone is here. This will be a ${lenName(m.rounds)}.`; q('#lv').onclick = () => { close(); t.quit(); };
  });
}
function lateBox(t, over) { note(over ? 'That game has finished' : 'They have already started', 'Keep this open and you will be seated when the next game is dealt.', 'Leave the table', () => t.quit()); }

// ---- time. A worker keeps the table moving while the page is behind another window.
let was = now(), sec = 0; function tick() { const t = now(), d = Math.min(2, (t - was) / 1000); was = t; if (!table) return; if (document.hidden && LR.net) Bar.step(d, .05); sec += d; if (sec >= 1) { sec = 0; table.tick(); } }
try { new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),250)'], { type: 'text/javascript' }))).onmessage = tick; } catch { setInterval(tick, 250); }
addEventListener('pagehide', () => { if (table) table.room.bye(); }); addEventListener('pageshow', e => { if (e.persisted && table) table.room.beat(); });
$('friends').onclick = () => friends(); const asked = location.hash.slice(1).toUpperCase(); back().then(ok => { if (!ok && /^[A-Z]{5}$/.test(asked)) friends(asked); }); addEventListener('hashchange', () => { const c = location.hash.slice(1).toUpperCase(); if (!table && !LR.G && /^[A-Z]{5}$/.test(c)) friends(c); });
window.Online = { get table() { return table; }, open, join, friends };
})();
