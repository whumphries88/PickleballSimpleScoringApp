/* Pickle PAE: UI, storage and backup. The scoring math lives in pae.js. */
(() => {
  'use strict';

  // Demo mode (opened through demo.html) offers example data and keeps it in separate storage.
  const DEMO = new URLSearchParams(location.search).has('demo');
  const STORE_KEY = DEMO ? 'pickle-pae:demo' : 'pickle-pae:v1';
  const BACKUP_NUDGE_AT = 5; // changes since last export before we nag
  const LOSER_START = 5; // loser's score filled in when a winner is tapped
  const NEW_SESSION_GAP_MS = 8 * 60 * 60 * 1000; // auto-start a session after an 8h break
  const { fmt, signed, plural } = PAE;

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = (n) => String(n).padStart(2, '0');
  const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayISO = () => localDate(new Date());
  const cls = (n) => (Number(fmt(n, 2)) > 0 ? 'pos' : Number(fmt(n, 2)) < 0 ? 'neg' : '');
  const validDupr = (v) => typeof v === 'number' && isFinite(v) && v >= PAE.MIN_DUPR && v <= PAE.MAX_DUPR;

  // ---------------------------------------------------------------- state

  function defaultDraft(format = 'singles', target = 11, winByTwo = true) {
    return { format, target, winByTwo, A: [], B: [], scoreA: 0, scoreB: 0, editingId: null };
  }

  function defaultState() {
    return {
      version: 1,
      settings: { scale: PAE.DEFAULT_SCALE, rankBy: 'total' },
      players: [],
      sessions: [],
      games: [],
      currentSessionId: null,
      backup: { lastExportAt: null, changesSinceExport: 0 },
      ui: { tab: 'play', scope: 'current', closed: {}, format: 'singles', historyPlayer: 'all', sort: { key: 'rank', dir: 1 }, whyPlayer: null, draft: defaultDraft() },
    };
  }

  /** Validate and clean data from storage or an imported backup. Throws on garbage. */
  function normalize(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.players) || !Array.isArray(d.games)) {
      throw new Error("That file isn't a Pickle PAE backup.");
    }
    const base = defaultState();
    const players = d.players
      .filter((p) => p && p.id != null && String(p.name || '').trim())
      .map((p) => ({
        id: String(p.id),
        name: String(p.name).trim().slice(0, 40),
        dupr: validDupr(p.dupr) ? p.dupr : 3, // singles DUPR (the main rating)
        duprDoubles: validDupr(p.duprDoubles) ? p.duprDoubles : null, // optional; falls back to singles
        active: p.active !== false,
      }));
    const sessions = (Array.isArray(d.sessions) ? d.sessions : [])
      .filter((s) => s && s.id != null)
      .map((s) => ({ id: String(s.id), date: /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : todayISO(), notes: String(s.notes || '') }));

    const okSide = (s) =>
      s && Array.isArray(s.players) && Array.isArray(s.ratings) &&
      s.players.length >= 1 && s.players.length <= 2 && s.ratings.length === s.players.length &&
      s.ratings.every((r) => typeof r === 'number' && isFinite(r)) &&
      Number.isInteger(s.points) && s.points >= 0;
    const copySide = (s) => ({ players: s.players.map(String), ratings: s.ratings.slice(), points: s.points });
    const games = d.games
      .filter((g) => g && g.id != null && g.sides && okSide(g.sides.A) && okSide(g.sides.B) && g.sides.A.players.length === g.sides.B.players.length)
      .map((g) => ({
        id: String(g.id),
        sessionId: g.sessionId != null ? String(g.sessionId) : null,
        format: g.sides.A.players.length === 1 ? 'singles' : 'doubles',
        target: [11, 15, 21].includes(g.target) ? g.target : 11,
        winByTwo: g.winByTwo !== false,
        at: typeof g.at === 'string' && !isNaN(Date.parse(g.at)) ? g.at : new Date().toISOString(),
        sides: { A: copySide(g.sides.A), B: copySide(g.sides.B) },
      }));

    // Every game belongs to a session that exists, and every player in a game exists.
    const knownSessions = new Set(sessions.map((s) => s.id));
    const knownPlayers = new Set(players.map((p) => p.id));
    games.forEach((g) => {
      if (!knownSessions.has(g.sessionId)) {
        const id = g.sessionId || 'imported';
        if (!knownSessions.has(id)) {
          sessions.push({ id, date: localDate(new Date(g.at)), notes: '' });
          knownSessions.add(id);
        }
        g.sessionId = id;
      }
      ['A', 'B'].forEach((side) =>
        g.sides[side].players.forEach((pid, i) => {
          if (!knownPlayers.has(pid)) {
            const r = g.sides[side].ratings[i];
            players.push({ id: pid, name: 'Player ' + (players.length + 1), dupr: validDupr(r) ? r : 3, duprDoubles: null, active: false });
            knownPlayers.add(pid);
          }
        })
      );
    });

    const s = d.settings || {};
    const settings = {
      scale: typeof s.scale === 'number' && s.scale >= 0.25 && s.scale <= 5 ? s.scale : base.settings.scale,
      rankBy: s.rankBy === 'perGame' ? 'perGame' : 'total',
    };

    const ui = { ...base.ui, ...(d.ui && typeof d.ui === 'object' ? d.ui : {}) };
    if (ui.tab === 'why') ui.tab = 'standings'; // tabs from earlier versions
    if (ui.tab === 'setup') ui.tab = 'settings';
    const dr = ui.draft && typeof ui.draft === 'object' ? ui.draft : {};
    const ids = (a) => (Array.isArray(a) ? a.map(String).filter((id) => knownPlayers.has(id)) : []);
    const closed = ui.closed || {};
    ui.closed = { weighted: closed.weighted === true, standard: closed.standard === true };
    delete ui.standingsView;
    ui.format = ['singles', 'doubles', 'all'].includes(ui.format) ? ui.format : 'singles';
    const fmtOk = dr.format === 'doubles' ? 'doubles' : 'singles';
    const size = fmtOk === 'singles' ? 1 : 2;
    ui.draft = {
      ...defaultDraft(fmtOk, [11, 15, 21].includes(dr.target) ? dr.target : 11, dr.winByTwo !== false),
      A: ids(dr.A).slice(0, size),
      B: ids(dr.B).slice(0, size),
      scoreA: Number.isInteger(dr.scoreA) ? dr.scoreA : 0,
      scoreB: Number.isInteger(dr.scoreB) ? dr.scoreB : 0,
      editingId: games.some((g) => g.id === dr.editingId) ? dr.editingId : null,
    };
    if (!ui.sort || typeof ui.sort.key !== 'string') ui.sort = base.ui.sort;

    const backup = d.backup && typeof d.backup === 'object' ? d.backup : {};
    return {
      version: 1,
      settings,
      players,
      sessions,
      games,
      currentSessionId: knownSessions.has(d.currentSessionId) ? d.currentSessionId : sessions.length ? sessions[sessions.length - 1].id : null,
      backup: {
        lastExportAt: typeof backup.lastExportAt === 'string' ? backup.lastExportAt : null,
        changesSinceExport: Number.isInteger(backup.changesSinceExport) ? backup.changesSinceExport : 0,
      },
      ui,
    };
  }

  let loadProblem = null;
  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalize(JSON.parse(raw));
    } catch (err) {
      console.error(err);
      if (raw) {
        // Keep the unreadable copy rather than silently losing it.
        try { localStorage.setItem(STORE_KEY + ':unreadable-' + Date.now(), raw); } catch (_) { /* ignore */ }
        loadProblem = 'Saved data could not be read, so the app started fresh. A copy of the old data was kept.';
      }
    }
    return defaultState();
  }

  let state = load();

  // The bridge is enabled only after an approved member has loaded the cloud snapshot.
  // UI drafts and backups stay device-local; shared records are persisted individually.
  let readOnly = false;
  let cloudReady = false;
  let cloudSnapshot = null;
  let cloudSaving = Promise.resolve();
  const sharedData = () => ({ players: state.players, sessions: state.sessions, games: state.games, settings: state.settings });
  const snapshotShared = () => JSON.parse(JSON.stringify(sharedData()));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const syncCloud = () => {
    if (!cloudReady || readOnly) return;
    const next = snapshotShared();
    const previous = cloudSnapshot;
    if (same(previous, next)) return;
    cloudSnapshot = next;
    cloudSaving = cloudSaving.then(() => window.PickleCloud.writeChanges(previous, next)).catch(err => {
      cloudReady = false;
      cloudSnapshot = null;
      console.error('Cloud save failed', err);
      toast('Cloud save failed. Editing paused; reload after checking connection.');
      window.PickleCloud.lock('Sync failed — reload to retry');
    });
  };
  window.PickleAppBridge = {
    setReadOnly(value) { readOnly = !!value; render(); },
    validate: normalize,
    localBackup: () => JSON.parse(localStorage.getItem(STORE_KEY) || 'null'),
    applyCloud(data) {
      const ui = state.ui, backup = state.backup;
      state = normalize({ ...data, ui, backup });
      cloudSnapshot = snapshotShared();
      cloudReady = true;
      save();
      render();
    },
    disableCloud() { cloudReady = false; cloudSnapshot = null; },
    previewImport(data) { return normalize(data); },
    whenIdle() { return cloudSaving; },
    refresh() { render(); }
  };

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      syncCloud();
    } catch (err) {
      console.error(err);
      toast("Couldn't save. The phone may be out of storage. Export a backup now.");
    }
  }

  // ---------------------------------------------------------------- lookups

  const playerById = (id) => state.players.find((p) => p.id === id);
  /** A player's current rating for a format: doubles uses the doubles DUPR when one is set. */
  const ratingOf = (p, format) => (format === 'doubles' && p.duprDoubles != null ? p.duprDoubles : p.dupr);
  const nameOf = (id) => (playerById(id) || { name: 'Unknown' }).name;
  const gameById = (id) => state.games.find((g) => g.id === id);
  const sessionById = (id) => state.sessions.find((s) => s.id === id);
  const currentSession = () => sessionById(state.currentSessionId) || null;
  const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  function compute(games) {
    const res = PAE.standings(state.players, games, state.settings);
    const severalSessions = new Set(games.map((g) => g.sessionId)).size > 1;
    res.rows.forEach((row) => row.details.forEach((d) => (d.number = gameLabel(d.gameId, severalSessions))));
    return res;
  }

  function gameLabel(id, withDate) {
    const n = gameNumber(id);
    return withDate ? `${n} (${new Date(gameById(id).at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})` : n;
  }

  function sessionLabel(s) {
    if (!s) return 'No session yet';
    const [y, m, d] = s.date.split('-').map(Number);
    const label = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    // Empty sessions must not change the numbering of sessions with games.
    const usedIds = new Set(state.games.map((g) => g.sessionId));
    const sameDay = state.sessions.filter((x) => x.date === s.date && usedIds.has(x.id));
    if (!usedIds.has(s.id)) return label;
    return sameDay.length > 1 ? `${label} (#${sameDay.indexOf(s) + 1})` : label;
  }

  function startSession() {
    const s = { id: uid(), date: todayISO(), notes: '' };
    state.sessions.push(s);
    state.currentSessionId = s.id;
    if (state.ui.scope !== 'all') state.ui.scope = 'current';
    return s;
  }

  /** Returns true if a new session had to be started for this game. */
  function ensureActiveSession() {
    const cur = currentSession();
    if (!cur) return startSession(), true;
    const games = state.games.filter((g) => g.sessionId === cur.id);
    if (!games.length) return false;
    const last = Math.max(...games.map((g) => Date.parse(g.at)));
    if (Date.now() - last > NEW_SESSION_GAP_MS) return startSession(), true;
    return false;
  }

  function scopeId() {
    const s = state.ui.scope;
    if (s === 'all') return 'all';
    const usedIds = new Set(state.games.map((g) => g.sessionId));
    // An empty current session is a valid draft for the next game, but must not
    // displace the most recent played session in history/standings.
    const fallback = state.games.length
      ? state.games.slice().sort(byTime).at(-1).sessionId
      : state.currentSessionId || 'all';
    if (s === 'current' || s === state.currentSessionId) {
      return usedIds.has(state.currentSessionId) ? state.currentSessionId : fallback;
    }
    return sessionById(s) && usedIds.has(s) ? s : fallback;
  }

  /** Games in the chosen session scope, any format. */
  function sessionGames() {
    const id = scopeId();
    return (id === 'all' ? state.games : state.games.filter((g) => g.sessionId === id)).slice().sort(byTime);
  }

  /** Games in the chosen session scope and format (Singles / Doubles / All). */
  function scopedGames() {
    const f = state.ui.format;
    return sessionGames().filter((g) => f === 'all' || g.format === f);
  }

  const formatWord = (f) => (f === 'doubles' ? 'doubles' : f === 'all' ? '' : 'singles');

  /** Format toggle + session picker shown above Standings, Why? and History. */
  function viewFilters(extra = '') {
    return `<div class="row" style="margin-bottom:10px">${seg('viewFormat', [['singles', 'Singles'], ['doubles', 'Doubles'], ['all', 'All']], state.ui.format, 'Game type')}</div>
      <div class="filters${extra ? '' : ' single'}">${scopeSelect()}${extra}</div>`;
  }

  /** Empty state that offers to switch format when the other format has games. */
  function emptyForFormat(title, text) {
    const f = state.ui.format;
    const all = sessionGames();
    const other = f === 'singles' ? 'doubles' : 'singles';
    if (f !== 'all' && all.some((g) => g.format === other)) {
      return emptyCard(`No ${f} games here`, `There ${all.length === 1 ? 'is' : 'are'} ${plural(all.filter((g) => g.format === other).length, other + ' game')} in this view.`,
        `<button class="btn primary" data-act="seg" data-name="viewFormat" data-value="${other}">Show ${other}</button>`);
    }
    if (!all.length && state.games.length) {
      return emptyCard('No games in this session yet', `You have ${plural(state.games.length, 'game')} from earlier.`,
        '<button class="btn primary" data-act="tab" data-tab="play">Record a game</button><button class="btn" data-act="show-all">Show all games</button>');
    }
    return emptyCard(title, text,
      state.players.length
        ? '<button class="btn primary" data-act="tab" data-tab="play">Record a game</button>'
        : '<button class="btn primary" data-act="tab" data-tab="players">Add players</button>' + demoButton());
  }

  /** Game number within its own session, in the order played. */
  function gameNumber(id) {
    const g = gameById(id);
    if (!g) return '?';
    return state.games.filter((x) => x.sessionId === g.sessionId).sort(byTime).indexOf(g) + 1;
  }

  // ---------------------------------------------------------------- shared UI bits

  function seg(name, options, value, label) {
    return `<div class="seg" role="group" aria-label="${esc(label)}">${options
      .map(([v, text]) => `<button type="button" data-act="seg" data-name="${name}" data-value="${v}" aria-pressed="${String(v) === String(value)}">${text}</button>`)
      .join('')}</div>`;
  }

  function scopeSelect() {
    const id = scopeId();
    const opts = [];
    // Hide empty historical sessions from the standings/history picker.
    // Keep the active session visible so a newly started session still works.
    const sessionsWithGames = new Set(state.games.map((game) => game.sessionId));
    const activeHasGames = sessionsWithGames.has(state.currentSessionId);
    if (activeHasGames) opts.push(['current', `This session · ${sessionLabel(currentSession())}`]);
    opts.push(['all', 'All games']);
    state.sessions
      .filter((s) => sessionsWithGames.has(s.id) && (!activeHasGames || s.id !== state.currentSessionId))
      .slice()
      .reverse()
      .forEach((s) => opts.push([s.id, sessionLabel(s)]));
    const selected = id === 'all' ? 'all' : activeHasGames && id === state.currentSessionId ? 'current' : id;
    return `<select data-field="scope" aria-label="Which games to include">${opts
      .map(([v, t]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(t)}</option>`)
      .join('')}</select>`;
  }

  function emptyCard(title, text, actions = '') {
    return `<section class="card empty"><h2>${title}</h2><p>${text}</p>${actions ? `<div class="row" style="justify-content:center">${actions}</div>` : ''}</section>`;
  }

  const demoButton = () => (DEMO ? '<button class="btn" data-act="load-demo">Try an example</button>' : '');

  // ---------------------------------------------------------------- Play

  const draft = () => state.ui.draft;
  const sideSize = (d) => (d.format === 'singles' ? 1 : 2);

  /** Rating used for a player in the game being entered (edits keep the original snapshot). */
  function snapshotRating(id) {
    const d = draft();
    const g = d.editingId && gameById(d.editingId);
    if (g && g.format === d.format) {
      for (const s of ['A', 'B']) {
        const i = g.sides[s].players.indexOf(id);
        if (i >= 0) return g.sides[s].ratings[i];
      }
    }
    const p = playerById(id);
    return p ? ratingOf(p, d.format) : PAE.MIN_DUPR;
  }

  /** "Alice" in singles, "Side A" in doubles (with matching colour). */
  function sideName(side, d, html = true) {
    const ids = d[side];
    const label = d.format === 'singles' && ids.length === 1 ? nameOf(ids[0]) : 'Side ' + side;
    return html ? `<span class="${side === 'A' ? 'a-text' : 'b-text'}">${esc(label)}</span>` : label;
  }

  function draftError(d) {
    const size = sideSize(d);
    if (d.A.length !== size || d.B.length !== size) return size === 1 ? 'Pick both players.' : 'Pick two players for each side.';
    const a = d.scoreA, b = d.scoreB;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a > 99 || b > 99) return 'Scores must be whole numbers from 0 to 99.';
    if (a === 0 && b === 0) return 'Enter the final score.';
    if (a === b) return "Scores can't be tied. Every game needs a winner.";
    // The winner finishes on the game-to score; with win by 2 on, play can go past it.
    const win = Math.max(a, b), lose = Math.min(a, b), t = d.target;
    if (win < t) return `This game is to ${t}, so the winner needs ${t} points.`;
    if (!d.winByTwo) return win > t ? `Without win by 2, the game ends at ${t}, so ${win}–${lose} isn't possible.` : null;
    if (win === t && lose > t - 2) return `Games are won by 2. Play on, for example ${t + 1}–${t - 1}.`;
    if (win > t && win - lose !== 2) return `Past ${t}, the game ends as soon as someone leads by 2, so ${win}–${lose} isn't possible.`;
    return null;
  }

  function sideCard(side, d) {
    const ids = d[side];
    const size = sideSize(d);
    const key = side === 'A' ? 'scoreA' : 'scoreB';
    const names = ids.length
      ? ids.map((id) => `${esc(nameOf(id))} <span class="muted">${fmt(snapshotRating(id), 2)}</span>`).join('<br>')
      : `<span class="placeholder">Tap ${size === 1 ? (side === 'A' ? 'a player' : 'their opponent') : 'two players'}</span>`;
    const avg = size === 1 ? '' : `<div class="avg">${ids.length === size ? `Team avg ${fmt(PAE.average(ids.map(snapshotRating)), 3)}` : '&nbsp;'}</div>`;
    return `<div class="side ${side.toLowerCase()}">
      <h3>${size === 1 ? (side === 'A' ? 'Player 1' : 'Player 2') : 'Side ' + side}</h3>
      <div class="names">${names}</div>
      ${avg}
      <div class="stepper">
        <button type="button" data-act="step" data-side="${key}" data-delta="-1" aria-label="Side ${side} minus one point">−</button>
        <input type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="99" id="${key}" data-field="score" data-side="${key}" value="${d[key] === '' ? '' : d[key]}" aria-label="Side ${side} points">
        <button type="button" data-act="step" data-side="${key}" data-delta="1" aria-label="Side ${side} plus one point">+</button>
      </div>
      <button type="button" class="btn win-btn" data-act="set-winner" data-side="${key}" aria-pressed="false">${
        size === 1 && ids.length ? esc(nameOf(ids[0])) + ' won' : size === 1 ? 'Winner' : 'Side ' + side + ' won'}</button>
    </div>`;
  }

  function renderPlay() {
    if (!state.players.length) {
      return emptyCard(
        'Add your players first',
        "Enter each player's name and DUPR rating once, then come back here to record games.",
        '<button class="btn primary" data-act="tab" data-tab="players">Add players</button>' + demoButton()
      );
    }
    const d = draft();
    const chips = state.players
      .filter((p) => p.active || d.A.includes(p.id) || d.B.includes(p.id))
      .map((p) => {
        const side = d.A.includes(p.id) ? 'a' : d.B.includes(p.id) ? 'b' : '';
        return `<button type="button" class="chip ${side ? 'side-' + side : ''}" data-act="pick" data-id="${esc(p.id)}" aria-pressed="${!!side}">${
          side ? `<span class="tag">${d.format === 'singles' ? (side === 'a' ? '1' : '2') : side.toUpperCase()}</span>` : ''
        }${esc(p.name)} <small>${fmt(ratingOf(p, d.format), 2)}</small></button>`;
      })
      .join('');
    const hint = d.format === 'singles'
      ? 'Tap the first player, then their opponent. Tap again to switch or clear.'
      : 'Tap a player once for <span class="a-text">Side A</span>, again for <span class="b-text">Side B</span>, again to clear.';
    return `
      ${d.editingId ? `<div class="editing-note row between"><span>Editing Game ${gameNumber(d.editingId)}. Ratings stay as they were when it was played.</span><button class="btn small" data-act="cancel-edit">Cancel</button></div>` : ''}
      <section class="card play-setup">
        <div class="row between">
          ${seg('format', [['singles', 'Singles'], ['doubles', 'Doubles']], d.format, 'Format')}
          <div class="row" style="gap:6px"><span class="hint" style="margin:0">To</span>${seg('target', [[11, '11'], [15, '15'], [21, '21']], d.target, 'Game to')}</div>
        </div>
        <div class="win-by-two"><label class="check"><input type="checkbox" data-field="win-by-two"${d.winByTwo ? ' checked' : ''}> Win by 2 <span class="muted">${
          d.winByTwo ? '' : `(off: first to ${d.target} wins)`}</span></label></div>
        ${d.A.length === sideSize(d) && d.B.length === sideSize(d) ? '' : `<p class="hint">${hint}</p>`}
        <div class="chips">${chips || '<span class="muted">No players are marked as available. Check the Players tab.</span>'}</div>
      </section>
      <section class="court">${sideCard('A', d)}${sideCard('B', d)}</section>
      <div class="row between" style="margin-bottom:10px">
        <span class="hint" style="margin:0">Tap who won, then adjust.</span>
        <button type="button" class="btn small" id="clear-score" data-act="clear-score">Clear score</button>
      </div>
      <p class="expect" id="expect"></p>
      <button class="btn primary big" id="save-game" data-act="save-game">${d.editingId ? 'Update game' : 'Save game'}</button>
      <p class="error-text" id="draft-error"></p>
      ${rematchButton(d)}`;
  }

  /** Offer the same players again once the form is empty. */
  function rematchButton(d) {
    const m = state.ui.lastMatch;
    if (!m || d.editingId || d.A.length || d.B.length || ![...m.A, ...m.B].every(playerById)) return '';
    const side = (ids) => PAE.joinNames(ids.map(nameOf));
    return `<button type="button" class="btn big" data-act="rematch">Rematch: ${esc(side(m.A))} vs ${esc(side(m.B))}</button>`;
  }

  /** Give one side the winning score. An untouched loser score starts at 5, a common finish, to save taps. */
  function pickWinner(key) {
    const d = draft();
    const other = key === 'scoreA' ? 'scoreB' : 'scoreA';
    const mine = Number(d[key]) || 0;
    const theirs = Number(d[other]) || 0;
    if (theirs === d.target && mine < d.target - 1) {
      // The other side was marked as winner by mistake: swap the scores.
      d[key] = theirs;
      d[other] = mine;
    } else {
      d[key] = d.winByTwo ? Math.max(d.target, theirs + 2) : d.target;
      if (!d.winByTwo && theirs >= d.target) d[other] = d.target - 1;
      if (!theirs) d[other] = LOSER_START;
    }
  }

  /** Refresh the expectation line and Save button without re-rendering (keeps keyboard focus). */
  function updatePlayDynamic() {
    const d = draft();
    const expectEl = $('#expect');
    if (!expectEl) return;
    const size = sideSize(d);
    const err = draftError(d);
    $('#save-game').disabled = !!err;
    $('#clear-score').disabled = !Number(d.scoreA) && !Number(d.scoreB);
    document.querySelectorAll('[data-act="set-winner"]').forEach((b) => {
      const mine = b.dataset.side === 'scoreA' ? d.scoreA : d.scoreB;
      const theirs = b.dataset.side === 'scoreA' ? d.scoreB : d.scoreA;
      const won = Number(mine) >= d.target && Number(mine) > Number(theirs);
      b.setAttribute('aria-pressed', String(won));
    });
    const sidesFull = d.A.length === size && d.B.length === size;
    $('#draft-error').textContent = sidesFull && err && (d.scoreA !== 0 || d.scoreB !== 0) ? err : '';
    if (!sidesFull) {
      expectEl.innerHTML = '';
      return;
    }
    const rA = PAE.average(d.A.map(snapshotRating));
    const rB = PAE.average(d.B.map(snapshotRating));
    const share = PAE.expectedShare(rA, rB, state.settings.scale);
    const [pa, pb] = PAE.predictedScore(share, d.target);
    let html;
    if (Math.abs(share - 0.5) < 0.01) {
      html = `Even matchup (${fmt(rA, 2)} vs ${fmt(rB, 2)}). Expect a close game.`;
    } else {
      const fav = sideName(share > 0.5 ? 'A' : 'B', d);
      const sc = (n) => (n === d.target ? String(n) : fmt(n, 1));
      html = `${fav} favored (${fmt(rA, 2)} vs ${fmt(rB, 2)}): expected about <b class="num">${sc(pa)}–${sc(pb)}</b>.`;
    }
    if (!err) {
      const total = d.scoreA + d.scoreB;
      const paeA = (d.scoreA - share * total) * (11 / d.target);
      html += `<br>If saved: ${sideName('A', d)} <b class="${cls(paeA)}">${signed(paeA, 2)}</b> · ${sideName('B', d)} <b class="${cls(-paeA)}">${signed(-paeA, 2)}</b> points vs expected.`;
    }
    expectEl.innerHTML = html;
  }

  function tapPlayer(id) {
    const d = draft();
    const size = sideSize(d);
    if (d.A.includes(id)) {
      d.A = d.A.filter((x) => x !== id);
      if (d.B.length < size) d.B.push(id);
    } else if (d.B.includes(id)) {
      d.B = d.B.filter((x) => x !== id);
    } else if (d.A.length < size) {
      d.A.push(id);
    } else if (d.B.length < size) {
      d.B.push(id);
    } else {
      toast('Both sides are full. Tap a selected player to move or remove them.');
      return;
    }
    save();
    render();
  }

  function saveGame() {
    const d = draft();
    const err = draftError(d);
    if (err) return toast(err);
    const sides = {
      A: { players: [...d.A], ratings: d.A.map(snapshotRating), points: d.scoreA },
      B: { players: [...d.B], ratings: d.B.map(snapshotRating), points: d.scoreB },
    };
    const existing = d.editingId && gameById(d.editingId);
    let g;
    let startedSession = false;
    if (existing) {
      g = existing;
      Object.assign(g, { format: d.format, target: d.target, winByTwo: d.winByTwo, sides });
    } else {
      startedSession = ensureActiveSession();
      g = { id: uid(), sessionId: state.currentSessionId, format: d.format, target: d.target, winByTwo: d.winByTwo, at: new Date().toISOString(), sides };
      state.games.push(g);
    }
    state.backup.changesSinceExport += 1;
    if (state.ui.format !== 'all') state.ui.format = g.format; // keep the saved game visible in Standings
    const previousDraft = JSON.parse(JSON.stringify(d));
    state.ui.draft = defaultDraft(d.format, d.target, d.winByTwo);
    if (!existing) state.ui.lastMatch = { format: d.format, target: d.target, winByTwo: d.winByTwo, A: [...d.A], B: [...d.B] };
    save();
    if (existing) setTab('history');
    else render();

    const a = PAE.analyzeGame(g, state.settings.scale);
    const label = (side) => (g.format === 'singles' ? nameOf(g.sides[side].players[0]) : side);
    const msg = `${existing ? 'Updated' : 'Saved'} Game ${gameNumber(g.id)}${startedSession ? ' in a new session' : ''}. PAE: ${label('A')} ${signed(a.A.pae)}, ${label('B')} ${signed(a.B.pae)}`;
    toast(msg, existing ? null : { label: 'Undo', run: () => undoSave(g.id, previousDraft) });
    if (state.games.length === 1) requestPersistence();
  }

  function undoSave(id, previousDraft) {
    state.games = state.games.filter((g) => g.id !== id);
    state.backup.changesSinceExport = Math.max(0, state.backup.changesSinceExport - 1);
    state.ui.draft = previousDraft;
    save();
    render();
    toast('Game removed. The score is back in the form.');
  }

  function editGame(id) {
    const g = gameById(id);
    if (!g) return;
    state.ui.draft = {
      format: g.format, target: g.target, winByTwo: g.winByTwo !== false,
      A: [...g.sides.A.players], B: [...g.sides.B.players],
      scoreA: g.sides.A.points, scoreB: g.sides.B.points,
      editingId: id,
    };
    setTab('play');
  }

  // ---------------------------------------------------------------- Standings

  function sortRows(rows) {
    const { key, dir } = state.ui.sort;
    return rows.slice().sort((a, b) => {
      let d;
      if (key === 'name') d = a.player.name.localeCompare(b.player.name);
      else if (key === 'rank') d = a.rank - b.rank;
      else d = a[key] - b[key];
      return d * dir || a.rank - b.rank;
    });
  }

  /** The traditional result: wins first, ratings ignored. */
  function roundRobinCard(res) {
    const order = PAE.roundRobin(res);
    const leaders = order.filter((e) => e.rank === 1);
    const top = leaders[0];
    const record = (r) => `${r.wins}–${r.losses}`;
    const diff = (r) => (r.pointDiff > 0 ? '+' : '') + r.pointDiff;
    const uneven = new Set(res.ranked.map((r) => r.games)).size > 1;
    return `<section class="card rr">
      <div class="label">${leaders.length > 1 ? 'Tied for first' : 'Winner'}</div>
      <div class="name">${esc(PAE.joinNames(leaders.map((e) => e.row.player.name)))}</div>
      <div class="big">${record(top.row)} record · ${diff(top.row)} point differential</div>
      ${leaders.length === 1 && top.decidedBy && order[1] && order[1].row.wins === top.row.wins && order[1].row.losses === top.row.losses
        ? `<p>Won the tiebreak on ${top.decidedBy}.</p>` : ''}
      <ol class="rr-list">${order
        .map((e) => `<li><span class="rk">${e.rank}.</span><span><button type="button" class="name-btn" data-act="show-history" data-id="${esc(e.row.player.id)}" aria-label="Show ${esc(e.row.player.name)}'s games">${esc(e.row.player.name)}</button></span><span>${record(e.row)}</span><span>${diff(e.row)}</span></li>`)
        .join('')}</ol>
      <p class="hint">Tap a name to see their games. Round robin rules, ratings ignored. Most wins, then head-to-head, point differential and points scored.${
        uneven ? ' Players have played different numbers of games, so compare with care.' : ''}</p>
    </section>`;
  }

  function renderStandings() {
    const games = scopedGames();
    const head = viewFilters();
    if (!games.length) return head + emptyForFormat('No games here yet', 'Saved games show up here, ranked by points above expectation.') + formulaCard();
    const res = compute(games);
    const shownRating = (p) => (p.dupr == null ? '' : fmt(ratingOf(p, state.ui.format), 2));
    const leaders = res.ranked.filter((r) => r.rank === 1);
    const top = res.ranked[0];
    const perGame = res.rankKey === 'paePerGame';
    const topVal = perGame ? top.paePerGame : top.pae;

    const cols = [
      ['rank', '#', 1], ['name', 'Player', 1], ['games', 'GP', -1], ['wins', 'W', -1], ['losses', 'L', -1],
      ['pointsFor', 'Pts', -1], ['pointDiff', '+/−', -1], ['pae', 'PAE', -1], ['paePerGame', 'PAE/G', -1],
    ];
    const { key, dir } = state.ui.sort;
    const th = cols
      .map(([k, label, def]) => {
        const sorted = k === key ? ` aria-sort="${dir === 1 ? 'ascending' : 'descending'}"` : '';
        const arrow = k === key ? (dir === 1 ? ' ▲' : ' ▼') : '';
        return `<th${sorted}${k === 'name' ? ' class="l"' : ''}><button data-act="sort" data-key="${k}" data-default="${def}">${label}${arrow}</button></th>`;
      })
      .join('');
    const rankCol = perGame ? 'paePerGame' : 'pae';
    const sel = res.ranked.find((r) => r.player.id === state.ui.whyPlayer) || top;
    const body = sortRows(res.ranked)
      .map((r) => `<tr class="${[r.rank === 1 ? 'top' : '', r === sel ? 'selected' : ''].join(' ').trim()}" data-act="select-player" data-id="${esc(r.player.id)}" aria-selected="${r === sel}">
        <td>${r.rank}</td>
        <td class="l"><button type="button" class="name-btn">${esc(r.player.name)}</button> <span class="muted">${shownRating(r.player)}</span></td>
        <td>${r.games}</td><td>${r.wins}</td><td>${r.losses}</td><td>${r.pointsFor}</td>
        <td class="${cls(r.pointDiff)}">${r.pointDiff > 0 ? '+' : ''}${r.pointDiff}</td>
        <td class="${rankCol === 'pae' ? 'strong ' : ''}${cls(r.pae)}">${signed(r.pae, 2)}</td>
        <td class="${rankCol === 'paePerGame' ? 'strong ' : ''}${cls(r.paePerGame)}">${signed(r.paePerGame, 2)}</td>
      </tr>`)
      .join('');

    const section = (key, title, subtitle, body) =>
      `<details class="result-section ${key}" data-section="${key}"${state.ui.closed[key] ? '' : ' open'}>
        <summary><h2>${title}</h2><span>${subtitle}</span></summary>
        ${body}
      </details>`;

    const weighted = `
      <section class="card winner">
        <div class="label">${leaders.length > 1 ? 'Tied for first' : 'Winner'}</div>
        <div class="name">${esc(PAE.joinNames(leaders.map((r) => r.player.name)))}</div>
        <div class="big ${cls(topVal)}">${signed(topVal, 1)} ${perGame ? 'points per game' : 'points'} vs expected</div>
      </section>
      <section class="card">
        <div class="table-wrap">
          <table class="clickable ranking">
            <thead><tr>${th}</tr></thead>
            <tbody>${body}</tbody>
          </table>
        </div>
        ${state.ui.format === 'all' ? '<p class="note">Showing singles and doubles together. DUPR rates them separately, so the Singles or Doubles view is usually fairer.</p>' : ''}
        <p class="hint">PAE = points scored minus points expected from everyone's ${formatWord(state.ui.format)} DUPR. Ranked by ${perGame ? 'PAE per game' : 'total PAE'}, then wins, then point differential. Tap a player to see how their score was worked out.</p>
      </section>
      ${playerDetail(sel, res)}
      ${formulaCard()}`;

    return head +
      section('standard', 'Round robin', 'Standard scoring, ratings ignored', roundRobinCard(res)) +
      section('weighted', 'Rating-weighted', 'Who beat their DUPR prediction by the most', weighted);
  }

  // ---------------------------------------------------------------- Why?

  function formulaCard() {
    const scale = state.settings.scale;
    const cal = PAE.calibration(scale, 11).map((c) => `a ${c.gap} gap predicts about ${fmt(c.score[0], 0)}–${fmt(c.score[1], 1)}`).join(', ');
    return `<details class="card formula">
      <summary>What does PAE mean?</summary>
      <p><b>PAE stands for Points Above Expected.</b> Everyone's DUPR is used to predict how the points in a game should split. PAE is how many more points you scored than that prediction.</p>
      <p><b class="pos">Positive</b>: you did better than your rating predicted. <b class="neg">Negative</b>: you did worse. Near zero: about as expected.</p>
      <p>Example: you're expected to score 6 points and you score 9, so your PAE is <b class="pos">+3</b>, even if you lost. A heavy favorite can win and still have a negative PAE.</p>
      <p>Standings add up your PAE over every game. <b>PAE/G</b> is the average per game.</p>
      <p><b>How it's calculated</b></p>
      <pre>Rating         R = the player's singles DUPR
                   (doubles: average doubles DUPR of the pair)
Expected share E_A = 1 / (1 + 10^(−(R_A − R_B) / ${scale}))
Expected pts   Exp_A = E_A × (points_A + points_B)
PAE            PAE_A = points_A − Exp_A    (PAE_B = −PAE_A)
Longer games   PAE × 11 / (15 or 21)
Player score   sum of PAE over every game played</pre>
      <p>At scale ${scale}, ${cal}.</p>
      <p class="note">The scale is tuned to DUPR's published rule of thumb that "a 0.5 rating difference often translates to a score around 11-5". DUPR's real formula isn't public, so this approximates DUPR's approach and doesn't reproduce your official rating changes. Change how much ratings matter in Settings.</p>
    </details>`;
  }

  /** Plain-language explanation and game-by-game breakdown for one player. */
  function playerDetail(sel, res) {
    const lines = PAE.explainPlayer(sel, res, nameOf);
    const rows = sel.details
      .map((d) => `<tr>
        <td class="l wrap">${d.partners.length
          ? `<b>G${d.number}</b> with ${esc(PAE.joinNames(d.partners.map(nameOf)))}<br><span class="muted">vs ${esc(PAE.joinNames(d.opponents.map(nameOf)))}</span>`
          : `<b>G${d.number}</b> vs ${esc(PAE.joinNames(d.opponents.map(nameOf)))}<br><span class="muted">singles</span>`}</td>
        <td>${fmt(d.teamRating, 2)}<br><span class="muted">${fmt(d.oppRating, 2)}</span></td>
        <td>${d.points}–${d.oppPoints}<br><span class="muted">${d.result === 'W' ? 'Won' : d.result === 'L' ? 'Lost' : 'Tied'}</span></td>
        <td>${fmt(d.expected, 1)}<br><span class="muted">${Math.round(d.share * 100)}%</span></td>
        <td class="strong ${cls(d.pae)}">${signed(d.pae, 2)}</td>
      </tr>`)
      .join('');
    const doubles = sel.details.some((d) => d.partners.length);
    return `
      <section class="card" id="player-detail">
        <div class="row between"><h2 style="margin:0;font-size:1.35rem">${esc(sel.player.name)}</h2><span class="muted">${
          state.ui.format === 'doubles' ? 'Doubles' : 'Singles'} DUPR ${sel.player.dupr != null ? fmt(ratingOf(sel.player, state.ui.format), 3) : '?'}</span></div>
        <div class="stats">
          <div class="stat"><b>${PAE.ordinal(sel.rank)}</b><span>Rank</span></div>
          <div class="stat"><b class="${cls(sel.pae)}">${signed(sel.pae, 1)}</b><span>PAE</span></div>
          <div class="stat"><b class="${cls(sel.paePerGame)}">${signed(sel.paePerGame, 2)}</b><span>Per game</span></div>
          <div class="stat"><b>${sel.wins}–${sel.losses}</b><span>W–L</span></div>
        </div>
        <div class="explain">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
      </section>
      <section class="card">
        <h2>Game by game</h2>
        <div class="table-wrap">
          <table class="compact">
            <thead><tr><th class="l">Game</th><th>${doubles ? 'Avg<br>us/them' : 'DUPR<br>me/opp'}</th><th>Score</th><th>Exp<br>pts</th><th>PAE</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="5">Total: scored ${sel.pointsFor}, expected ${fmt(sel.expectedFor, 1)}, so PAE ${signed(sel.pae, 2)}${sel.details.some((d) => d.weight !== 1) ? ' after scaling longer games' : ''}.</td></tr></tfoot>
          </table>
        </div>
        ${doubles ? '<p class="note">As with DUPR, a doubles score can\'t show which partner carried the team, so both partners get the same PAE for a game. Rotating partners is what separates individual players.</p>' : ''}
      </section>`;
  }

  // ---------------------------------------------------------------- History

  function renderHistory() {
    const scoped = scopedGames();
    const players = state.players.filter((p) => scoped.some((g) => g.sides.A.players.includes(p.id) || g.sides.B.players.includes(p.id)));
    const who = players.some((p) => p.id === state.ui.historyPlayer) ? state.ui.historyPlayer : 'all';
    const playerSelect = `<select data-field="history-player" aria-label="Filter by player">
      <option value="all">All players</option>
      ${players.map((p) => `<option value="${esc(p.id)}"${p.id === who ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
    </select>`;
    const head = viewFilters(playerSelect);
    const list = scoped
      .filter((g) => who === 'all' || g.sides.A.players.includes(who) || g.sides.B.players.includes(who))
      .reverse();
    if (!scoped.length) return head + emptyForFormat('No games to show', 'Saved games will be listed here, newest first.');

    const showDate = scopeId() === 'all';
    const cards = list
      .map((g) => {
        const a = PAE.analyzeGame(g, state.settings.scale);
        const when = new Date(g.at);
        const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        const date = showDate ? when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' : '';
        const line = (side) => {
          const s = a[side];
          const won = a.winner === side;
          return `<div class="line ${won ? 'won' : 'lost'}">
            <div class="who">${g.format === 'doubles' ? `<span class="${side === 'A' ? 'a-text' : 'b-text'}">${side}</span> ` : ''}${esc(PAE.joinNames(s.players.map(nameOf)))} <span class="muted">(${fmt(s.rating, 2)})</span></div>
            <div class="score">${s.points}</div>
            <div class="pae">expected ${fmt(s.expected, 1)} · PAE <b class="${cls(s.pae)}">${signed(s.pae, 2)}</b>${a.weight !== 1 ? ' (scaled to 11)' : ''}</div>
          </div>`;
        };
        return `<section class="card game">
          <div class="meta"><span>Game ${gameNumber(g.id)} · ${g.format === 'singles' ? 'Singles' : 'Doubles'} to ${g.target}${g.winByTwo === false ? ', win by 1' : ''}</span><span>${date}${time}</span></div>
          ${line('A')}${line('B')}
          <div class="actions">
            <button class="btn small" data-act="edit-game" data-id="${esc(g.id)}">Edit</button>
            <button class="btn small danger" data-act="delete-game" data-id="${esc(g.id)}">Delete</button>
          </div>
        </section>`;
      })
      .join('');
    return head + cards + formulaCard();
  }

  // ---------------------------------------------------------------- Players & Settings

  let pendingImport = null;
  let persistStatus = 'unknown';

  function canShareFiles() {
    try {
      return !!(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'test.json', { type: 'text/plain' })] }));
    } catch (_) {
      return false;
    }
  }

  function renderPlayers() {
    const gamesFor = (id) => state.games.filter((g) => g.sides.A.players.includes(id) || g.sides.B.players.includes(id)).length;
    const playerRows = state.players
      .map((p) => {
        const n = gamesFor(p.id);
        return `<div class="player-row ${p.active ? '' : 'inactive'}">
          <input type="text" maxlength="40" value="${esc(p.name)}" data-field="player-name" data-id="${esc(p.id)}" aria-label="Name">
          <input type="number" step="0.001" min="2" max="8" inputmode="decimal" value="${p.dupr.toFixed(3)}" data-field="player-dupr" data-id="${esc(p.id)}" aria-label="Singles DUPR for ${esc(p.name)}">
          ${n ? `<span class="muted" style="font-size:.85rem;min-width:64px;text-align:right">${plural(n, 'game')}</span>` : `<button class="btn small danger" data-act="delete-player" data-id="${esc(p.id)}">Delete</button>`}
          <div class="opts">
            <label class="doubles-field">Doubles <input type="number" step="0.001" min="2" max="8" inputmode="decimal" value="${p.duprDoubles != null ? p.duprDoubles.toFixed(3) : ''}" placeholder="same" data-field="player-dupr-doubles" data-id="${esc(p.id)}" aria-label="Doubles DUPR for ${esc(p.name)} (optional)"></label>
            <label class="check"><input type="checkbox" data-field="player-active" data-id="${esc(p.id)}"${p.active ? ' checked' : ''}> On Play screen</label>
          </div>
        </div>`;
      })
      .join('');

    return `
      <section class="card add-card">
        <h2>Add a player</h2>
        <form class="add-player" data-form="add-player" autocomplete="off">
          <label class="field name">Name<input type="text" name="name" maxlength="40" placeholder="New player's name" required></label>
          <label class="field">Singles DUPR<input type="number" name="dupr" step="0.001" min="2" max="8" inputmode="decimal" placeholder="3.500" required></label>
          <label class="field">Doubles DUPR<input type="number" name="duprDoubles" step="0.001" min="2" max="8" inputmode="decimal" placeholder="Optional"></label>
          <button class="btn primary" type="submit">Add</button>
        </form>
        <p class="hint" style="margin-bottom:0">Ratings run from 2.000 to 8.000. DUPR rates singles and doubles separately. Leave doubles blank to use the singles rating for doubles games too.</p>
      </section>

      ${state.players.length >= 2 && !state.games.length ? '<button class="btn primary big" data-act="tab" data-tab="play" style="margin-bottom:12px">Record a game</button>' : ''}

      <section class="card">
        <div class="row between" style="margin-bottom:6px"><h2 style="margin:0">Your players</h2><span class="muted" style="font-size:.85rem">${plural(state.players.length, 'player')}</span></div>
        ${state.players.length ? `<div class="player-head"><span>Name</span><span>Singles</span><span></span></div>${playerRows}` : '<p class="hint">No players yet. Add your first one above.</p>'}
        ${state.players.length ? `<p class="hint">Tap a name or rating to change it. Changes only affect games saved afterwards, because each game keeps the ratings it was played at. Players with games can't be deleted, but you can hide them from the Play screen.</p>` : ''}
      </section>`;
  }

  /** One concrete sentence showing what the current setting expects. */
  function strengthExample() {
    const [win, lose] = PAE.predictedScore(PAE.expectedShare(4, 3.5, state.settings.scale), 11);
    const n = String(Math.round(lose * 2) / 2);
    return `<b>Example:</b> a 4.0 player meets a 3.5 player. The app expects about <b>${win}–${n}</b>. If the 3.5 player loses but scores more than ${n}, they get a plus. If they score fewer, they get a minus.`;
  }

  function renderSettings() {
    const cur = currentSession();
    const curGames = cur ? state.games.filter((g) => g.sessionId === cur.id).length : 0;
    const last = state.backup.lastExportAt ? new Date(state.backup.lastExportAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
    const persistText = {
      persistent: "Storage is protected: Chrome won't clear it on its own when the phone is low on space.",
      'best-effort': "Storage is not yet protected: Chrome may clear it if the phone runs very low on space. Installing the app to the home screen usually fixes this.",
      unsupported: "This browser can't protect storage, so keep regular backups.",
      unknown: 'Checking storage protection…',
    }[persistStatus];

    const imp = pendingImport
      ? `<div class="import-preview">
          <p style="margin:0 0 8px"><b>${esc(pendingImport.fileName)}</b>${pendingImport.exportedAt ? ` from ${esc(new Date(pendingImport.exportedAt).toLocaleString())}` : ''}: ${plural(pendingImport.data.players.length, 'player')}, ${plural(pendingImport.data.games.length, 'game')}, ${plural(pendingImport.data.sessions.length, 'session')}.</p>
          <p style="margin:0 0 8px">Importing <b>replaces</b> everything currently in the app (${plural(state.players.length, 'player')}, ${plural(state.games.length, 'game')}).</p>
          <div class="row"><button class="btn primary" data-act="import-confirm">Replace my data</button><button class="btn" data-act="import-cancel">Cancel</button></div>
        </div>`
      : '';

    return `
      <section class="card stack">
        <h2>Session</h2>
        <p style="margin:0">Current: <b>${esc(sessionLabel(cur))}</b>${cur ? ` · ${plural(curGames, 'game')}` : ''}</p>
        <button class="btn primary big" data-act="new-session">Start a new session</button>
        <p class="hint">A new session also starts automatically if you save a game more than 8 hours after the last one.</p>
        ${state.sessions.filter(s => !state.games.some(g => g.sessionId === s.id)).length ? `
          <h3>Empty sessions</h3>
          <p class="hint">Remove sessions with no recorded games. Sessions containing games are protected.</p>
          ${state.sessions.filter(s => !state.games.some(g => g.sessionId === s.id)).map(s => `
            <div class="row" style="align-items:center;justify-content:space-between;gap:12px">
              <span>${esc(sessionLabel(s))}</span>
              <button class="btn small danger" data-act="delete-session" data-id="${esc(s.id)}">Delete session</button>
            </div>`).join('')}
        ` : ''}
      </section>

      <section class="card stack">
        <h2>Scoring</h2>

        <p style="margin:0"><b>How much should DUPR ratings matter?</b></p>
        <p class="calib" style="margin-top:0">Before judging a game, the app uses ratings to guess the score. You get credit for doing better than the guess.</p>
        ${seg('strength', [[1, 'A lot'], [1.5, 'Normal'], [2.5, 'A little']], state.settings.scale, 'How much ratings matter')}
        <p class="example">${strengthExample()}</p>
        <details class="why-default">
          <summary>Why is “Normal” the default?</summary>
          <p>DUPR's FAQ gives a rule of thumb: when ratings differ by 0.5, the score is often about 11–5. “Normal” matches that.</p>
          <p>It is only an estimate, because DUPR doesn't publish its formula. If your group's games are usually closer than the app guesses, choose “A little”. If they are usually more one-sided, choose “A lot”.</p>
        </details>
        <p class="calib"><b>Fine-tune the rating scale.</b> Normal is ${PAE.DEFAULT_SCALE}. Tap − to make ratings matter more, + to make them matter less.</p>
        <div class="stepper scale-stepper">
          <button type="button" data-act="scale-step" data-delta="-0.1" aria-label="Lower rating scale">−</button>
          <input type="number" step="0.1" min="0.25" max="5" inputmode="decimal" value="${state.settings.scale}" data-field="scale" aria-label="Rating scale">
          <button type="button" data-act="scale-step" data-delta="0.1" aria-label="Raise rating scale">+</button>
        </div>

        <label class="field">Rank players by
          <select data-field="rank-by">
            <option value="total"${state.settings.rankBy === 'total' ? ' selected' : ''}>Total PAE (default)</option>
            <option value="perGame"${state.settings.rankBy === 'perGame' ? ' selected' : ''}>PAE per game</option>
          </select>
        </label>
        <p class="calib">${state.settings.rankBy === 'perGame'
          ? 'Average per game. Fairer when people play different numbers of games, but one lucky game can top the table.'
          : 'Adds up every game. Best when everyone plays the same number of games.'}</p>

        <button class="btn" data-act="reset-scoring"${
          state.settings.scale === PAE.DEFAULT_SCALE && state.settings.rankBy === 'total' ? ' disabled' : ''}>Reset to default</button>
        <p class="calib">Changes here re-score all saved games. Round robin results aren't affected. Games to 15 or 21 count the same as games to 11.</p>
      </section>

      <section class="card stack">
        <h2>Backup</h2>
        <p style="margin:0">Last download on this device: <b>${esc(last)}</b>${state.backup.changesSinceExport ? ` · ${plural(state.backup.changesSinceExport, 'change')} since` : ''}</p>
        <div class="row">
          <button class="btn primary" data-act="export">Download backup</button>
          ${canShareFiles() ? '<button class="btn" data-act="share">Share backup…</button>' : ''}
          ${readOnly ? '' : '<label class="btn file-btn">Import backup<input type="file" accept=".json,application/json,text/plain" data-field="import-file"></label>'}
        </div>
        ${imp}
        <p class="hint">${cloudReady
          ? 'Players, games, sessions, and scoring settings are stored in Firebase and sync across approved devices. Download backup saves a JSON copy of the currently loaded shared data to your device.'
          : 'This app is not connected to Firebase. Backups contain the data currently loaded on this device.'}</p>
        ${cloudReady ? '<p class="hint">Local drafts and the last-download timestamp stay on this device. A backup is a snapshot, not a live sync.</p>' : `<p class="hint">${esc(persistText)}</p>`}
      </section>

      <section class="card stack">
        <h2>More</h2>
        <div class="row">
          ${state.games.length ? '' : demoButton()}
          <button class="btn danger" data-act="erase-all">Erase all data</button>
        </div>
        <p class="hint">Pickle PAE works offline once it has loaded. Ratings are entered by hand, since DUPR doesn't offer a public lookup.</p>
      </section>`;
  }

  function addPlayer(form) {
    const name = form.name.value.trim();
    const dupr = Math.round(parseFloat(form.dupr.value) * 1000) / 1000;
    const dRaw = form.duprDoubles.value.trim();
    const duprDoubles = dRaw === '' ? null : Math.round(parseFloat(dRaw) * 1000) / 1000;
    if (!name) return toast('Enter a name.');
    if (!validDupr(dupr)) return toast('Singles DUPR must be between 2.000 and 8.000.');
    if (duprDoubles !== null && !validDupr(duprDoubles)) return toast('Doubles DUPR must be between 2.000 and 8.000, or left blank.');
    if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return toast(`There's already a player called ${name}.`);
    state.players.push({ id: uid(), name, dupr, duprDoubles, active: true });
    save();
    render();
    toast(`Added ${name} (singles ${fmt(dupr, 3)}${duprDoubles !== null ? `, doubles ${fmt(duprDoubles, 3)}` : ''})`);
    const input = $('[data-form="add-player"] input[name="name"]');
    if (input) input.focus();
  }

  function loadDemo() {
    // A singles round robin: Alice goes 3-0 but wins by less than her rating predicts.
    const roster = [['Alice', 4.5], ['Bob', 3.5], ['Carol', 3.0], ['Dan', 3.0]];
    const ids = roster.map(([name, dupr]) => {
      let p = state.players.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!p) {
        p = { id: uid(), name, dupr, duprDoubles: null, active: true };
        state.players.push(p);
      }
      return p.id;
    });
    const r = Object.fromEntries(roster.map(([, dupr], i) => [ids[i], dupr]));
    const s = startSession();
    s.notes = 'Example session';
    const [al, bo, ca, da] = ids;
    const base = Date.now() - 90 * 60 * 1000;
    const mk = (i, A, B, pa, pb) => ({
      id: uid(), sessionId: s.id, format: 'singles', target: 11, at: new Date(base + i * 15 * 60 * 1000).toISOString(),
      sides: { A: { players: [A], ratings: [r[A]], points: pa }, B: { players: [B], ratings: [r[B]], points: pb } },
    });
    state.games.push(
      mk(0, al, bo, 11, 6), mk(1, ca, da, 11, 8), mk(2, al, ca, 11, 5),
      mk(3, bo, da, 11, 7), mk(4, al, da, 11, 3), mk(5, ca, bo, 11, 9)
    );
    state.ui.scope = 'current';
    state.ui.format = 'singles';
    save();
    setTab('standings');
    toast('Example loaded: 4 players, 6 singles games. Erase it from Settings when you are done.');
  }

  // ---------------------------------------------------------------- backup

  function backupJSON() {
    const { ui, ...data } = state;
    return JSON.stringify({ app: 'pickle-pae', exportedAt: new Date().toISOString(), ...data }, null, 2);
  }

  function download(text, name) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function exportData(viaShare) {
    const json = backupJSON();
    const name = `pickle-pae-backup-${todayISO()}.json`;
    if (viaShare) {
      try {
        await navigator.share({ files: [new File([json], name, { type: 'text/plain' })], title: 'Pickle PAE backup' });
      } catch (err) {
        if (err && err.name === 'AbortError') return; // user closed the share sheet
        download(json, name);
      }
    } else {
      download(json, name);
    }
    state.backup = { lastExportAt: new Date().toISOString(), changesSinceExport: 0 };
    save();
    render();
    toast(viaShare ? 'Backup shared.' : `Backup downloaded as ${name}`);
  }

  async function readImport(file) {
    try {
      const text = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        throw new Error("That file isn't a valid backup (not JSON).");
      }
      pendingImport = { data: normalize(parsed), fileName: file.name, exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null };
    } catch (err) {
      pendingImport = null;
      toast(err.message || "Couldn't read that file.");
    }
    render();
  }

  function confirmImport() {
    if (cloudReady) return toast('Use the cloud import tool to import a backup safely.');
    if (!pendingImport) return;
    const data = pendingImport.data;
    data.ui = { ...defaultState().ui, tab: 'settings' };
    data.backup = { lastExportAt: pendingImport.exportedAt, changesSinceExport: 0 };
    state = data;
    pendingImport = null;
    save();
    render();
    toast(`Imported ${plural(state.players.length, 'player')} and ${plural(state.games.length, 'game')}.`);
  }

  async function requestPersistence(ask = true) {
    if (!navigator.storage || !navigator.storage.persisted) {
      persistStatus = 'unsupported';
      return;
    }
    try {
      let ok = await navigator.storage.persisted();
      if (!ok && ask && navigator.storage.persist) ok = await navigator.storage.persist();
      persistStatus = ok ? 'persistent' : 'best-effort';
    } catch (_) {
      persistStatus = 'unsupported';
    }
    if (state.ui.tab === 'settings') render();
  }

  // ---------------------------------------------------------------- toast & confirm

  let toastTimer;
  function toast(msg, action) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    if (action) {
      el.querySelector('button').addEventListener('click', () => {
        el.classList.remove('show');
        action.run();
      });
    }
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), action ? 8000 : 3500);
  }

  /** Destructive buttons need two taps within 4 seconds. */
  let armed = null;
  function confirmTap(el, key) {
    if (armed && armed.key === key && Date.now() < armed.until) {
      armed = null;
      return true;
    }
    armed = { key, until: Date.now() + 4000 };
    const label = el.textContent;
    el.textContent = 'Tap again to confirm';
    el.classList.add('armed');
    setTimeout(() => {
      if (el.isConnected && el.classList.contains('armed')) {
        el.textContent = label;
        el.classList.remove('armed');
      }
    }, 4000);
    return false;
  }

  // ---------------------------------------------------------------- render & navigation

  const views = { play: renderPlay, players: renderPlayers, standings: renderStandings, history: renderHistory, settings: renderSettings };

  function renderBanner() {
    const n = state.backup.changesSinceExport;
    if (n < BACKUP_NUDGE_AT || !state.games.length || state.ui.tab === 'settings') return '';
    return `<div class="banner"><span>${plural(n, 'change')} since your last backup.</span><button class="btn small" data-act="export">Back up now</button></div>`;
  }

  function render() {
    const tab = views[state.ui.tab] ? state.ui.tab : 'play';
    document.querySelectorAll('.tabbar button').forEach((b) => {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const cur = currentSession();
    $('#session-label').textContent = cur
      ? `${sessionLabel(cur)} · ${plural(state.games.filter((g) => g.sessionId === cur.id).length, 'game')}`
      : 'Rating-weighted pickleball scoring';
    $('#banner').innerHTML = renderBanner();
    $('#view').innerHTML = views[tab]();
    if (readOnly) {
      // Remove editing controls, including player fields and game actions.
      $('#view').querySelectorAll('[data-act="edit-game"], [data-act="delete-game"], [data-act="delete-player"], [data-act="new-session"], [data-act="delete-session"], [data-act="erase-all"], [data-act="reset-scoring"], [data-act="import-confirm"], [data-act="load-demo"], [data-act="save-game"], [data-act="set-winner"], [data-act="clear-score"], [data-act="scale-step"], [data-act="pick"], [data-act="step"], [data-act="rematch"], [data-act="import-cancel"], [data-act="seg"][data-name="strength"], [data-act="seg"][data-name="target"], [data-act="record-game"], form[data-form="add-player"]').forEach(el => el.remove());
      $('#view').querySelectorAll('[data-field="player-name"], [data-field="player-dupr"], [data-field="player-dupr-doubles"], [data-field="player-active"], [data-field="scale"], [data-field="rank-by"], [data-field="score"], [data-field="win-by-two"]').forEach(el => { el.disabled = true; });
    }
    if (tab === 'play') updatePlayDynamic();
  }

  function setTab(tab) {
    state.ui.tab = tab;
    armed = null;
    save();
    render();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- events

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]') || e.target.closest('.tabbar [data-tab]');
    if (!el) return;
    const act = el.dataset.act || 'tab';
    if (readOnly && !['tab', 'sort', 'select-player', 'show-all', 'show-history', 'export', 'share'].includes(act)) return;
    const d = draft();
    switch (act) {
      case 'tab':
        return setTab(el.dataset.tab);
      case 'pick':
        return tapPlayer(el.dataset.id);
      case 'seg': {
        if (el.dataset.name === 'format') {
          d.format = el.dataset.value;
          if (d.format === 'singles') {
            d.A = d.A.slice(0, 1);
            d.B = d.B.slice(0, 1);
          }
        } else if (el.dataset.name === 'strength') {
          state.settings.scale = Number(el.dataset.value);
        } else if (el.dataset.name === 'target') {
          d.target = Number(el.dataset.value);
        } else if (el.dataset.name === 'viewFormat') {
          state.ui.format = el.dataset.value;
          state.ui.historyPlayer = 'all';
        }
        save();
        return render();
      }
      case 'step': {
        const key = el.dataset.side;
        const next = (Number.isInteger(d[key]) ? d[key] : 0) + Number(el.dataset.delta);
        d[key] = Math.min(99, Math.max(0, next));
        $('#' + key).value = d[key];
        save();
        return updatePlayDynamic();
      }
      case 'rematch': {
        const m = state.ui.lastMatch;
        state.ui.draft = { ...defaultDraft(m.format, m.target, m.winByTwo), A: [...m.A], B: [...m.B] };
        save();
        return render();
      }
      case 'scale-step': {
        const next = Math.round((state.settings.scale + Number(el.dataset.delta)) * 100) / 100;
        state.settings.scale = Math.min(5, Math.max(0.25, next));
        save();
        return render();
      }
      case 'clear-score':
        d.scoreA = 0;
        d.scoreB = 0;
        $('#scoreA').value = 0;
        $('#scoreB').value = 0;
        save();
        return updatePlayDynamic();
      case 'set-winner':
        pickWinner(el.dataset.side);
        $('#scoreA').value = d.scoreA;
        $('#scoreB').value = d.scoreB;
        save();
        return updatePlayDynamic();
      case 'save-game':
        return saveGame();
      case 'cancel-edit':
        state.ui.draft = defaultDraft(d.format, d.target, d.winByTwo);
        return setTab('history');
      case 'sort': {
        const key = el.dataset.key;
        const s = state.ui.sort;
        state.ui.sort = s.key === key ? { key, dir: -s.dir } : { key, dir: Number(el.dataset.default) };
        save();
        return render();
      }
      case 'select-player': {
        state.ui.whyPlayer = el.dataset.id;
        save();
        render();
        const detail = $('#player-detail');
        if (detail) detail.scrollIntoView({ block: 'start' });
        return;
      }
      case 'show-all':
        state.ui.scope = 'all';
        save();
        return render();
      case 'show-history':
        state.ui.historyPlayer = el.dataset.id;
        return setTab('history');
      case 'edit-game':
        return editGame(el.dataset.id);
      case 'delete-game': {
        if (!confirmTap(el, 'game:' + el.dataset.id)) return;
        const removed = gameById(el.dataset.id);
        state.games = state.games.filter((g) => g.id !== el.dataset.id);
        if (d.editingId === el.dataset.id) state.ui.draft = defaultDraft(d.format, d.target, d.winByTwo);
        state.backup.changesSinceExport += 1;
        save();
        render();
        return toast('Game deleted.', {
          label: 'Undo',
          run: () => {
            state.games.push(removed);
            state.backup.changesSinceExport += 1;
            save();
            render();
          },
        });
      }
      case 'delete-player': {
        if (!confirmTap(el, 'player:' + el.dataset.id)) return;
        const name = nameOf(el.dataset.id);
        state.players = state.players.filter((p) => p.id !== el.dataset.id);
        d.A = d.A.filter((x) => x !== el.dataset.id);
        d.B = d.B.filter((x) => x !== el.dataset.id);
        save();
        render();
        return toast(`Deleted ${name}.`);
      }
      case 'delete-session': {
        const id = el.dataset.id;
        const session = sessionById(id);
        if (!session) return;
        // Never cascade-delete historical games or create dangling session references.
        if (state.games.some(g => g.sessionId === id)) {
          return toast('This session contains games. Delete or move its games first.');
        }
        if (!confirmTap(el, 'session:' + id)) return;
        state.sessions = state.sessions.filter(s => s.id !== id);
        if (state.currentSessionId === id) {
          const used = new Set(state.games.map(g => g.sessionId));
          state.currentSessionId = [...state.sessions].reverse().find(s => used.has(s.id))?.id
            || state.sessions[state.sessions.length - 1]?.id || null;
        }
        if (state.ui.scope === id) state.ui.scope = 'current';
        state.backup.changesSinceExport += 1;
        save();
        render();
        return toast('Empty session deleted.');
      }
      case 'new-session':
        startSession();
        save();
        render();
        return toast('New session started. Standings now show this session.');
      case 'export':
        return exportData(false);
      case 'share':
        return exportData(true);
      case 'import-confirm':
        return confirmImport();
      case 'import-cancel':
        pendingImport = null;
        return render();
      case 'reset-scoring':
        state.settings = { ...defaultState().settings };
        save();
        render();
        return toast(`Scoring reset: scale ${PAE.DEFAULT_SCALE}, ranked by total PAE.`);
      case 'persist':
        return requestPersistence(true).then(render);
      case 'load-demo':
        return loadDemo();
      case 'erase-all': {
        if (!confirmTap(el, 'erase')) return;
        const before = state;
        state = defaultState();
        state.ui.tab = 'settings';
        save();
        render();
        return toast('All data erased.', {
          label: 'Undo',
          run: () => {
            state = before;
            save();
            render();
          },
        });
      }
      default:
    }
  });

  // Remember which Standings sections are collapsed ("toggle" doesn't bubble, so capture it).
  document.addEventListener('toggle', (e) => {
    const key = e.target.dataset && e.target.dataset.section;
    if (!key) return;
    state.ui.closed[key] = !e.target.open;
    save();
  }, true);

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (readOnly) return;
    if (el.dataset.field !== 'score') return;
    const key = el.dataset.side;
    const v = el.value.trim();
    draft()[key] = v === '' ? '' : Number(v);
    save();
    updatePlayDynamic();
  });

  document.addEventListener('focusin', (e) => {
    if (e.target.dataset && e.target.dataset.field === 'score') e.target.select();
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    const field = el.dataset.field;
    if (readOnly && !['scope', 'history-player'].includes(field)) return;
    if (!field) return;
    const p = el.dataset.id && playerById(el.dataset.id);
    switch (field) {
      case 'win-by-two':
        draft().winByTwo = el.checked;
        break;
      case 'scope':
        state.ui.scope = el.value;
        break;
      case 'history-player':
        state.ui.historyPlayer = el.value;
        break;
      case 'player-name': {
        const name = el.value.trim();
        if (!p) break;
        if (!name) toast("Name can't be empty.");
        else if (state.players.some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase())) toast(`There's already a player called ${name}.`);
        else p.name = name.slice(0, 40);
        break;
      }
      case 'player-dupr': {
        const v = Math.round(parseFloat(el.value) * 1000) / 1000;
        if (!p) break;
        if (!validDupr(v)) toast('DUPR must be between 2.000 and 8.000.');
        else {
          p.dupr = v;
          toast(`${p.name}'s singles DUPR is now ${fmt(v, 3)}. Saved games keep their old ratings.`);
        }
        break;
      }
      case 'player-dupr-doubles': {
        if (!p) break;
        const raw = el.value.trim();
        const v = Math.round(parseFloat(raw) * 1000) / 1000;
        if (raw === '') {
          p.duprDoubles = null;
          toast(`${p.name} now uses their singles DUPR for doubles.`);
        } else if (!validDupr(v)) toast('Doubles DUPR must be between 2.000 and 8.000, or left blank.');
        else {
          p.duprDoubles = v;
          toast(`${p.name}'s doubles DUPR is now ${fmt(v, 3)}.`);
        }
        break;
      }
      case 'player-active':
        if (p) p.active = el.checked;
        break;
      case 'scale': {
        const v = parseFloat(el.value);
        if (v >= 0.25 && v <= 5) state.settings.scale = Math.round(v * 100) / 100;
        else toast('Scale must be between 0.25 and 5.');
        break;
      }
      case 'rank-by':
        state.settings.rankBy = el.value === 'perGame' ? 'perGame' : 'total';
        break;
      case 'import-file':
        if (el.files && el.files[0]) readImport(el.files[0]);
        return;
      default:
        return;
    }
    save();
    render();
  });

  document.addEventListener('submit', (e) => {
    if (readOnly && e.target.dataset.form === 'add-player') { e.preventDefault(); return; }
    if (e.target.dataset.form === 'add-player') {
      e.preventDefault();
      addPlayer(e.target);
    }
  });

  // ---------------------------------------------------------------- start

  if (DEMO) {
    document.title = 'Pickle PAE (demo)';
    const note = document.createElement('div');
    note.className = 'demo-bar';
    note.innerHTML = 'Demo mode: test data only, kept apart from your real scores. <a href="./">Open the real app</a>';
    $('#banner').before(note);
  }
  render();
  if (loadProblem) toast(loadProblem);
  requestPersistence(state.games.length > 0);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker failed to register', err));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) toast('A new version is ready.', { label: 'Reload', run: () => location.reload() });
    });
  }
})();
