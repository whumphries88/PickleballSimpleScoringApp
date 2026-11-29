// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const PAE = require('../pae.js');

const players = [
  { id: 'alice', name: 'Alice', dupr: 4.5 },
  { id: 'bob', name: 'Bob', dupr: 3.5 },
  { id: 'carol', name: 'Carol', dupr: 3.0 },
  { id: 'dan', name: 'Dan', dupr: 3.0 },
];
const r = Object.fromEntries(players.map((p) => [p.id, p.dupr]));
const game = (n, a, b, pa, pb) => ({
  id: 'g' + n,
  at: '2026-11-28T10:0' + n + ':00.000Z',
  sides: {
    A: { players: a, ratings: a.map((id) => r[id]), points: pa },
    B: { players: b, ratings: b.map((id) => r[id]), points: pb },
  },
});
// The worked example from the design notes.
const games = [
  game(1, ['alice', 'bob'], ['carol', 'dan'], 11, 7),
  game(2, ['alice', 'carol'], ['bob', 'dan'], 11, 4),
  game(3, ['alice', 'dan'], ['bob', 'carol'], 9, 11),
];
const close = (actual, expected, tol = 0.006) =>
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`);

test('expected share is calibrated so a 0.5 gap is about 11-5', () => {
  close(PAE.expectedShare(0.5, 0, 1.5), 0.683, 0.001);
  close(PAE.expectedShare(1.0, 0, 1.5), 0.823, 0.001);
  close(PAE.expectedShare(3, 3, 1.5), 0.5, 1e-12);
  const [a, b] = PAE.predictedScore(PAE.expectedShare(0.5, 0, 1.5), 11);
  assert.equal(a, 11);
  close(b, 5.1, 0.05);
});

test('per-game PAE matches the worked example', () => {
  close(PAE.analyzeGame(games[0], 1.5).A.pae, -3.81);
  close(PAE.analyzeGame(games[0], 1.5).A.expected, 14.81);
  close(PAE.analyzeGame(games[1], 1.5).A.pae, 0.75);
  close(PAE.analyzeGame(games[2], 1.5).A.pae, -4.66);
  close(PAE.analyzeGame(games[2], 1.5).B.pae, 4.66);
});

test('standings rank Carol > Bob > Dan > Alice with the expected totals', () => {
  const res = PAE.standings(players, games, { scale: 1.5 });
  assert.deepEqual(res.ranked.map((x) => x.player.name), ['Carol', 'Bob', 'Dan', 'Alice']);
  const by = Object.fromEntries(res.rows.map((x) => [x.player.id, x]));
  close(by.carol.pae, 9.22, 0.01);
  close(by.bob.pae, 0.1, 0.01);
  close(by.dan.pae, -1.6, 0.01);
  close(by.alice.pae, -7.72, 0.01);
  assert.equal(by.carol.wins, 2);
  assert.equal(by.alice.pointsFor, 31);
  assert.equal(by.carol.pointsFor, 29);
  // PAE is zero-sum across all player-games.
  close(res.rows.reduce((s, x) => s + x.pae, 0), 0, 1e-9);
});

test('explanations are generated in plain language', () => {
  const res = PAE.standings(players, games, { scale: 1.5 });
  const nameOf = (id) => players.find((p) => p.id === id).name;
  const carol = res.rows.find((x) => x.player.id === 'carol');
  const lines = PAE.explainPlayer(carol, res, nameOf);
  assert.match(lines[0], /Carol wins the rating-weighted standings/);
  assert.match(lines[1], /Carol's teams were expected to score 19\.8 points across 3 games and actually scored 29, which is 9\.2 above/);
  assert.match(lines[2], /Game 3/); // +4.66 is Carol's single best game
  const summary = PAE.summarize(res);
  assert.match(summary, /^Carol wins/);
  assert.match(summary, /Alice scored the most raw points \(31\)/);
});

test('singles round robin (the in-app example) and singles wording', () => {
  const s = (i, a, b, pa, pb) => ({
    id: 's' + i,
    at: '2026-11-28T11:0' + i + ':00.000Z',
    sides: { A: { players: [a], ratings: [r[a]], points: pa }, B: { players: [b], ratings: [r[b]], points: pb } },
  });
  const singles = [
    s(0, 'alice', 'bob', 11, 6), s(1, 'carol', 'dan', 11, 8), s(2, 'alice', 'carol', 11, 5),
    s(3, 'bob', 'dan', 11, 7), s(4, 'alice', 'dan', 11, 3), s(5, 'carol', 'bob', 11, 9),
  ];
  const res = PAE.standings(players, singles, { scale: 1.5 });
  assert.deepEqual(res.ranked.map((x) => x.player.name), ['Carol', 'Dan', 'Bob', 'Alice']);
  const by = Object.fromEntries(res.rows.map((x) => [x.player.id, x]));
  close(by.carol.pae, 9.71, 0.01);
  close(by.dan.pae, 1.52, 0.01);
  close(by.bob.pae, -2.97, 0.01);
  close(by.alice.pae, -8.26, 0.01);
  assert.equal(by.alice.wins, 3);
  const nameOf = (id) => players.find((p) => p.id === id).name;
  const carol = PAE.explainPlayer(by.carol, res, nameOf).join(' ');
  assert.match(carol, /Carol was expected to score 17\.3 points across 3 games and actually scored 27/);
  assert.match(carol, /when Carol \(3\.00\) was expected to score about 6\.3 of the 20 points against Bob \(3\.50\) and won 11–9/);
  assert.match(PAE.summarize(res), /as the higher-rated player/);
});

test('round robin ranks on wins, then head-to-head, then points', () => {
  const g = (i, a, b, pa, pb) => ({
    id: 'rr' + i,
    at: '2026-11-28T12:0' + i + ':00.000Z',
    sides: { A: { players: [a], ratings: [r[a]], points: pa }, B: { players: [b], ratings: [r[b]], points: pb } },
  });
  const order = (games) => PAE.roundRobin(PAE.standings(players, games, { scale: 1.5 }));

  const clean = order([
    g(0, 'alice', 'bob', 11, 6), g(1, 'carol', 'dan', 11, 8), g(2, 'alice', 'carol', 11, 5),
    g(3, 'bob', 'dan', 11, 7), g(4, 'alice', 'dan', 11, 3), g(5, 'carol', 'bob', 11, 9),
  ]);
  assert.deepEqual(clean.map((e) => e.row.player.id), ['alice', 'carol', 'bob', 'dan']);

  // Alice and Bob both 1-1; Bob has the better differential but Alice beat Bob.
  const h2h = order([g(0, 'alice', 'bob', 11, 9), g(1, 'carol', 'alice', 11, 0), g(2, 'bob', 'dan', 11, 0)]);
  const ids = h2h.map((e) => e.row.player.id);
  assert.ok(ids.indexOf('alice') < ids.indexOf('bob'));

  // Three-way cycle: head-to-head is level, so point differential decides.
  const cycle = order([g(0, 'alice', 'bob', 11, 2), g(1, 'bob', 'carol', 11, 9), g(2, 'carol', 'alice', 11, 9)]);
  assert.deepEqual(cycle.map((e) => e.row.player.id), ['alice', 'carol', 'bob']);
  assert.equal(cycle[0].decidedBy, 'point differential');

  const level = order([g(0, 'alice', 'bob', 11, 5), g(1, 'bob', 'alice', 11, 5)]);
  assert.deepEqual(level.map((e) => e.rank), [1, 1]);
});

test('games to 21 count the same as games to 11', () => {
  const side = (id, points) => ({ players: [id], ratings: [r[id]], points });
  const short = { target: 11, sides: { A: side('alice', 11), B: side('bob', 11) } };
  const long = { target: 21, sides: { A: side('alice', 21), B: side('bob', 21) } };
  close(PAE.analyzeGame(long, 1.5).A.pae, PAE.analyzeGame(short, 1.5).A.pae, 1e-9);
  assert.equal(PAE.analyzeGame(short, 1.5).weight, 1);
  close(PAE.analyzeGame(long, 1.5).weight, 11 / 21, 1e-9);
});

test('ties share a rank and per-game ranking works', () => {
  const two = [players[2], players[3]];
  const g = { id: 'x', at: '2026-01-01T00:00:00Z', sides: { A: { players: ['carol'], ratings: [3], points: 11 }, B: { players: ['dan'], ratings: [3], points: 11 } } };
  const res = PAE.standings(two, [g], { scale: 1.5, rankBy: 'perGame' });
  assert.equal(res.rankKey, 'paePerGame');
  assert.deepEqual(res.ranked.map((x) => x.rank), [1, 1]);
  assert.match(PAE.summarize(res), /tied for first/);
});

test('formatting helpers', () => {
  assert.equal(PAE.signed(3.456, 2), '+3.46');
  assert.equal(PAE.signed(-3.456, 1), '−3.5');
  assert.equal(PAE.signed(-0.001, 2), '0.00');
  assert.equal(PAE.ordinal(1), '1st');
  assert.equal(PAE.ordinal(12), '12th');
  assert.equal(PAE.ordinal(23), '23rd');
});
