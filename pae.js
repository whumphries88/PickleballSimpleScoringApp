/*
 * Points Above Expected (PAE): rating-weighted pickleball scoring.
 * Pure functions with no DOM access, so they run in the browser (window.PAE)
 * and in Node for tests (require('./pae.js')).
 *
 *   Rating          R = the player's DUPR in singles; average of both players' DUPR in doubles
 *   Expected share  E_A = 1 / (1 + 10^(-(R_A - R_B) / scale))
 *   Expected points Exp_A = E_A * (points_A + points_B)
 *   PAE             PAE_A = points_A - Exp_A,  PAE_B = -PAE_A
 *
 * scale = 1.5 makes a 0.5 rating gap predict roughly 11-5, matching the
 * rule of thumb in DUPR's FAQ. It is NOT DUPR's own (unpublished) formula.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PAE = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_SCALE = 1.5;
  const BASE_TARGET = 11; // PAE from games to 15 or 21 is scaled to this length
  const MIN_DUPR = 2;
  const MAX_DUPR = 8;
  const EPS = 1e-9;

  function expectedShare(ratingA, ratingB, scale) {
    const s = scale > 0 ? scale : DEFAULT_SCALE;
    return 1 / (1 + Math.pow(10, -(ratingA - ratingB) / s));
  }

  function average(nums) {
    return nums.reduce((sum, n) => sum + n, 0) / nums.length;
  }

  /** Predicted final score [A, B] for a game to `target`, given side A's expected share. */
  function predictedScore(shareA, target) {
    if (shareA >= 0.5) return [target, (target * (1 - shareA)) / shareA];
    return [(target * shareA) / (1 - shareA), target];
  }

  function analyzeGame(game, scale) {
    const A = game.sides.A;
    const B = game.sides.B;
    const ratingA = average(A.ratings);
    const ratingB = average(B.ratings);
    const shareA = expectedShare(ratingA, ratingB, scale);
    const total = A.points + B.points;
    const expectedA = shareA * total;
    const weight = BASE_TARGET / (game.target || BASE_TARGET);
    const paeA = (A.points - expectedA) * weight;
    return {
      total,
      weight,
      winner: A.points > B.points ? 'A' : B.points > A.points ? 'B' : null,
      A: { players: A.players, rating: ratingA, share: shareA, points: A.points, expected: expectedA, pae: paeA },
      B: { players: B.players, rating: ratingB, share: 1 - shareA, points: B.points, expected: total - expectedA, pae: -paeA },
    };
  }

  function compareRows(key) {
    return (x, y) => {
      const d = y[key] - x[key];
      if (Math.abs(d) > EPS) return d;
      if (y.wins !== x.wins) return y.wins - x.wins;
      return y.pointDiff - x.pointDiff;
    };
  }

  /**
   * Per-player totals for a list of games.
   * players: [{id, name, dupr}]; games: [{id, at, sides:{A:{players, ratings, points}, B:{...}}}]
   * options: {scale, rankBy: 'total' | 'perGame'}
   */
  function standings(players, games, options) {
    const opts = options || {};
    const rankKey = opts.rankBy === 'perGame' ? 'paePerGame' : 'pae';
    const byId = new Map();
    const rowFor = (id) => {
      if (!byId.has(id)) {
        const player = players.find((p) => p.id === id) || { id, name: 'Unknown player', dupr: null };
        byId.set(id, {
          player, games: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0,
          expectedFor: 0, pae: 0, ratingSum: 0, oppRatingSum: 0, details: [],
        });
      }
      return byId.get(id);
    };
    players.forEach((p) => rowFor(p.id));

    const ordered = [...games].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    ordered.forEach((game, i) => {
      const g = analyzeGame(game, opts.scale);
      ['A', 'B'].forEach((side) => {
        const other = side === 'A' ? 'B' : 'A';
        const mine = g[side];
        const opp = g[other];
        mine.players.forEach((pid) => {
          const r = rowFor(pid);
          r.games += 1;
          if (g.winner === side) r.wins += 1;
          else if (g.winner === other) r.losses += 1;
          r.pointsFor += mine.points;
          r.pointsAgainst += opp.points;
          r.expectedFor += mine.expected;
          r.pae += mine.pae;
          r.ratingSum += mine.rating;
          r.oppRatingSum += opp.rating;
          r.details.push({
            number: i + 1,
            gameId: game.id,
            at: game.at,
            side,
            partners: mine.players.filter((x) => x !== pid),
            opponents: opp.players,
            teamRating: mine.rating,
            oppRating: opp.rating,
            share: mine.share,
            points: mine.points,
            oppPoints: opp.points,
            expected: mine.expected,
            oppExpected: opp.expected,
            pae: mine.pae,
            weight: g.weight,
            result: g.winner === side ? 'W' : g.winner ? 'L' : 'T',
          });
        });
      });
    });

    const rows = [...byId.values()];
    rows.forEach((r) => {
      r.pointDiff = r.pointsFor - r.pointsAgainst;
      r.paePerGame = r.games ? r.pae / r.games : 0;
      r.rank = null;
    });
    const cmp = compareRows(rankKey);
    const ranked = rows.filter((r) => r.games > 0).sort(cmp);
    ranked.forEach((r, i) => {
      r.rank = i > 0 && cmp(ranked[i - 1], r) === 0 ? ranked[i - 1].rank : i + 1;
    });
    return { rows, ranked, gameCount: ordered.length, rankKey };
  }

  /**
   * Standard round robin order, ignoring ratings. Takes a standings() result.
   * Most wins (then fewest losses), then head-to-head among the tied players,
   * then point differential, then points scored. Still level = shared rank.
   * Returns [{row, rank, headToHead, decidedBy}].
   */
  function roundRobin(result) {
    const groups = new Map();
    result.ranked.forEach((row) => {
      const key = row.wins + '-' + row.losses;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const entries = [];
    [...groups.values()]
      .sort((a, b) => b[0].wins - a[0].wins || a[0].losses - b[0].losses)
      .forEach((rows) => {
        const tied = new Set(rows.map((r) => r.player.id));
        const group = rows.map((row) => ({
          row,
          headToHead: row.details
            .filter((d) => d.opponents.some((id) => tied.has(id)))
            .reduce((sum, d) => sum + (d.result === 'W' ? 1 : d.result === 'L' ? -1 : 0), 0),
        }));
        const cmp = (x, y) =>
          y.headToHead - x.headToHead || y.row.pointDiff - x.row.pointDiff || y.row.pointsFor - x.row.pointsFor;
        group.sort(cmp);
        const start = entries.length;
        group.forEach((e, i) => {
          e.rank = i > 0 && cmp(group[i - 1], e) === 0 ? group[i - 1].rank : start + i + 1;
          const next = group[i + 1];
          e.decidedBy = !next ? null
            : e.headToHead !== next.headToHead ? 'head-to-head'
            : e.row.pointDiff !== next.row.pointDiff ? 'point differential'
            : e.row.pointsFor !== next.row.pointsFor ? 'points scored'
            : null;
          entries.push(e);
        });
      });
    return entries;
  }

  // ---------- formatting & plain-language explanations ----------

  function fmt(n, digits) {
    const d = digits === undefined ? 1 : digits;
    const v = Math.abs(n) < 0.5 * Math.pow(10, -d) ? 0 : n; // avoid "-0.0"
    return v.toFixed(d);
  }

  function signed(n, digits) {
    const s = fmt(n, digits);
    return Number(s) > 0 ? '+' + s : Number(s) < 0 ? '−' + s.slice(1) : s;
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function joinNames(names) {
    if (names.length <= 1) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function isSoleLeader(result) {
    const r = result.ranked;
    return r.length > 0 && (r.length === 1 || r[1].rank !== 1);
  }

  function rawPointsLeader(result) {
    return result.ranked.reduce((best, r) => (!best || r.pointsFor > best.pointsFor ? r : best), null);
  }

  function rawContrast(raw, top) {
    if (!raw || !top || raw === top || raw.pointsFor <= top.pointsFor) return '';
    const favored = raw.ratingSum > raw.oppRatingSum;
    const unit = raw.details.every((d) => d.partners.length === 0) ? 'player' : 'side';
    return (
      raw.player.name + ' scored the most raw points (' + raw.pointsFor + ') but ' +
      (favored
        ? 'was expected to win by much larger margins as the higher-rated ' + unit + ', so finished ' + ordinal(raw.rank) + '.'
        : 'finished ' + ordinal(raw.rank) + ' once ratings are factored in.')
    );
  }

  /** One-paragraph summary of who won the rating-weighted standings and why. */
  function summarize(result) {
    if (!result.ranked.length) return 'No games yet. Save a game to see the standings.';
    const top = result.ranked[0];
    const leaders = result.ranked.filter((r) => r.rank === 1);
    const v = result.rankKey === 'paePerGame' ? top.paePerGame : top.pae;
    const value =
      fmt(Math.abs(v)) + (result.rankKey === 'paePerGame' ? ' points per game ' : ' points ') +
      (v < 0 ? 'below' : 'above') + ' expectation';
    let s = isSoleLeader(result)
      ? top.player.name + ' wins the rating-weighted standings at ' + value + '.'
      : joinNames(leaders.map((r) => r.player.name)) + ' are tied for first at ' + value + '.';
    const contrast = rawContrast(rawPointsLeader(result), top);
    if (contrast) s += ' ' + contrast;
    return s;
  }

  /** Plain-language explanation for one player. nameOf(id) -> display name. */
  function explainPlayer(row, result, nameOf) {
    const name = row.player.name;
    if (!row.games) return [name + " hasn't played any games in this view yet."];
    const out = [];

    if (row.rank === 1) {
      out.push(isSoleLeader(result) ? name + ' wins the rating-weighted standings.' : name + ' is tied for first in the rating-weighted standings.');
    } else {
      out.push(name + ' is ' + ordinal(row.rank) + ' of ' + result.ranked.length + ' in the rating-weighted standings.');
    }

    const hadPartners = row.details.some((d) => d.partners.length > 0);
    const diff = row.pointsFor - row.expectedFor;
    const verdict =
      Math.abs(diff) < 0.05 ? 'right on expectation' : fmt(Math.abs(diff)) + (diff > 0 ? ' above' : ' below') + ' expectation';
    out.push(
      "Based on everyone's DUPR, " + (hadPartners ? name + "'s teams were" : name + ' was') +
      ' expected to score ' + fmt(row.expectedFor) + ' points across ' + plural(row.games, 'game') +
      ' and actually scored ' + row.pointsFor + ', which is ' + verdict + '.'
    );
    if (row.details.some((d) => d.weight !== 1)) {
      out.push('Games to 15 or 21 are scaled down to count like games to 11, so the PAE total is ' + signed(row.pae) + '.');
    }

    const pick = row.pae >= 0 ? (d, b) => d.pae > b.pae : (d, b) => d.pae < b.pae;
    const key = row.details.reduce((b, d) => (pick(d, b) ? d : b));
    if (Math.abs(key.pae) >= 0.05) {
      const who = key.partners.length ? name + ' and ' + joinNames(key.partners.map(nameOf)) : name;
      const verb = key.partners.length ? 'were' : 'was';
      const rating = key.partners.length ? 'avg ' + fmt(key.teamRating, 2) : fmt(key.teamRating, 2);
      const expectation =
        'expected to score about ' + fmt(key.expected) + ' of the ' + (key.points + key.oppPoints) + ' points';
      const scoreHi = Math.max(key.points, key.oppPoints);
      const scoreLo = Math.min(key.points, key.oppPoints);
      let result;
      if (key.result === 'W') result = (key.pae < 0 ? 'won only ' : 'won ') + scoreHi + '–' + scoreLo;
      else if (key.result === 'L') result = (key.pae > 0 ? 'held it to ' : 'lost ') + scoreHi + '–' + scoreLo;
      else result = 'tied ' + key.points + '–' + key.oppPoints;
      const against =
        key.opponents.length === 1
          ? nameOf(key.opponents[0]) + ' (' + fmt(key.oppRating, 2) + ')'
          : 'a ' + fmt(key.oppRating, 2) + ' side';
      out.push(
        (row.pae >= 0 ? 'Biggest swing' : 'Toughest game') + ': Game ' + key.number + ', when ' + who +
        ' (' + rating + ') ' + verb + ' ' + expectation + ' against ' + against +
        ' and ' + result + ' (' + signed(key.pae) + ').'
      );
    }

    const contrast = rawContrast(rawPointsLeader(result), result.ranked[0]);
    if (contrast && rawPointsLeader(result) === row) out.push(contrast);
    return out;
  }

  /** What a few rating gaps predict at the given scale (for the settings screen). */
  function calibration(scale, target) {
    const t = target || 11;
    return [0.25, 0.5, 1.0].map((gap) => {
      const share = expectedShare(gap, 0, scale);
      return { gap, share, score: predictedScore(share, t) };
    });
  }

  return {
    DEFAULT_SCALE, MIN_DUPR, MAX_DUPR,
    expectedShare, average, predictedScore, analyzeGame, standings, roundRobin,
    summarize, explainPlayer, calibration,
    fmt, signed, ordinal, joinNames, plural,
  };
});
