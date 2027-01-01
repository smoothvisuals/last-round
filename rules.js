// The Last Round: rules and computer players. No drawing here, so whole games can be simulated.
(function (root) {
'use strict';
const D = {
  A: { name: 'The Gutters', color: '#8a6444', room: 50 }, B: { name: 'Rope Quay', color: '#4f86a8', room: 60 },
  C: { name: 'Tallow Hill', color: '#c9a24a', room: 100 }, D: { name: 'Brassworks', color: '#c4683a', room: 120 },
  E: { name: 'Ink Quarter', color: '#7d5aa6', room: 160 }, F: { name: 'The Point', color: '#a83246', room: 200 } };
const lot = (name, d, price) => ({ t: 'lot', name, d, price, rent: [1, 4, 10, 20, 29].map(m => Math.round(price * .085 * m / 2) * 2) });
const ferry = name => ({ t: 'ferry', name, price: 160 });
const B = [
  { t: 'door', name: 'The Front Door' }, lot('Eel Alley', 'A', 60), { t: 'rumour', name: 'Rumour' }, lot('Gutter Lane', 'A', 70), ferry('Fog Ferry'), lot('Ropewalk', 'B', 100), lot('Tarpot Yard', 'B', 110),
  { t: 'cellar', name: 'The Cellar' }, lot('Netter Row', 'B', 130), { t: 'tax', name: 'Harbour Bribe', fee: 100 }, lot('Fishbone Court', 'C', 160), lot('Wick Street', 'C', 170), { t: 'rumour', name: 'Rumour' }, lot('Chandler Steps', 'C', 190),
  { t: 'stool', name: 'The Lucky Stool' }, lot('Gearsmith Row', 'D', 210), ferry('Lantern Ferry'), lot('Brass Bridge', 'D', 220), lot('Pendulum Square', 'D', 240), lot('Ink Market', 'E', 260), lot('Quill Passage', 'E', 270),
  { t: 'watch', name: 'The Night Watch' }, lot('Paper Mill', 'E', 290), { t: 'rumour', name: 'Rumour' }, lot('Moth Theatre', 'F', 340), ferry('Last Ferry'), { t: 'tax', name: 'Quiet Money', fee: 80 }, lot('Lighthouse Point', 'F', 390) ];
B.forEach((s, i) => s.i = i);
const N = B.length, LAP = 150, FINE = 100, BAIL = 50, CASH = 1200, STRIKES = 3, MAXROOM = 4;
const setOf = {}; for (const k in D) setOf[k] = B.filter(s => s.d === k).map(s => s.i);
const ODDS = t => (6 - Math.abs(7 - t)) / 36;
const CARDS = [
  { text: 'A drowned uncle left you his coat. There is money sewn in the lining.', cash: 120 },
  { text: 'You found a wallet under the piano. Nobody asked, so nobody knows.', cash: 60 },
  { text: 'The roof is leaking on your side of town. Pay for the buckets.', cash: -70 },
  { text: 'The fiddler knows something about you. Buy their silence.', cash: -50 },
  { text: 'Slip out the back. Go to the Front Door and collect.', to: 0 },
  { text: 'Someone described you to the Night Watch. Go to the Cellar.', cellar: 1 },
  { text: 'The bartender owes you a favour. Keep this key to the Cellar.', key: 1 },
  { text: 'It is your birthday, or so you say. Everyone gives you 30.', each: 30 },
  { text: 'You lost count and bought a round for the table. Pay everyone 25.', each: -25 },
  { text: 'Inspectors are in town. Pay 25 for every room you have built.', rooms: 25 },
  { text: 'You fell asleep on the Last Ferry. Go there.', to: 25 },
  { text: 'The bartender wipes a mark off the slate for you.', wipe: 1 } ];
const RIVALS = {
  wick: { name: 'Wick', bluff: .5, call: .56, greed: 1.12 }, brine: { name: 'Brine', bluff: .22, call: .66, greed: 1 }, pendle: { name: 'Pendle', bluff: .34, call: .6, greed: .92 }, trill: { name: 'Trill', bluff: .42, call: .63, greed: 1.05 } };

class Game {
  // ask(player, kind, data) decides for the human; show(event, data) plays animations. Both may return promises.
  constructor(o) {
    this.rnd = o.rnd || Math.random; this.askHuman = o.ask; this.show = o.show || (() => {}); this.rounds = o.rounds || 0; this.round = 1; this.pot = 50; this.over = false; this.nerve = o.nerve === undefined ? .25 : o.nerve;
    this.race = o.race; // race(players, data): everyone is asked at once whether to call, the first to do so is handed back
    this.p = o.players.map(x => typeof x === 'string' ? { kind: x, human: x === 'you' } : x).map((x, n) => Object.assign({ n, name: 'You', bluff: .3, call: .6, greed: 1, why: '' }, RIVALS[x.kind] || {}, x, { cash: CASH, pos: 0, strikes: 0, cell: 0, keys: 0, out: false, seenLies: 1, seenTrue: 2, lastOffer: 0, turns: 0 }));
    this.s = B.map(() => ({ own: -1, rooms: 0, pawn: false })); this.deck = [];
  }
  ri(n) { return Math.floor(this.rnd() * n); }
  live() { return this.p.filter(p => !p.out); }
  owned(p) { return this.s.map((s, i) => s.own === p.n ? i : -1).filter(i => i >= 0); }
  hasSet(n, d) { return setOf[d].every(i => this.s[i].own === n); }
  rent(i) {
    const s = this.s[i], b = B[i]; if (s.own < 0 || s.pawn) return 0;
    if (b.t === 'ferry') return [0, 30, 70, 150][B.filter(x => x.t === 'ferry' && this.s[x.i].own === s.own).length];
    return s.rooms ? b.rent[s.rooms] : b.rent[0] * (this.hasSet(s.own, b.d) ? 2 : 1);
  }
  worth(p) { return p.cash + this.owned(p).reduce((a, i) => a + B[i].price * (this.s[i].pawn ? .5 : 1) + this.s[i].rooms * (B[i].d ? D[B[i].d].room : 0), 0); }
  raisable(p) { return p.cash + this.owned(p).reduce((a, i) => a + (this.s[i].pawn ? 0 : B[i].price / 2) + this.s[i].rooms * (B[i].d ? D[B[i].d].room / 2 : 0), 0); }

  // ---- things a player may do with their own property. Each returns '' or the reason it is not allowed.
  canBuild(p, i) {
    const b = B[i], s = this.s[i]; if (b.t !== 'lot' || s.own !== p.n) return 'Not yours'; if (!this.hasSet(p.n, b.d)) return 'You need the whole district';
    if (setOf[b.d].some(j => this.s[j].pawn)) return 'Part of the district is pawned'; if (s.rooms >= MAXROOM) return 'Fully built';
    if (setOf[b.d].some(j => this.s[j].rooms < s.rooms)) return 'Build evenly across the district'; return p.cash < D[b.d].room ? 'Not enough money' : '';
  }
  canSell(p, i) { const b = B[i], s = this.s[i]; if (s.own !== p.n || !s.rooms) return 'No rooms here'; return setOf[b.d].some(j => this.s[j].rooms > s.rooms) ? 'Sell evenly across the district' : ''; }
  canPawn(p, i) { const b = B[i], s = this.s[i]; if (s.own !== p.n || s.pawn) return 'Cannot pawn'; return b.d && setOf[b.d].some(j => this.s[j].rooms) ? 'Sell the rooms in this district first' : ''; }
  redeemCost(i) { return Math.round(B[i].price * .55); }
  canRedeem(p, i) { const s = this.s[i]; return s.own !== p.n || !s.pawn ? 'Not pawned' : p.cash < this.redeemCost(i) ? 'Not enough money' : ''; }
  async act(p, a) {
    const i = a.i, s = this.s[i];
    if (a.do === 'build' && !this.canBuild(p, i)) { p.cash -= D[B[i].d].room; s.rooms++; }
    else if (a.do === 'sell' && !this.canSell(p, i)) { p.cash += D[B[i].d].room / 2; s.rooms--; }
    else if (a.do === 'pawn' && !this.canPawn(p, i)) { p.cash += B[i].price / 2; s.pawn = true; }
    else if (a.do === 'redeem' && !this.canRedeem(p, i)) { p.cash -= this.redeemCost(i); s.pawn = false; }
    else if (a.do === 'trade') return this.trade(a.offer); else return false;
    await this.show('act', { p, i, do: a.do }); return true;
  }
  tradable(i) { const b = B[i]; return !(b.d && setOf[b.d].some(j => this.s[j].rooms)); }
  validOffer(o) {
    const a = this.p[o.from], b = this.p[o.to]; if (!a || !b || a === b || a.out || b.out) return false;
    if (!o.give.length && !o.get.length) return false; if (!Number.isFinite(o.cash)) return false;
    return o.give.every(i => this.s[i].own === a.n && this.tradable(i)) && o.get.every(i => this.s[i].own === b.n && this.tradable(i)) && a.cash >= o.cash && b.cash >= -o.cash;
  }
  async trade(o) { // cash goes from 'from' to 'to' (negative: the other way)
    o.cash = Math.round(o.cash); if (!this.validOffer(o)) return false; const a = this.p[o.from], b = this.p[o.to];
    const yes = await this.ask(b, 'offer', o); if (yes) { this.applyTrade(o); }
    await this.show('trade', { o, yes, a, b }); return !!yes;
  }
  applyTrade(o) { o.give.forEach(i => this.s[i].own = o.to); o.get.forEach(i => this.s[i].own = o.from); this.p[o.from].cash -= o.cash; this.p[o.to].cash += o.cash; }

  // ---- money
  async pay(p, amt, to, why) {
    if (p.out || amt <= 0) return true;
    if (p.cash < amt && this.raisable(p) >= amt) {
      if (p.human) { while (p.cash < amt) { const a = await this.ask(p, 'debt', { amt, to, why }); if (!p.human || a && a.do === 'auto') { await this.aiRaise(p, amt); break; } if (!a || a.do === 'fold') break; await this.act(p, a); } }
      else await this.aiRaise(p, amt);
    }
    if (p.cash < amt) { await this.out(p, 'broke', to); return false; }
    p.cash -= amt; if (to) to.cash += amt; else this.pot += amt; await this.show('pay', { p, amt, to, why }); return true;
  }
  async aiRaise(p, amt) {
    for (let guard = 0; p.cash < amt && guard < 200; guard++) {
      const mine = this.owned(p), pawn = mine.filter(i => !this.canPawn(p, i)).sort((a, b) => (B[a].d && this.hasSet(p.n, B[a].d) ? 1e4 : 0) + B[a].price - (B[b].d && this.hasSet(p.n, B[b].d) ? 1e4 : 0) - B[b].price), sell = mine.filter(i => !this.canSell(p, i));
      const loose = pawn.find(i => !(B[i].d && this.hasSet(p.n, B[i].d)));
      if (loose !== undefined) await this.act(p, { do: 'pawn', i: loose }); else if (sell.length) await this.act(p, { do: 'sell', i: sell[0] }); else if (pawn.length) await this.act(p, { do: 'pawn', i: pawn[0] }); else break;
    }
  }
  async out(p, why, to) {
    if (p.out) return; const mine = this.owned(p); let left = p.cash;
    for (const i of mine) { const s = this.s[i]; if (s.rooms) left += s.rooms * D[B[i].d].room / 2; s.rooms = 0; if (to) s.own = to.n; else { s.own = -1; s.pawn = false; } }
    if (to) to.cash += left; else this.pot += left; p.cash = 0; p.out = true; p.why = why; p.place = this.live().length + 1;
    await this.show('out', { p, why, to }); if (this.live().length < 2) this.over = true;
  }
  async strike(p, why) { p.strikes++; await this.show('strike', { p, why }); if (p.strikes >= STRIKES) await this.out(p, 'strikes', null); }

  // ---- a turn
  state() { return { p: this.p.map(p => [p.cash, p.pos, p.strikes, p.cell, p.keys, +p.out, p.place || 0, p.seenTrue, p.turns, p.why]), s: this.s.map(s => s.own + 1 + s.rooms * 8 + (s.pawn ? 64 : 0)), r: this.round, t: this.pot }; }
  load(x) { // takes on a state() from another computer
    x.p.forEach((a, n) => { const p = this.p[n], i = a.map(Number); Object.assign(p, { cash: i[0], pos: i[1], strikes: i[2], cell: i[3], keys: i[4], out: !!i[5], place: i[6], seenTrue: i[7], turns: i[8], why: ['shot', 'broke', 'strikes'].includes(a[9]) ? a[9] : '' }); });
    x.s.forEach((v, n) => Object.assign(this.s[n], { own: (v & 7) - 1, rooms: v >> 3 & 7, pawn: !!(v & 64) })); this.round = +x.r; this.pot = +x.t; return this;
  }
  async run(from) { // from: pick a game up again at this player's turn
    if (from === undefined) await this.show('start', {}); from = from || 0; if (this.live().length < 2) this.over = true;
    while (!this.over) {
      for (const p of this.p) { if (p.n < from) continue; from = 0; if (p.out || this.over) continue; await this.turn(p); }
      from = 0; if (this.over) break; if (this.rounds && this.round >= this.rounds) break; this.round++; await this.show('round', { n: this.round });
    }
    const w = this.live().sort((a, b) => this.worth(b) - this.worth(a)); this.over = true; await this.show('end', { winner: w[0], standing: w }); return w[0];
  }
  async manage(p, kind) {
    if (!p.human) return this.aiManage(p);
    for (;;) { const a = await this.ask(p, kind, {}); if (!a || a.do === 'go') return; await this.act(p, a); if (!p.human) return; }
  }
  async turn(p) {
    p.turns++; await this.show('turn', { p });
    if (p.cell > 0) {
      const c = await this.ask(p, 'cell', {});
      if (c === 'key' && p.keys) { p.keys--; p.cell = 0; await this.show('free', { p, how: 'key' }); }
      else if (c === 'pay' && p.cash >= BAIL) { await this.pay(p, BAIL, null, 'bail'); p.cell = 0; await this.show('free', { p, how: 'pay' }); }
      else { p.cell--; await this.show('wait', { p }); return this.manage(p, 'end'); }
    }
    await this.manage(p, 'main');
    const dice = [1 + this.ri(6), 1 + this.ri(6)], real = dice[0] + dice[1]; await this.show('roll', { p, dice });
    let claim = await this.ask(p, 'claim', { dice, real }); claim = Math.max(2, Math.min(12, Math.round(claim) || real)); const lie = claim !== real; let move = claim, caller = null;
    await this.show('claim', { p, claim, nervous: this.rnd() < (lie ? .7 : .22) });
    caller = await this.caller(p, claim);
    if (caller) {
      await this.show('called', { p, caller, claim, dice, lie }); if (lie) { await this.show('shot', { p, by: caller }); await this.out(p, 'shot', null); return; } // a caught liar is shot by whoever called
      p.seenTrue++; await this.pay(caller, FINE, p, 'fine'); if (!caller.out) await this.strike(caller, 'wrong'); if (this.over || p.out) return;
    }
    await this.go(p, move); if (this.over || p.out) return; await this.manage(p, 'end');
  }
  async caller(p, claim) {
    const rest = this.p.slice(p.n + 1).concat(this.p.slice(0, p.n)).filter(o => !o.out); let asked = [];
    if (this.race) { asked = rest.filter(o => o.human); const c = asked.length && await this.race(asked, { p, claim }); if (c) return c; }
    for (const o of rest) { if (asked.includes(o)) continue; if (await this.ask(o, 'call', { p, claim })) return o; await this.show('pass', { p: o }); } return null;
  }
  async go(p, steps) { const from = p.pos; p.pos = (from + steps) % N; await this.show('move', { p, from, steps }); if (from + steps >= N) { p.cash += LAP; await this.show('lap', { p }); } await this.land(p); }
  async jump(p, to) { const from = p.pos; return this.go(p, (to - from + N) % N || N); }
  async cellar(p) { p.pos = 7; p.cell = 2; await this.show('cellar', { p }); }
  async land(p) {
    const b = B[p.pos], s = this.s[p.pos]; await this.show('land', { p, b });
    if (b.price) {
      if (s.own < 0) { if (p.cash >= b.price && await this.ask(p, 'buy', { i: b.i })) { p.cash -= b.price; s.own = p.n; await this.show('buy', { p, i: b.i, price: b.price }); } else await this.auction(b.i, p); }
      else if (s.own !== p.n && !s.pawn) await this.pay(p, this.rent(b.i), this.p[s.own], 'rent');
    } else if (b.t === 'tax') await this.pay(p, b.fee, null, 'tax');
    else if (b.t === 'watch') await this.cellar(p);
    else if (b.t === 'stool') { const got = this.pot; p.cash += got; this.pot = 0; const wiped = p.strikes > 0; if (wiped) p.strikes--; await this.show('stool', { p, got, wiped }); }
    else if (b.t === 'rumour') await this.rumour(p);
  }
  async rumour(p) {
    if (!this.deck.length) { this.deck = CARDS.slice(); for (let i = this.deck.length - 1; i > 0; i--) { const j = this.ri(i + 1); [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]]; } }
    const c = this.deck.pop(); await this.show('card', { p, c });
    if (c.cash > 0) { p.cash += c.cash; await this.show('gain', { p, amt: c.cash }); } else if (c.cash) await this.pay(p, -c.cash, null, 'card');
    if (c.each > 0) { for (const o of this.live()) if (o !== p) await this.pay(o, c.each, p, 'card'); }
    if (c.each < 0) { for (const o of this.live()) if (o !== p && !p.out) await this.pay(p, -c.each, o, 'card'); }
    if (c.rooms) { const r = this.owned(p).reduce((a, i) => a + this.s[i].rooms, 0); if (r) await this.pay(p, r * c.rooms, null, 'card'); }
    if (c.key) p.keys++; if (c.wipe && p.strikes) { p.strikes--; await this.show('wipe', { p }); }
    if (c.cellar) await this.cellar(p); else if (c.to !== undefined) await this.jump(p, c.to);
  }
  async auction(i, first) {
    await this.show('auction', { i }); let high = 0, by = null; const inn = this.p.slice(first.n).concat(this.p.slice(0, first.n)).filter(p => !p.out);
    for (let k = 0; inn.length && !(inn.length === 1 && by === inn[0]);) {
      k %= inn.length; const p = inn[k]; if (p === by) { k++; continue; }
      let bid = Math.round(await this.ask(p, 'bid', { i, high, by })) || 0; if (bid > p.cash) bid = 0;
      if (bid > high) { high = bid; by = p; await this.show('bid', { p, bid, i }); k++; } else { inn.splice(k, 1); await this.show('bid', { p, bid: 0, i }); }
    }
    if (by) { by.cash -= high; this.s[i].own = by.n; } await this.show('sold', { i, p: by, price: high });
  }

  // ---- computer players
  ask(p, kind, d) { return p.human ? this.askHuman(p, kind, d) : this.ai(p, kind, d); }
  ai(p, kind, d) {
    switch (kind) {
      case 'cell': return p.keys ? 'key' : p.cash > 250 && this.danger(p) < 60 ? 'pay' : 'wait';
      case 'buy': return p.cash - B[d.i].price >= 60 || this.lotValue(p, d.i) > B[d.i].price * 1.3;
      case 'bid': { const max = Math.min(p.cash - 40, this.lotValue(p, d.i) * (.72 + this.rnd() * .2) * p.greed); const next = d.high + 10 + 10 * this.ri(3); return next <= max ? next : d.high + 10 <= max ? d.high + 10 : 0; }
      case 'claim': return this.aiClaim(p, d.real);
      case 'call': return this.aiCall(p, d.p, d.claim);
      case 'offer': return this.aiLikes(d);
    }
  }
  danger(p) { const r = B.filter(b => b.price && this.s[b.i].own >= 0 && this.s[b.i].own !== p.n).map(b => this.rent(b.i)); return r.reduce((a, b) => a + b, 0) / N; }
  lotValue(p, i) {
    const b = B[i]; if (b.t === 'ferry') return b.price * (1 + .25 * B.filter(x => x.t === 'ferry' && this.s[x.i].own === p.n).length);
    const rest = setOf[b.d].filter(j => j !== i), mine = rest.filter(j => this.s[j].own === p.n).length, foe = this.p.some(o => o !== p && !o.out && rest.every(j => this.s[j].own === o.n));
    return b.price * (1 + .18 * mine + (mine === rest.length ? .65 : 0) + (foe ? .45 : 0));
  }
  landValue(p, t) {
    const at = p.pos + t, i = at % N, b = B[i], s = this.s[i]; let v = at >= N ? LAP : 0;
    if (b.price) v += s.own < 0 ? (p.cash >= b.price ? this.lotValue(p, i) * .45 : -10) : s.own === p.n ? 15 : -this.rent(i);
    else if (b.t === 'tax') v -= b.fee; else if (b.t === 'watch') v -= 90; else if (b.t === 'stool') v += this.pot + p.strikes * 90; else v += 5;
    return v;
  }
  bestClaims(p) { const a = []; for (let t = 2; t <= 12; t++) a.push({ t, v: this.landValue(p, t) + ODDS(t) * 300 }); return a.sort((x, y) => y.v - x.v); }
  aiClaim(p, real) {
    const best = this.bestClaims(p)[0], gain = this.landValue(p, best.t) - this.landValue(p, real); if (best.t === real || gain < 60) return real;
    const nerve = p.bluff * this.nerve * Math.min(1.7, gain / 130); return this.rnd() < nerve ? best.t : real; // a lie can be the last thing they say
  }
  lieOdds(p, claim) { // how likely a liar would say this, against how likely the dice would
    const c = this.bestClaims(p), w = c.map(x => Math.exp(x.v / 55)), sum = w.reduce((a, b) => a + b, 0), q = w[c.findIndex(x => x.t === claim)] / sum;
    const l = .8 * p.seenLies / (p.seenLies + p.seenTrue) ; return l * q / (l * q + (1 - l) * ODDS(claim));
  }
  aiCall(p, who, claim) {
    if (p.cash < FINE + 20 && p.strikes) return false; const o = this.lieOdds(who, claim), need = p.call + [0, .07, .2][p.strikes];
    return o + (this.rnd() - .5) * .16 > need;
  }
  book(n, own) { // what a holding is worth to player n under an ownership function
    let v = 0; for (const b of B) if (b.price && own(b.i) === n) v += b.price * (this.s[b.i].pawn ? .5 : 1);
    for (const d in D) { const have = setOf[d].filter(i => own(i) === n).length, all = setOf[d].length, sum = setOf[d].reduce((a, i) => a + B[i].price, 0); v += have === all ? sum * .8 : have === all - 1 ? sum * .12 : 0; }
    const f = B.filter(b => b.t === 'ferry' && own(b.i) === n).length; return v + [0, 0, 40, 120][f];
  }
  tradeGain(o, n) {
    const now = i => this.s[i].own, then = i => o.give.includes(i) ? o.to : o.get.includes(i) ? o.from : this.s[i].own; return this.book(n, then) - this.book(n, now) + (n === o.from ? -o.cash : o.cash);
  }
  aiLikes(o) { const me = this.p[o.to], mine = this.tradeGain(o, o.to), his = this.tradeGain(o, o.from); return mine > 15 && mine > his * .4 * me.greed && me.cash + o.cash >= 0; }
  async aiManage(p) {
    for (const i of this.owned(p)) if (this.s[i].pawn && p.cash > this.redeemCost(i) + 300) await this.act(p, { do: 'redeem', i });
    if (p.turns - p.lastOffer >= 3) { const o = this.aiOffer(p); if (o) { p.lastOffer = p.turns; await this.show('offer', { o }); await this.trade(o); } }
    const keep = 110 + Math.min(260, this.danger(p) * 3);
    for (let g = 0; g < 30; g++) { const can = this.owned(p).filter(i => !this.canBuild(p, i) && p.cash - D[B[i].d].room >= keep).sort((a, b) => this.s[a].rooms - this.s[b].rooms || B[b].price - B[a].price); if (!can.length) break; await this.act(p, { do: 'build', i: can[0] }); }
  }
  aiOffer(p) {
    const wants = []; for (const d in D) { const miss = setOf[d].filter(i => this.s[i].own !== p.n); if (miss.length === 1 && this.s[miss[0]].own >= 0) wants.push(miss[0]); }
    for (const i of wants) {
      const to = this.s[i].own; if (!this.tradable(i) || this.p[to].out) continue; const spare = this.owned(p).filter(j => this.tradable(j) && !(B[j].d && (B[j].d === B[i].d || this.hasSet(p.n, B[j].d))));
      for (const give of [[], ...spare.map(j => [j])]) for (let c = 0; c <= p.cash - 120; c += 25) { const o = { from: p.n, to, give, get: [i], cash: c }; if (this.tradeGain(o, p.n) < 30) break; if (this.aiLikes(o)) return o; }
    }
    return null;
  }
}
root.Rules = { Game, B, D, N, LAP, FINE, BAIL, STRIKES, MAXROOM, setOf, CARDS, RIVALS, ODDS };
})(typeof window !== 'undefined' ? window : globalThis);
