import {
  THRESHOLDS, DECADE_SEASONS, appearances, windowGames, hitRate, formatRate, sampleLabel,
  playerRows, teamRows, parseCSV, consistency, filterGames, opponentDefenseRanks,
  currentStreak, heatTier, statValue, filterBySeason, isCrossSeason, per36, hotTrends,
  americanToImpliedProb, noVigProb, edgePct, bestLineAcrossBooks, teammateSplit,
  sgpCorrelation, parseQueryFilter
} from './engine.js';
import { SEED } from './data.js';
import { renderBarChart } from './charts.js';
import { downloadPropShareCard } from './sharecard.js';
import { AuthClient } from './auth.js';
import { NBA_TEAMS } from './teams.js';

const LS_KEY = 'nbaHitRate.imported.v1';
const MARKETS = {
  pts: 'Points', fg3m: '3PM', reb: 'Rebounds', ast: 'Assists',
  stl: 'Steals', blk: 'Blocks', sb: 'Stocks (STL+BLK)', tov: 'Turnovers',
  dd: 'Double-Double', td: 'Triple-Double',
  pra: 'PRA', pr: 'PR', pa: 'PA', ra: 'RA',
};
const SHORT_MARKETS = {
  pts: 'Pts', fg3m: '3PM', reb: 'Reb', ast: 'Ast',
  stl: 'Stl', blk: 'Blk', sb: 'S+B', tov: 'TOV',
  dd: 'DD', td: 'TD',
  pra: 'PRA', pr: 'PR', pa: 'PA', ra: 'RA',
};
const PRO_MARKETS = new Set(['pra', 'pr', 'pa', 'ra', 'sb', 'dd', 'td']);
const PRO_WINDOWS = new Set([10, 20, 'season']);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
const fmtNum = (v, d = 1) => (v == null || Number.isNaN(v)) ? '—' : (Number.isInteger(v) ? v : Number(v).toFixed(d));
const badge = (cls, txt) => `<span class="badge ${cls}">${esc(txt)}</span>`;

function loadImported() {
  try {
    const o = JSON.parse(localStorage.getItem(LS_KEY));
    return { playerGames: o?.playerGames || [], teamGames: o?.teamGames || [] };
  } catch {
    return { playerGames: [], teamGames: [] };
  }
}
let imported = loadImported();
const saveImported = () => localStorage.setItem(LS_KEY, JSON.stringify(imported));

function mergeBy(base, extra, keyFn) {
  const m = new Map();
  for (const r of base) m.set(keyFn(r), r);
  for (const r of extra) m.set(keyFn(r), r);
  return [...m.values()];
}
const pKey = (r) => `${r.player}|${r.date}`.toLowerCase();
const tKey = (r) => `${r.team}|${r.date}`.toLowerCase();

const auth = new AuthClient();
let liveData = { playerGames: [], teamGames: [], slate: [], meta: { provider: 'Unverified Snapshot', isLive: false, lastUpdated: null } };

function state() {
  const basePlayers = liveData.playerGames.length ? liveData.playerGames : (SEED?.playerGames || []);
  const baseTeams = liveData.teamGames.length ? liveData.teamGames : (SEED?.teamGames || []);
  return {
    playerGames: mergeBy(basePlayers, imported.playerGames, pKey),
    teamGames: mergeBy(baseTeams, imported.teamGames, tKey),
    slate: liveData.slate.length ? liveData.slate : (SEED?.slate || []),
    meta: liveData.meta,
  };
}

const ui = {
  tab: 'slate',
  season: 'all',
  window: 5,
  search: '',
  ha: '',
  favOnly: false,
  player: '',
  teamWindow: 'season',
  cMarket: 'pts',
  cT: 20,
  cDir: 'over',
  cMin: 2,
  cWindow: 5,
  sMarket: 'pts',
  sT: 20,
  sDir: 'over',
  sMinPct: 0,
  sHideOut: true,
  sSort: 'l5',
  sSortDir: 'desc',
  nlpQuery: '',
  tWindow: 5,
  tMinPct: 70,
  tMinN: 3,
  slip: [],
  selectedTeam: '',
  rostersCache: {},
  rosterStatus: '',
  modalPlayer: null,
  modalMarket: 'pts',
  modalThreshold: 20,
  modalWindow: 10,
  modalDir: 'over',
  modalMinMin: 0,
  modalRest: '',
  modalTeammate: '',
  modalTeammateMode: 'without',
};

const TABS = {
  slate: "Tonight's Slate",
  ev: '+EV & Edge',
  trends: 'Hot Trends & Slip',
  master: 'Player Master Table',
  team: 'Team Scoring',
  rosters: 'Teams & Rosters',
  cons: 'Consistency',
  log: 'Game Log',
  import: 'Import & Sync',
  dq: 'Data Quality',
};

const winSelect = (id, val) => {
  const pro = auth.isPro();
  return `<select id="${id}">${[[5, 'Last 5'], [10, 'Last 10'], [20, 'Last 20'], ['season', 'Season']]
    .map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}${!pro && PRO_WINDOWS.has(v) ? ' (Pro)' : ''}</option>`).join('')}</select>`;
};
const seasonSelect = (id = 'seasonSel', val = ui.season) => {
  const pro = auth.isPro();
  const opts = [['all', 'All 4 Seasons (2023–27)'], ...DECADE_SEASONS.map((s) => [s, `${s} Season`])];
  return `<select id="${id}">${opts.map(([v, l]) => {
    const locked = !pro && v !== '2026-27';
    return `<option value="${v}" ${v === val ? 'selected' : ''}>${l}${locked ? ' (Pro)' : ''}</option>`;
  }).join('')}</select>`;
};
const parseWin = (v) => (v === 'season' ? 'season' : Number(v));

function enforceProWindow(w) {
  if (!auth.isPro() && PRO_WINDOWS.has(w)) {
    openPricingModal('Extended windows (Last 10, Last 20, Season) are part of Ball Up Top Pro.');
    return false;
  }
  return true;
}

function enforceProMarket(m) {
  if (!auth.isPro() && PRO_MARKETS.has(m)) {
    openPricingModal('Combo markets (PRA, PR, PA, RA) are part of Ball Up Top Pro.');
    return false;
  }
  return true;
}

function heatCell(rate) {
  const tier = heatTier(rate?.pct);
  return `<td class="num heat-${tier}">${formatRate(rate)}</td>`;
}

function renderHeaderStatus() {
  const pill = document.getElementById('freshnessPill');
  const m = liveData.meta;
  if (m.isLive) {
    const dt = m.lastUpdated ? new Date(m.lastUpdated).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Live';
    pill.className = 'pill pill-live';
    pill.textContent = `Live · ${m.provider} (${dt})`;
  } else {
    pill.className = 'pill pill-warn';
    pill.textContent = 'Unverified Snapshot · Connect API or Import CSV';
  }

  const pb = document.getElementById('planBadge');
  const pro = auth.isPro();
  const sharp = auth.isSharp();
  pb.className = pro ? 'pill pill-pro' : 'pill';
  pb.textContent = sharp ? (auth.profile?.plan === 'sharp' ? 'Sharp' : 'Sharp (Demo)') : pro ? 'Pro' : 'Free';

  const dunning = document.getElementById('dunningBanner');
  if (dunning) {
    if (auth.profile?.subscription_status === 'past_due') {
      dunning.classList.remove('hidden');
      dunning.innerHTML = '<strong>Payment Past Due:</strong> Your Pro subscription payment failed. <button class="link-btn" id="dunningPortalBtn" style="color:#fff;margin-left:6px">Update Payment Method</button>';
    } else {
      dunning.classList.add('hidden');
      dunning.innerHTML = '';
    }
  }

  const authBtn = document.getElementById('authBtn');
  authBtn.textContent = auth.user ? (auth.user.email || 'Account') : 'Sign In';

  const upgBtn = document.getElementById('upgradeBtn');
  upgBtn.textContent = pro ? 'Manage Plan' : `Start 7-Day Free Trial · ${auth.config.proPrice || '$1/mo'}`;
}

function initAnalytics() {
  const { plausibleDomain, gaMeasurementId } = auth.config || {};
  if (plausibleDomain && !document.querySelector('script[data-domain]')) {
    const s = document.createElement('script');
    s.defer = true;
    s.dataset.domain = plausibleDomain;
    s.src = 'https://plausible.io/js/script.js';
    document.head.appendChild(s);
  }
  if (gaMeasurementId && !window.gtag) {
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaMeasurementId)}`;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', gaMeasurementId);
  }
}

const FUNNEL_EVENTS = new Set([
  'signup',
  'trial_started',
  'affiliate_click',
  'checkout_started',
  'pricing_opened',
]);

function getAnalyticsSessionId() {
  try {
    const key = 'ballUpTop.sid.v1';
    let sid = sessionStorage.getItem(key);
    if (!sid) {
      sid = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(key, sid);
    }
    return sid;
  } catch {
    return null;
  }
}

function trackEvent(name, props = {}) {
  try {
    if (typeof window.plausible === 'function') window.plausible(name, { props });
    if (typeof window.gtag === 'function') window.gtag('event', name, props);
    if (FUNNEL_EVENTS.has(name) && auth.sb) {
      auth.sb.from('kpi_events').insert({
        event_name: name,
        user_id: auth.user?.id || null,
        session_id: getAnalyticsSessionId(),
        properties: props,
      }).then(() => {}).catch(() => {});
    }
  } catch {
    // Analytics must never break UI
  }
}

function renderTabs() {
  document.getElementById('tabs').innerHTML = Object.entries(TABS)
    .map(([k, l]) => `<button data-tab="${k}" class="${ui.tab === k ? 'active' : ''}">${l}</button>`).join('');
}

function playerButton(name) {
  const isFav = auth.favorites.has(name);
  return `<button class="star-btn ${isFav ? 'fav' : ''}" data-fav="${esc(name)}" title="Toggle watchlist">${isFav ? '★' : '☆'}</button>` +
    `<button class="player-link" data-player="${esc(name)}">${esc(name)}</button>`;
}

function viewSlate(s) {
  const pro = auth.isPro();
  const defRanks = opponentDefenseRanks(s.teamGames);

  const aff = auth.config.affiliates || {};
  const bookLinksHtml = [
    ['DK', 'draftkings', aff.draftkings],
    ['FD', 'fanduel', aff.fanduel],
    ['PP', 'prizepicks', aff.prizepicks],
    ['UD', 'underdog', aff.underdog],
  ].filter(([, , url]) => url).map(([lbl, key, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-affiliate="${esc(key)}" class="badge def" style="text-decoration:none;margin-left:3px">${lbl}</a>`).join('');

  // Group multi-book slate rows by player|market when live odds are present
  let rows = [];
  const usingFallbackBoard = !s.slate.length;
  if (s.slate.length) {
    const grouped = new Map();
    for (const item of s.slate) {
      const m = item.line != null ? item.market : ui.sMarket;
      const key = `${item.player}|${m}`;
      const list = grouped.get(key) || [];
      list.push(item);
      grouped.set(key, list);
    }
    for (const list of grouped.values()) {
      const bestInfo = bestLineAcrossBooks(list, ui.sDir);
      const item = bestInfo?.best || list[0];
      const m = item.line != null ? item.market : ui.sMarket;
      const T = item.line != null ? item.line : ui.sT;
      rows.push({
        ...item,
        effMarket: m,
        effLine: T,
        booksCount: bestInfo?.booksCount || 1,
        lineDiscrepancy: bestInfo?.lineDiscrepancy || 0,
      });
    }
  } else {
    const players = [...new Set(s.playerGames.map((g) => g.player))];
    rows = players.map((p) => {
      const latest = appearances(s.playerGames, p)[0] || s.playerGames.find((g) => g.player === p);
      return {
        game: latest?.opponent ? `${latest.team} vs ${latest.opponent}` : 'No scheduled slate',
        tipOff: '',
        player: p,
        team: latest?.team || '',
        opponent: latest?.opponent || '',
        ha: latest?.ha || '',
        effMarket: ui.sMarket,
        effLine: ui.sT,
        booksCount: 0,
        lineDiscrepancy: 0,
        status: 'available',
        notes: 'No live slate loaded; showing latest player game-log benchmark.',
      };
    });
  }

  const q = ui.search.trim().toLowerCase();
  const seasonPlayerGames = filterBySeason(s.playerGames, ui.season);
  const seasonTeamGames = filterBySeason(s.teamGames, ui.season);
  const defRanksMap = opponentDefenseRanks(seasonTeamGames);
  let enriched = rows.map((r) => {
    let apps = appearances(seasonPlayerGames, r.player);
    if (ui.ha) apps = filterGames(apps, { ha: ui.ha });
    const m = r.effMarket;
    const T = r.effLine;
    const dir = ui.sDir;
    const l5 = hitRate(windowGames(apps, 5), m, T, dir);
    const l10 = pro ? hitRate(windowGames(apps, 10), m, T, dir) : null;
    const l20 = pro ? hitRate(windowGames(apps, 20), m, T, dir) : null;
    const season = pro ? hitRate(apps, m, T, dir) : null;
    const streak = currentStreak(apps, m, T, dir);
    const def = r.opponent ? defRanksMap[r.opponent] : null;
    const cross = ui.season === 'all' && isCrossSeason(apps);

    const oddsVal = dir === 'under' ? r.underOdds : r.overOdds;
    const nv = noVigProb(r.overOdds, r.underOdds);
    const implied = nv ? (dir === 'under' ? nv.under : nv.over) : americanToImpliedProb(oddsVal);
    const refPct = l10?.pct ?? l5.pct;
    const edge = edgePct(refPct, implied);

    return { ...r, l5, l10, l20, season, streak, def, gp: apps.length, cross, oddsVal, implied, edge };
  });

  if (q) enriched = enriched.filter((r) => r.player.toLowerCase().includes(q) || (r.team || '').toLowerCase().includes(q) || (r.game || '').toLowerCase().includes(q));
  if (ui.favOnly) enriched = enriched.filter((r) => auth.favorites.has(r.player));
  if (ui.sHideOut) enriched = enriched.filter((r) => r.status !== 'out');
  if (ui.sMinPct > 0) enriched = enriched.filter((r) => (r.l5.pct ?? -1) >= ui.sMinPct);

  const sortVal = (r) => {
    if (ui.sSort === 'player') return r.player;
    if (ui.sSort === 'l10') return r.l10?.pct ?? -1;
    if (ui.sSort === 'season') return r.season?.pct ?? -1;
    if (ui.sSort === 'streak') return r.streak;
    return r.l5.pct ?? -1;
  };
  enriched.sort((a, b) => {
    const va = sortVal(a), vb = sortVal(b);
    const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
    return ui.sSortDir === 'asc' ? cmp : -cmp;
  });

  const mkOpts = Object.entries(MARKETS).map(([k, l]) => `<option value="${k}" ${k === ui.sMarket ? 'selected' : ''}>${l}${!pro && PRO_MARKETS.has(k) ? ' (Pro)' : ''}</option>`).join('');
  const tOpts = THRESHOLDS[ui.sMarket].map((t) => `<option value="${t}" ${t === ui.sT ? 'selected' : ''}>${t}+</option>`).join('');

  const controls = `
    <div class="controls">
      ${seasonSelect('seasonSel', ui.season)}
      <select id="sMarket">${mkOpts}</select>
      <select id="sT">${tOpts}</select>
      <select id="sDir">
        <option value="over" ${ui.sDir === 'over' ? 'selected' : ''}>Over / &ge;</option>
        <option value="under" ${ui.sDir === 'under' ? 'selected' : ''}>Under / &le;</option>
      </select>
      <select id="haFilter">
        <option value="">All Splits${!pro ? '' : ''}</option>
        <option value="H" ${ui.ha === 'H' ? 'selected' : ''}>Home Only${!pro ? ' (Pro)' : ''}</option>
        <option value="A" ${ui.ha === 'A' ? 'selected' : ''}>Away Only${!pro ? ' (Pro)' : ''}</option>
      </select>
      <select id="sMinPct">
        <option value="0" ${ui.sMinPct === 0 ? 'selected' : ''}>Any L5 %</option>
        <option value="60" ${ui.sMinPct === 60 ? 'selected' : ''}>L5 &ge; 60%</option>
        <option value="80" ${ui.sMinPct === 80 ? 'selected' : ''}>L5 &ge; 80%</option>
      </select>
      <label class="muted"><input type="checkbox" id="favOnly" ${ui.favOnly ? 'checked' : ''}> Watchlist</label>
      <label class="muted"><input type="checkbox" id="sHideOut" ${ui.sHideOut ? 'checked' : ''}> Hide Out</label>
      <input id="search" placeholder="Search player, team, matchup…" value="${esc(ui.search)}">
      <input id="nlpInput" placeholder="Smart screener: e.g. pts 20+ >= 70% home" value="${esc(ui.nlpQuery)}" style="min-width:240px">
      <button class="btn" id="nlpApplyBtn">Apply Filter</button>
    </div>`;

  const banner = usingFallbackBoard
    ? `<div class="card muted">No scheduled games or sportsbook prop lines loaded for today yet. Showing available player game-log benchmarks at your selected threshold.</div>`
    : '';

  if (!enriched.length) {
    return controls + banner + empty("Tonight's slate data unavailable for these filters.");
  }

  return controls + banner + `
    <div class="tablewrap">
      <table>
        <thead>
          <tr>
            <th class="sortable" data-sort="player">Player</th>
            <th>Matchup</th>
            <th>Market / Line</th>
            <th class="sortable" data-sort="l5">Last 5</th>
            <th class="sortable" data-sort="l10">Last 10</th>
            <th>Last 20</th>
            <th class="sortable" data-sort="season">Season</th>
            <th class="sortable" data-sort="streak">Streak</th>
            <th>Implied / Edge</th>
            <th>Books / Status</th>
          </tr>
        </thead>
        <tbody>
          ${enriched.map((r) => {
            const st = r.status || 'available';
            const rowCls = ['questionable', 'doubtful'].includes(st) ? 'flag' : st === 'out' ? 'out' : '';
            const defTxt = r.def ? badge('def', `Def #${r.def.rank}`) : '';
            const proLock = `<span class="pro-lock" data-upgrade="1">Pro</span>`;
            const oddsTxt = r.oddsVal != null ? ` (${r.oddsVal > 0 ? `+${r.oddsVal}` : r.oddsVal})` : '';
            const lineLabel = `${SHORT_MARKETS[r.effMarket] || r.effMarket} ${ui.sDir === 'under' ? 'U' : 'O'} ${r.effLine}${oddsTxt}${r.bookmaker ? ` · ${esc(r.bookmaker)}` : ''}`;
            const impTxt = r.implied != null ? `${(r.implied * 100).toFixed(0)}%` : '—';
            const edgeTxt = r.edge != null ? `${r.edge >= 0 ? '+' : ''}${r.edge.toFixed(1)}%` : '—';
            const edgeCls = r.edge == null ? 'muted' : r.edge >= 5 ? 'heat-hot' : r.edge >= 0 ? 'heat-warm' : 'heat-cold';
            return `
              <tr class="${rowCls}">
                <td>${playerButton(r.player)} <span class="muted">${esc(r.team)}</span>${r.cross ? badge('def', 'Cross-Season') : ''}</td>
                <td>${esc(r.game)} ${r.ha ? `<span class="muted">(${esc(r.ha)})</span>` : ''}${defTxt}</td>
                <td><strong>${lineLabel}</strong>${r.lineDiscrepancy > 0 ? badge('streak', `Δ${r.lineDiscrepancy}`) : ''}</td>
                ${heatCell(r.l5)}
                ${pro ? heatCell(r.l10) : `<td class="num">${proLock}</td>`}
                ${pro ? heatCell(r.l20) : `<td class="num">${proLock}</td>`}
                ${pro ? heatCell(r.season) : `<td class="num">${proLock}</td>`}
                <td class="num">${r.streak > 0 ? badge('streak', `${r.streak}G`) : '—'}</td>
                <td class="num ${edgeCls}">${impTxt} / ${edgeTxt}</td>
                <td>${badge(st, st)} ${bookLinksHtml}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

function viewEV(s) {
  if (!auth.isSharp()) {
    return `<div class="card">
      <h3 style="margin-top:0">+EV &amp; Multi-Book Line Discrepancy Scanner (Sharp Tier)</h3>
      <p class="muted">Compare historical hit rates against no-vig implied probabilities and spot line discrepancies across DraftKings, FanDuel, BetMGM, PrizePicks, and Underdog.</p>
      <button class="btn btn-primary" data-upgrade="1">Start 7-Day Free Trial · Sharp ($2/mo)</button>
    </div>`;
  }
  if (!s.slate.length) {
    return empty('Live multi-book prop odds are required for +EV scanning. Configure ODDS_API_KEY in Netlify or refresh live data during game hours.');
  }
  const grouped = new Map();
  for (const item of s.slate) {
    if (item.line == null) continue;
    const key = `${item.player}|${item.market}`;
    const list = grouped.get(key) || [];
    list.push(item);
    grouped.set(key, list);
  }
  const rows = [];
  for (const list of grouped.values()) {
    for (const dir of ['over', 'under']) {
      const bestInfo = bestLineAcrossBooks(list, dir);
      const b = bestInfo?.best;
      if (!b) continue;
      const apps = appearances(s.playerGames, b.player);
      const l10 = hitRate(windowGames(apps, 10), b.market, b.line, dir);
      const nv = noVigProb(b.overOdds, b.underOdds);
      const oddsVal = dir === 'under' ? b.underOdds : b.overOdds;
      const imp = nv ? (dir === 'under' ? nv.under : nv.over) : americanToImpliedProb(oddsVal);
      const edge = edgePct(l10.pct, imp);
      if (edge == null) continue;
      rows.push({
        player: b.player, game: b.game, market: b.market, dir, line: b.line,
        book: b.bookmaker, oddsVal, l10, imp, edge,
        discrepancy: bestInfo.lineDiscrepancy, booksCount: bestInfo.booksCount,
      });
    }
  }
  rows.sort((a, b) => b.edge - a.edge);
  if (!rows.length) return empty('No props with valid odds + game logs available yet.');

  return `<div class="tablewrap"><table><thead><tr>
    <th>Player</th><th>Matchup</th><th>Prop</th><th>Best Book</th><th>L10 Hit%</th><th>No-Vig Imp%</th><th>Edge%</th><th>Books / Δ</th>
  </tr></thead><tbody>
    ${rows.slice(0, 60).map((r) => `<tr>
      <td>${playerButton(r.player)}</td>
      <td class="muted">${esc(r.game)}</td>
      <td><strong>${SHORT_MARKETS[r.market] || r.market} ${r.dir === 'under' ? 'U' : 'O'} ${r.line}</strong></td>
      <td>${esc(r.book)} (${r.oddsVal > 0 ? `+${r.oddsVal}` : r.oddsVal})</td>
      ${heatCell(r.l10)}
      <td class="num">${(r.imp * 100).toFixed(1)}%</td>
      <td class="num ${r.edge >= 5 ? 'heat-hot' : r.edge >= 0 ? 'heat-warm' : 'heat-cold'}">${r.edge >= 0 ? '+' : ''}${r.edge.toFixed(1)}%</td>
      <td class="num muted">${r.booksCount} books · Δ${r.discrepancy}</td>
    </tr>`).join('')}
  </tbody></table></div>`;
}

function viewMaster(s) {
  const pro = auth.isPro();
  const visibleMarkets = pro ? Object.keys(SHORT_MARKETS) : ['pts', 'fg3m', 'reb', 'ast', 'stl', 'blk', 'tov'];
  const cols = visibleMarkets.flatMap((m) => THRESHOLDS[m].map((t) => [`${m}_${t}`, `${SHORT_MARKETS[m]} ${t}+`]));
  const filters = ui.ha ? { ha: ui.ha } : null;
  const seasonGames = filterBySeason(s.playerGames, ui.season);
  let rows = playerRows(seasonGames, ui.window, filters);
  const q = ui.search.trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.player.toLowerCase().includes(q) || (r.team || '').toLowerCase().includes(q));
  if (ui.favOnly) rows = rows.filter((r) => auth.favorites.has(r.player));

  const body = rows.length ? `
    <div class="tablewrap"><table><thead><tr>
      <th>Player</th><th>Team</th><th>GP</th><th>Sample</th>
      ${cols.map((c) => `<th>${c[1]}</th>`).join('')}
      <th>PPG</th><th>3PM</th><th>3P%</th><th>RPG</th><th>APG</th>${pro ? '<th>PRA</th>' : ''}
    </tr></thead><tbody>
      ${rows.map((r) => `<tr>
        <td>${playerButton(r.player)}${r.unverified ? badge('unv', 'Unverified') : ''}</td>
        <td>${esc(r.team)}</td>
        <td class="num">${r.gp}</td>
        <td class="muted">${sampleLabel(r.gp)}</td>
        ${cols.map(([k]) => heatCell(r.rates[k] || { hits: 0, n: 0, pct: null })).join('')}
        <td class="num">${fmtNum(r.avg?.pts)}</td>
        <td class="num">${fmtNum(r.avg?.fg3m)}</td>
        <td class="num">${r.avg?.fg3pct == null ? '—' : fmtNum(r.avg.fg3pct * (r.avg.fg3pct <= 1 ? 100 : 1)) + '%'}</td>
        <td class="num">${fmtNum(r.avg?.reb)}</td>
        <td class="num">${fmtNum(r.avg?.ast)}</td>
        ${pro ? `<td class="num">${fmtNum(r.avg?.pra)}</td>` : ''}
      </tr>`).join('')}
    </tbody></table></div>`
    : empty(q ? 'No players match the search.' : 'Player data unavailable. Import game logs on the Import & Sync tab.');

  return `
    <div class="controls">
      ${seasonSelect('seasonSel', ui.season)}
      ${winSelect('win', ui.window)}
      <select id="haFilter">
        <option value="">All Games</option>
        <option value="H" ${ui.ha === 'H' ? 'selected' : ''}>Home Only${!pro ? ' (Pro)' : ''}</option>
        <option value="A" ${ui.ha === 'A' ? 'selected' : ''}>Away Only${!pro ? ' (Pro)' : ''}</option>
      </select>
      <label class="muted"><input type="checkbox" id="favOnly" ${ui.favOnly ? 'checked' : ''}> Watchlist</label>
      <input id="search" placeholder="Search player or team" value="${esc(ui.search)}">
      <span class="muted">Click any player name for interactive charts &amp; splits.</span>
    </div>${body}`;
}

function viewTeam(s) {
  const rows = teamRows(filterBySeason(s.teamGames, ui.season), ui.teamWindow);
  const body = rows.length ? `
    <div class="tablewrap"><table><thead><tr>
      <th>Rank</th><th>Team</th><th>GP</th><th>Sample</th>
      ${THRESHOLDS.team.map((t) => `<th>${t}+</th>`).join('')}
      <th>PPG</th><th>Opp PPG</th><th>Def Rank</th><th>Std Dev</th><th>Consistency</th>
    </tr></thead><tbody>
      ${rows.map((r, i) => `<tr>
        <td class="num">${i + 1}</td>
        <td><strong>${esc(r.team)}</strong></td>
        <td class="num">${r.gp}</td>
        <td class="muted">${sampleLabel(r.gp)}</td>
        ${THRESHOLDS.team.map((t) => heatCell(r.rates[t] || { hits: 0, n: 0, pct: null })).join('')}
        <td class="num">${fmtNum(r.ppg)}</td>
        <td class="num">${fmtNum(r.oppPpg)}</td>
        <td class="num">${r.defRank ? `#${r.defRank}` : '—'}</td>
        <td class="num">${fmtNum(r.ptsStdDev)}</td>
        <td class="num">${r.consistencyRank ? `#${r.consistencyRank}` : '—'}</td>
      </tr>`).join('')}
    </tbody></table></div>`
    : empty('Team scoring data unavailable. Refresh Live Data or import team game CSVs.');

  return `<div class="controls">${seasonSelect('seasonSel', ui.season)}${winSelect('teamWin', ui.teamWindow)}<span class="muted">Hit rates computed from individual final scores, never inferred from PPG. Def Rank #1 = lowest Opp PPG. Consistency #1 = lowest scoring Std Dev.</span></div>${body}`;
}

function viewTrends(s) {
  const seasonGames = filterBySeason(s.playerGames, ui.season);
  const trends = hotTrends(seasonGames, {
    window: ui.tWindow,
    minPct: ui.tMinPct,
    minN: ui.tMinN,
  }).slice(0, 60);

  const corr = ui.slip.length >= 2 ? sgpCorrelation(seasonGames, ui.slip) : null;
  const corrHtml = corr && corr.sharedGames > 0
    ? `<div class="muted" style="margin-bottom:8px"><strong>Same-Game Correlation (${corr.sharedGames} shared games):</strong> Both hit in <strong>${corr.bothHit}/${corr.sharedGames} (${corr.combinedPct.toFixed(1)}%)</strong> · Independent expectation: ${corr.independentPct.toFixed(1)}% · Lift: <strong>${corr.correlationLift >= 0 ? '+' : ''}${corr.correlationLift.toFixed(1)}%</strong></div>`
    : (ui.slip.length >= 2 ? '<div class="muted" style="margin-bottom:8px">No shared game dates across all pinned legs to compute empirical correlation.</div>' : '');

  const slipHtml = ui.slip.length ? `
    <div class="card">
      <div class="header-top" style="margin-bottom:8px">
        <strong>Multi-Leg Research Slip (${ui.slip.length})</strong>
        <button class="btn danger" id="clearSlipBtn">Clear Slip</button>
      </div>
      ${corrHtml}
      <div class="muted" style="margin-bottom:8px">Historical hit rates for each pinned leg — research indicator only, not betting advice or parlay odds.</div>
      <div class="tablewrap"><table><thead><tr>
        <th>Player</th><th>Prop</th><th>Last 5</th><th>Last 10</th><th>Season</th><th></th>
      </tr></thead><tbody>
        ${ui.slip.map((leg, idx) => {
          const apps = appearances(seasonGames, leg.player);
          const dir = leg.direction || 'over';
          const l5 = hitRate(windowGames(apps, 5), leg.market, leg.threshold, dir);
          const l10 = hitRate(windowGames(apps, 10), leg.market, leg.threshold, dir);
          const sea = hitRate(apps, leg.market, leg.threshold, dir);
          return `<tr>
            <td>${playerButton(leg.player)}</td>
            <td><strong>${SHORT_MARKETS[leg.market] || leg.market} ${dir === 'under' ? 'U' : 'O'} ${leg.threshold}</strong></td>
            ${heatCell(l5)}${heatCell(l10)}${heatCell(sea)}
            <td><button class="btn" data-rm-slip="${idx}">Remove</button></td>
          </tr>`;
        }).join('')}
      </tbody></table></div>
    </div>` : `<div class="card muted">Pin any trend below to build a side-by-side Multi-Leg Research Slip &amp; check empirical correlation.</div>`;

  const body = trends.length ? `
    <div class="tablewrap"><table><thead><tr>
      <th>Player</th><th>Team</th><th>Prop</th><th>Hit Rate</th><th>Sample</th><th>Streak</th><th>Slip</th>
    </tr></thead><tbody>
      ${trends.map((t) => {
        const pinned = ui.slip.some((x) => x.player === t.player && x.market === t.market && x.threshold === t.threshold);
        return `<tr>
          <td>${playerButton(t.player)}</td>
          <td>${esc(t.team)}</td>
          <td><strong>${SHORT_MARKETS[t.market] || t.market} ${t.threshold}+</strong></td>
          ${heatCell(t.rate)}
          <td class="muted">${sampleLabel(t.rate.n)}</td>
          <td class="num">${t.streak > 0 ? badge('streak', `${t.streak}G`) : '—'}</td>
          <td><button class="btn" data-pin-player="${esc(t.player)}" data-pin-market="${esc(t.market)}" data-pin-t="${t.threshold}" ${pinned ? 'disabled' : ''}>${pinned ? 'Pinned' : '+ Pin'}</button></td>
        </tr>`;
      }).join('')}
    </tbody></table></div>` : empty(`No trends match >= ${ui.tMinPct}% with min ${ui.tMinN} games.`);

  return `
    <div class="controls">
      ${seasonSelect('seasonSel', ui.season)}
      ${winSelect('tWin', ui.tWindow)}
      <select id="tMinPct">
        <option value="60" ${ui.tMinPct === 60 ? 'selected' : ''}>Hit Rate &ge; 60%</option>
        <option value="70" ${ui.tMinPct === 70 ? 'selected' : ''}>Hit Rate &ge; 70%</option>
        <option value="80" ${ui.tMinPct === 80 ? 'selected' : ''}>Hit Rate &ge; 80%</option>
        <option value="100" ${ui.tMinPct === 100 ? 'selected' : ''}>100% Only</option>
      </select>
      <label class="muted">Min games <input id="tMinN" type="number" min="1" value="${ui.tMinN}" style="width:64px"></label>
    </div>
    ${slipHtml}
    ${body}`;
}

function viewCons(s) {
  const pro = auth.isPro();
  const m = ui.cMarket;
  if (!THRESHOLDS[m].includes(ui.cT)) ui.cT = THRESHOLDS[m][0];
  const seasonGames = filterBySeason(s.playerGames, ui.season);
  const pool = seasonGames.filter((g) => !g.dnp);
  const players = [...new Set(pool.map((g) => g.player))];
  const windowed = players.flatMap((p) => windowGames(appearances(seasonGames, p), ui.cWindow));
  const list = consistency(windowed, m, ui.cT, ui.cMin, ui.cDir);

  const maxSample = players.reduce((mx, p) => Math.max(mx, appearances(seasonGames, p).length), 0);
  const body = list.length ? `
    <div class="tablewrap"><table><thead><tr><th>#</th><th>Player</th><th>${SHORT_MARKETS[m]} ${ui.cDir === 'under' ? '≤' : '≥'} ${ui.cT}</th><th>Sample</th></tr></thead><tbody>
      ${list.map((r, i) => `<tr>
        <td class="num">${i + 1}</td>
        <td>${playerButton(r.player)}</td>
        ${heatCell(r.rate)}
        <td class="muted">${sampleLabel(r.rate.n)}</td>
      </tr>`).join('')}
    </tbody></table></div>`
    : empty(`No players have at least ${ui.cMin} eligible games for this market (max loaded per player: ${maxSample}). Lower Min sample or click Refresh Live Data.`);

  return `
    <div class="controls">
      ${seasonSelect('seasonSel', ui.season)}
      <select id="cMarket">${Object.entries(MARKETS).map(([k, l]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${l}${!pro && PRO_MARKETS.has(k) ? ' (Pro)' : ''}</option>`).join('')}</select>
      <select id="cT">${THRESHOLDS[m].map((t) => `<option ${t === ui.cT ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select id="cDir">
        <option value="over" ${ui.cDir === 'over' ? 'selected' : ''}>Over / &ge;</option>
        <option value="under" ${ui.cDir === 'under' ? 'selected' : ''}>Under / &le;</option>
      </select>
      ${winSelect('cWin', ui.cWindow)}
      <label class="muted">Min sample <input id="cMin" type="number" min="1" value="${ui.cMin}" style="width:70px"></label>
      <button class="btn" id="refreshLiveBtn">Refresh Live Data</button>
    </div>${body}`;
}

function viewLog(s) {
  const players = [...new Set(s.playerGames.map((g) => g.player))].sort();
  if (!players.length) return empty('Game log data unavailable. Import player game CSVs on the Import & Sync tab.');
  if (!players.includes(ui.player)) ui.player = players[0];
  const games = s.playerGames.filter((g) => g.player === ui.player).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const apps = appearances(s.playerGames, ui.player).length;
  return `
    <div class="controls">
      <select id="logPlayer">${players.map((p) => `<option ${p === ui.player ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      <span class="muted">${apps} appearance(s) · ${sampleLabel(apps)}</span>
      <button class="btn" data-player="${esc(ui.player)}">Open Chart &amp; Splits</button>
    </div>
    <div class="tablewrap"><table><thead><tr>
      <th>Date</th><th>Opponent</th><th>H/A</th><th>Min</th><th>Pts</th><th>3PM</th><th>3PA</th><th>Reb</th><th>Ast</th><th>Stl</th><th>Blk</th><th>TOV</th><th>PRA</th><th>Status / notes</th><th>Source</th>
    </tr></thead><tbody>
      ${games.map((g) => `<tr>
        <td>${esc(g.date)}</td>
        <td>${esc(g.opponent) || '—'}</td>
        <td>${esc(g.ha) || '—'}</td>
        <td class="num">${fmtNum(g.minutes)}</td>
        <td class="num">${fmtNum(g.pts)}</td>
        <td class="num">${fmtNum(g.fg3m)}</td>
        <td class="num">${fmtNum(g.fg3a)}</td>
        <td class="num">${fmtNum(g.reb)}</td>
        <td class="num">${fmtNum(g.ast)}</td>
        <td class="num">${fmtNum(g.stl)}</td>
        <td class="num">${fmtNum(g.blk)}</td>
        <td class="num">${fmtNum(g.tov)}</td>
        <td class="num">${fmtNum(statValue(g, 'pra'))}</td>
        <td>${g.dnp ? badge('out', 'DNP') : ''}${esc(g.notes)}</td>
        <td class="muted">${esc(g.source)}${g.verified ? '' : badge('unv', 'Unverified')}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
}

let importMsg = '';
function viewImport() {
  return `
    <div class="card">
      <div class="controls">
        <button class="btn btn-primary" id="refreshLiveBtn">Refresh Live NBA Data</button>
        <span class="muted">Fetches latest completed box scores &amp; today's slate via <code>/api/data</code>. Historical season backfills run server-side via <code>SYNC_SECRET</code>.</span>
      </div>
    </div>
    <div class="card">
      <div class="controls">
        <select id="impKind"><option value="player">Player games</option><option value="team">Team games</option></select>
        <input type="file" id="impFile" accept=".csv,text/csv">
        <button class="btn" id="impBtn">Parse &amp; merge</button>
        <button class="btn danger" id="clearBtn">Clear imported data</button>
      </div>
      <textarea id="impText" placeholder="Paste CSV with header row here (see README for headers)"></textarea>
      <div id="impMsg">${importMsg}</div>
    </div>
    <p class="muted">Stored locally in your browser: ${imported.playerGames.length} player game(s), ${imported.teamGames.length} team game(s). Rows with same player/team + date replace earlier ones.</p>
    <div class="card muted">
      Player header: <code>player,team,date,opponent,ha,minutes,pts,fg3m,fg3a,reb,ast,stl,blk,tov,dnp,notes,verified,source,season</code><br>
      Team header: <code>team,date,opponent,ha,pts,oppPts,verified,source,season</code>
    </div>`;
}

function doImport() {
  const kind = document.getElementById('impKind').value;
  const text = document.getElementById('impText').value;
  if (!text.trim()) {
    importMsg = '<div class="errors">No CSV text provided.</div>';
    return render();
  }
  let res;
  try { res = parseCSV(text, kind); } catch (e) { res = { records: [], errors: [String(e.message || e)] }; }
  const recs = res?.records || [], errs = res?.errors || [];
  if (kind === 'player') imported.playerGames = mergeBy(imported.playerGames, recs, pKey);
  else imported.teamGames = mergeBy(imported.teamGames, recs, tKey);
  saveImported();
  importMsg = `<div class="ok">Imported ${recs.length} ${kind} record(s).</div>` +
    (errs.length ? `<div class="errors">${errs.length} error(s):\n${errs.map((e) => esc(typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}</div>` : '');
  render();
}

function viewDQ(s) {
  const unv = s.playerGames.filter((g) => !g.verified).length;
  const nullPts = s.playerGames.filter((g) => !g.dnp && g.pts == null).length;
  return `
    <div class="card"><h3>Current dataset</h3><ul>
      <li>Provider: <strong>${esc(s.meta.provider)}</strong> (${s.meta.isLive ? 'Live feed' : 'Unverified fallback'})</li>
      <li>${s.playerGames.length} player game rows (${unv} unverified), ${s.teamGames.length} team game rows, ${s.slate.length} slate rows.</li>
      <li>${nullPts} appearance rows have no points recorded; those games are excluded from points denominators.</li>
    </ul></div>
    <div class="card"><h3>External Research References</h3><ul>
      <li><a href="https://dknetwork.draftkings.com/nba-player-prop-trends-tracker-free-parlay-builder-betting-tool/" target="_blank" rel="noopener noreferrer" data-affiliate="draftkings_trends" style="color:var(--acc)">DraftKings NBA Player Prop Trends Tracker</a> — external prop trend cross-check</li>
      <li><a href="https://www.teamrankings.com/nba/ranking/consistency-by-other" target="_blank" rel="noopener noreferrer" style="color:var(--acc)">TeamRankings NBA Consistency Rankings</a> — external team variance reference</li>
      <li><a href="https://databallr.com/" target="_blank" rel="noopener noreferrer" style="color:var(--acc)">Databallr</a> — external NBA splits &amp; advanced player profiles</li>
    </ul></div>
    <div class="card"><h3>Data integrity rules</h3><ul>
      <li>Every rate is shown as hits/opportunities (pct). A percentage is never shown alone.</li>
      <li>DNPs and games not appeared in are not appearances. Combo stats (PRA/PR/PA/RA) require all component stats to be present.</li>
      <li>Windows show actual sample size: a player with 7 games has a sample of 7, not 10.</li>
      <li>Team hit rates come only from individual final scores, never from PPG.</li>
      <li>Questionable/doubtful/out players are never treated as confirmed active. Recheck status near tip-off.</li>
      <li>Missing data is shown as unavailable — nothing is estimated or fabricated.</li>
    </ul></div>`;
}

// Modals
function showModal(title, html) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalRoot').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalRoot').classList.add('hidden');
  ui.modalPlayer = null;
}

function renderPlayerModal() {
  const s = state();
  const player = ui.modalPlayer;
  if (!player) return;
  const rawApps = appearances(s.playerGames, player);
  const latest = rawApps[0];
  const team = latest?.team || '';
  const teammates = [...new Set(s.playerGames.filter((g) => g.team === team && g.player !== player).map((g) => g.player))].sort();

  let workingApps = rawApps;
  if (ui.modalTeammate && teammates.includes(ui.modalTeammate)) {
    const sp = teammateSplit(s.playerGames, player, ui.modalTeammate);
    workingApps = ui.modalTeammateMode === 'with' ? sp.withGames : sp.withoutGames;
  }
  if (ui.modalMinMin > 0 || ui.modalRest) {
    workingApps = filterGames(workingApps, { minMinutes: ui.modalMinMin || undefined, restFilter: ui.modalRest || undefined });
  }

  const wList = windowGames(workingApps, ui.modalWindow);
  const m = ui.modalMarket, T = ui.modalThreshold, dir = ui.modalDir;
  const overall = hitRate(wList, m, T, dir);
  const l5 = hitRate(windowGames(workingApps, 5), m, T, dir);
  const l10 = hitRate(windowGames(workingApps, 10), m, T, dir);
  const sea = hitRate(workingApps, m, T, dir);
  const home = hitRate(filterGames(workingApps, { ha: 'H' }), m, T, dir);
  const away = hitRate(filterGames(workingApps, { ha: 'A' }), m, T, dir);
  const streak = currentStreak(workingApps, m, T, dir);
  const opp = latest?.opponent;
  const h2h = opp ? hitRate(filterGames(workingApps, { opponent: opp }), m, T, dir) : null;
  const isFav = auth.favorites.has(player);
  const minVals = wList.map((g) => g.minutes).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const avgMin = minVals.length ? minVals.reduce((a, b) => a + b, 0) / minVals.length : null;
  const p36Pts = per36(wList, 'pts');
  const p36Reb = per36(wList, 'reb');
  const p36Ast = per36(wList, 'ast');
  const defRanks = opponentDefenseRanks(s.teamGames);
  const oppDef = opp ? defRanks[opp] : null;

  const briefParts = [
    `Hit in ${formatRate(overall)} in selected sample (${sampleLabel(overall.n)})`,
    streak > 0 ? `active ${streak}G streak` : null,
    oppDef ? `last opponent ${opp} ranks #${oppDef.rank} in Opp PPG (${fmtNum(oppDef.oppPpg)})` : null,
    ui.modalTeammate ? `${ui.modalTeammateMode === 'with' ? 'with' : 'without'} ${ui.modalTeammate}` : null,
  ].filter(Boolean);

  const html = `
    <div class="controls">
      <select id="mMarket">${Object.entries(MARKETS).map(([k, l]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="muted">Line <input id="mThresh" type="number" step="0.5" value="${T}" style="width:80px"></label>
      <select id="mDir">
        <option value="over" ${dir === 'over' ? 'selected' : ''}>Over / &ge;</option>
        <option value="under" ${dir === 'under' ? 'selected' : ''}>Under / &le;</option>
      </select>
      <select id="mWin">${[[5, 'Last 5'], [10, 'Last 10'], [20, 'Last 20'], ['season', 'Season']]
        .map(([v, l]) => `<option value="${v}" ${String(v) === String(ui.modalWindow) ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select id="mMinMin">
        <option value="0" ${ui.modalMinMin === 0 ? 'selected' : ''}>All Min</option>
        <option value="24" ${ui.modalMinMin === 24 ? 'selected' : ''}>Min 24+</option>
        <option value="28" ${ui.modalMinMin === 28 ? 'selected' : ''}>Min 28+</option>
        <option value="32" ${ui.modalMinMin === 32 ? 'selected' : ''}>Min 32+</option>
      </select>
      <select id="mRest">
        <option value="" ${ui.modalRest === '' ? 'selected' : ''}>All Rest</option>
        <option value="b2b" ${ui.modalRest === 'b2b' ? 'selected' : ''}>B2B (0d rest)</option>
        <option value="rested" ${ui.modalRest === 'rested' ? 'selected' : ''}>Rested (2+d)</option>
      </select>
      ${teammates.length ? `
        <select id="mTeammate">
          <option value="">All Teammate Statuses</option>
          ${teammates.map((tm) => `<option value="${esc(tm)}" ${ui.modalTeammate === tm ? 'selected' : ''}>${esc(tm)}</option>`).join('')}
        </select>
        ${ui.modalTeammate ? `<select id="mTeammateMode">
          <option value="without" ${ui.modalTeammateMode === 'without' ? 'selected' : ''}>Without Teammate (DNP)</option>
          <option value="with" ${ui.modalTeammateMode === 'with' ? 'selected' : ''}>With Teammate</option>
        </select>` : ''}
      ` : ''}
      <button class="btn" id="mFavBtn">${isFav ? '★ Saved' : '☆ Watchlist'}</button>
      <button class="btn btn-primary" id="mShareCardBtn">Export Share Card (PNG)</button>
    </div>

    <div class="card muted" style="margin-bottom:12px">
      <strong style="color:var(--text)">Matchup Brief:</strong> ${esc(briefParts.join(' · '))}.
    </div>

    <div class="grid-cards">
      <div class="stat-box"><div class="lbl">Window Hit Rate</div><div class="val">${formatRate(overall)}</div></div>
      <div class="stat-box"><div class="lbl">Home Split (Sample)</div><div class="val">${formatRate(home)}</div></div>
      <div class="stat-box"><div class="lbl">Away Split (Sample)</div><div class="val">${formatRate(away)}</div></div>
      <div class="stat-box"><div class="lbl">Active Streak</div><div class="val">${streak}G</div></div>
      ${opp ? `<div class="stat-box"><div class="lbl">H2H vs ${esc(opp)}</div><div class="val">${formatRate(h2h)}</div></div>` : ''}
      <div class="stat-box"><div class="lbl">Avg Min (Window)</div><div class="val">${fmtNum(avgMin)}</div></div>
      <div class="stat-box"><div class="lbl">Per-36 (P / R / A)</div><div class="val">${fmtNum(p36Pts)} / ${fmtNum(p36Reb)} / ${fmtNum(p36Ast)}</div></div>
    </div>

    ${renderBarChart(wList, m, T, dir)}

    <div class="tablewrap"><table><thead><tr>
      <th>Date</th><th>Opp</th><th>H/A</th><th>Min</th><th>Pts</th><th>Reb</th><th>Ast</th><th>3PM</th><th>Stl</th><th>Blk</th><th>TOV</th><th>PRA</th>
    </tr></thead><tbody>
      ${wList.map((g) => `<tr>
        <td>${esc(g.date)}</td><td>${esc(g.opponent) || '—'}</td><td>${esc(g.ha) || '—'}</td>
        <td class="num">${fmtNum(g.minutes)}</td><td class="num">${fmtNum(g.pts)}</td>
        <td class="num">${fmtNum(g.reb)}</td><td class="num">${fmtNum(g.ast)}</td>
        <td class="num">${fmtNum(g.fg3m)}</td><td class="num">${fmtNum(g.stl)}</td>
        <td class="num">${fmtNum(g.blk)}</td><td class="num">${fmtNum(g.tov)}</td>
        <td class="num">${fmtNum(statValue(g, 'pra'))}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
  showModal(`${player} (${team || 'NBA'}) — Research Profile`, html);
  ui._lastSharePayload = {
    player, team, marketLabel: MARKETS[m] || m, threshold: T, direction: dir,
    l5, l10, season: sea, streak, games: wList, stat: m,
  };
}

function openPricingModal(reason = '') {
  trackEvent('pricing_opened', { reason: reason || 'header' });
  const pro = auth.isPro();
  const sharp = auth.isSharp();
  const stripeReady = auth.config.stripeEnabled;
  const pr = auth.config.pricing || { proMonthly: '$1/mo', proAnnual: '$10/season', sharpMonthly: '$2/mo', trialDays: 7 };
  showModal('Ball Up Top — Plans & Pricing (7-Day Free Trial)', `
    ${reason ? `<div class="disclaimer">${esc(reason)}</div>` : ''}
    <div class="pricing-grid">
      <div class="tier-card">
        <h3>Free</h3>
        <div class="tier-price">$0</div>
        <ul>
          <li>Last 5 games hit-rate window</li>
          <li>Core markets (Pts, 3PM, Reb, Ast)</li>
          <li>Game logs &amp; Team Scoring</li>
          <li>CSV import &amp; local watchlist</li>
        </ul>
        <button class="btn" id="closePricingBtn">Current Free Tier</button>
      </div>
      <div class="tier-card featured">
        <h3>Pro</h3>
        <div class="tier-price">${esc(pr.proMonthly)} <span class="muted" style="font-size:13px">or ${esc(pr.proAnnual)}</span></div>
        <ul>
          <li>${pr.trialDays}-day free trial included</li>
          <li>All windows (L5, L10, L20, Season)</li>
          <li>Combo markets (PRA, PR, PA, RA, S+B, DD/TD)</li>
          <li>Teammate On/Off injury splits &amp; H2H</li>
          <li>Cloud-synced watchlist &amp; full slate</li>
        </ul>
        ${stripeReady
          ? `<div class="controls">
               <button class="btn btn-primary" data-checkout-tier="pro">${pro ? 'Manage Billing' : 'Start 7-Day Trial ($1/mo)'}</button>
               <button class="btn" data-checkout-tier="pro_annual">Annual (${esc(pr.proAnnual)})</button>
             </div>`
          : `<button class="btn btn-primary" id="demoProBtn">${pro ? 'Disable Demo Preview' : 'Enable Demo Pro / Sharp Preview'}</button>
             <p class="muted" style="margin-top:8px">Stripe keys not configured yet — toggle Demo Preview to test Pro &amp; Sharp features.</p>`}
      </div>
      <div class="tier-card featured">
        <h3>Sharp +EV</h3>
        <div class="tier-price">${esc(pr.sharpMonthly)}</div>
        <ul>
          <li>Everything in Pro + ${pr.trialDays}-day trial</li>
          <li>Real-time +EV &amp; No-Vig Edge Scanner</li>
          <li>Multi-book line discrepancy alerts</li>
          <li>Correlated SGP &amp; Pick'em Slip math</li>
          <li>1-click branded PNG Share Cards</li>
        </ul>
        ${stripeReady
          ? `<button class="btn btn-primary" data-checkout-tier="sharp">${sharp ? 'Manage Sharp Plan' : 'Start 7-Day Trial ($2/mo)'}</button>`
          : `<button class="btn" id="demoProBtn2">${sharp ? 'Sharp Preview Active' : 'Enable Demo Preview'}</button>`}
      </div>
    </div>`);
}

function openAuthModal() {
  if (auth.user) {
    showModal('Account', `
      <div class="card">
        <p>Signed in as <strong>${esc(auth.user.email)}</strong></p>
        <p>Plan: <strong>${auth.isPro() ? 'Pro' : 'Free'}</strong></p>
        <div class="controls">
          ${auth.profile?.stripe_customer_id ? '<button class="btn" id="portalBtn">Manage Subscription</button>' : ''}
          <button class="btn danger" id="signOutBtn">Sign Out</button>
        </div>
      </div>`);
    return;
  }
  const sbReady = Boolean(auth.sb);
  showModal('Sign In / Create Account', `
    ${!sbReady ? '<div class="disclaimer">Supabase Auth is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Netlify to enable cloud accounts.</div>' : ''}
    <div class="card">
      <div class="controls">
        <input id="authEmail" type="email" placeholder="Email" style="min-width:220px">
        <input id="authPass" type="password" placeholder="Password" style="min-width:180px">
      </div>
      <div class="controls">
        <button class="btn btn-primary" id="doSignIn" ${!sbReady ? 'disabled' : ''}>Sign In</button>
        <button class="btn" id="doSignUp" ${!sbReady ? 'disabled' : ''}>Create Account</button>
        <button class="link-btn" id="forgotPassBtn" ${!sbReady ? 'disabled' : ''}>Forgot password?</button>
      </div>
      <div id="authMsg" class="muted"></div>
    </div>`);
}

function openSetPasswordModal() {
  showModal('Set New Password', `
    <div class="card">
      <p class="muted">Enter your new password below to complete recovery.</p>
      <div class="controls">
        <input id="newPassInput" type="password" placeholder="New password (min 6 chars)" style="min-width:220px">
        <button class="btn btn-primary" id="saveNewPassBtn">Save Password</button>
      </div>
      <div id="newPassMsg" class="muted"></div>
    </div>`);
}

const LEGAL_COPY = {
  privacy: ['Privacy Policy', '<p>Ball Up Top stores your saved watchlists and account preferences securely. Imported CSV game logs remain in your browser localStorage unless uploaded to your own database. We do not sell personal user data.</p>'],
  terms: ['Terms of Service', '<p>Ball Up Top is a historical sports statistics research tool. All hit rates are calculated strictly from recorded game logs. Subscriptions renew monthly and can be canceled anytime via the billing portal.</p>'],
  responsible: ['Responsible Gambling', '<p>Ball Up Top provides historical statistical research, not betting advice or picks. Never wager more than you can afford to lose. If you or someone you know has a gambling problem, call <strong>1-800-GAMBLER</strong> or visit <a href="https://www.ncpgambling.org" target="_blank" rel="noopener">ncpgambling.org</a>.</p>'],
  disclaimer: ['Research Disclaimer', '<p>Historical hit rates are research indicators, not guarantees or predictions of future performance. Always verify player active/injury status and official starting lineups close to tip-off.</p>'],
};

function viewRosters(s) {
  if (ui.selectedTeam) {
    const team = NBA_TEAMS.find((t) => t.abbr === ui.selectedTeam);
    if (!team) { ui.selectedTeam = ''; return viewRosters(s); }
    const apiRoster = ui.rostersCache[team.abbr] || [];
    const loggedPlayers = [...new Set(s.playerGames.filter((g) => g.team === team.abbr).map((g) => g.player))];
    const byName = new Map();
    for (const p of apiRoster) byName.set(p.name, p);
    for (const name of loggedPlayers) {
      if (!byName.has(name)) byName.set(name, { name, jersey: '', pos: '', height: '', weight: '', experience: '' });
    }
    const roster = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    const tRow = teamRows(filterBySeason(s.teamGames, ui.season), 'season').find((r) => r.team === team.abbr);

    const rosterTable = roster.length ? `
      <div class="tablewrap"><table><thead><tr>
        <th>Player</th><th>#</th><th>Pos</th><th>Height</th><th>Weight</th><th>Exp</th><th>L5 Pts</th><th>L5 Reb</th><th>L5 Ast</th>
      </tr></thead><tbody>
        ${roster.map((p) => {
          const apps = appearances(s.playerGames, p.name).slice(0, 5);
          const avg = (k) => {
            const vals = apps.map((g) => g[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
            return vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '—';
          };
          return `<tr>
            <td>${playerButton(p.name)}</td>
            <td class="num">${esc(p.jersey) || '—'}</td>
            <td>${esc(p.pos) || '—'}</td>
            <td>${esc(p.height) || '—'}</td>
            <td>${esc(p.weight) || '—'}</td>
            <td class="muted">${esc(p.experience) || '—'}</td>
            <td class="num">${avg('pts')}</td>
            <td class="num">${avg('reb')}</td>
            <td class="num">${avg('ast')}</td>
          </tr>`;
        }).join('')}
      </tbody></table></div>` : empty(`Roster for ${team.name} not loaded yet. Click "Load Live Roster" above.`);

    return `
      <div class="controls">
        <button class="btn" id="backTeamsBtn">&larr; All 30 NBA Teams</button>
        <button class="btn btn-primary" id="loadTeamRosterBtn" data-team="${esc(team.abbr)}">Load Live Roster</button>
        ${ui.rosterStatus ? `<span class="muted">${esc(ui.rosterStatus)}</span>` : ''}
      </div>
      <div class="card">
        <h2 style="margin:0 0 4px">${esc(team.name)} (${esc(team.abbr)})</h2>
        <div class="muted">${esc(team.conf)}ern Conference · ${esc(team.div)} Division</div>
        ${tRow ? `<div class="grid-cards" style="margin-top:12px">
          <div class="stat-box"><div class="lbl">GP</div><div class="val">${tRow.gp}</div></div>
          <div class="stat-box"><div class="lbl">PPG</div><div class="val">${fmtNum(tRow.ppg)}</div></div>
          <div class="stat-box"><div class="lbl">Opp PPG</div><div class="val">${fmtNum(tRow.oppPpg)}</div></div>
          <div class="stat-box"><div class="lbl">Def Rank</div><div class="val">${tRow.defRank ? `#${tRow.defRank}` : '—'}</div></div>
        </div>` : ''}
      </div>
      ${rosterTable}`;
  }

  const east = NBA_TEAMS.filter((t) => t.conf === 'East');
  const west = NBA_TEAMS.filter((t) => t.conf === 'West');
  const renderConf = (label, list) => `
    <div class="card">
      <h3 style="margin-top:0">${label}ern Conference (15)</h3>
      <div class="grid-cards">
        ${list.map((t) => {
          const count = (ui.rostersCache[t.abbr]?.length) || [...new Set(s.playerGames.filter((g) => g.team === t.abbr).map((g) => g.player))].length;
          return `<button class="stat-box" style="text-align:left;cursor:pointer;color:var(--text)" data-open-team="${esc(t.abbr)}">
            <div class="lbl">${esc(t.div)} · ${esc(t.abbr)}</div>
            <div style="font-weight:700;font-size:15px;margin-top:2px">${esc(t.name)}</div>
            <div class="muted" style="margin-top:4px">${count ? `${count} player(s)` : 'Click to view team page'}</div>
          </button>`;
        }).join('')}
      </div>
    </div>`;

  return `
    <div class="controls">
      <span class="muted">Select any of the 30 NBA teams to open its dedicated team page &amp; roster.</span>
    </div>
    ${renderConf('East', east)}
    ${renderConf('West', west)}`;
}

const VIEWS = { slate: viewSlate, ev: viewEV, trends: viewTrends, master: viewMaster, team: viewTeam, rosters: viewRosters, cons: viewCons, log: viewLog, import: viewImport, dq: viewDQ };

function render() {
  renderHeaderStatus();
  renderTabs();
  const v = document.getElementById('view');
  try {
    v.innerHTML = VIEWS[ui.tab](state());
  } catch (e) {
    v.innerHTML = empty('Data unavailable: ' + e.message);
    console.error(e);
  }
}

async function fetchLiveData() {
  try {
    const url = `/api/data?season=${encodeURIComponent(ui.season || 'all')}`;
    const res = await fetch(url, { headers: auth.getAuthHeaders() });
    if (res.ok) {
      const json = await res.json();
      if (json && (json.playerGames || json.teamGames || json.slate)) {
        liveData = json;
      }
    }
  } catch {
    // Offline or plain python3 http.server — keep SEED fallback cleanly
  }
  render();
}

// Event delegation
document.getElementById('tabs').addEventListener('click', (e) => {
  const t = e.target.dataset.tab;
  if (t) { ui.tab = t; trackEvent('tab_view', { tab: t }); render(); }
});
document.getElementById('dunningBanner')?.addEventListener('click', async (e) => {
  if (e.target.id === 'dunningPortalBtn') {
    try { await auth.openPortal(); } catch (err) { alert(err.message); }
  }
});
document.getElementById('authBtn').addEventListener('click', openAuthModal);
document.getElementById('upgradeBtn').addEventListener('click', () => openPricingModal());
document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('modalRoot').addEventListener('click', (e) => {
  if (e.target.id === 'modalRoot') closeModal();
});
document.querySelector('.footer-links').addEventListener('click', (e) => {
  const k = e.target.dataset.legal;
  if (k && LEGAL_COPY[k]) showModal(LEGAL_COPY[k][0], `<div class="card">${LEGAL_COPY[k][1]}</div>`);
});

const view = document.getElementById('view');
view.addEventListener('change', (e) => {
  const id = e.target.id, val = e.target.value;
  if (id === 'seasonSel') {
    if (!auth.isPro() && val !== '2026-27') {
      openPricingModal('2020s Decade & historical season filters are part of Ball Up Top Pro.');
      return render();
    }
    ui.season = val;
    fetchLiveData();
    return;
  }
  if (id === 'win') { const w = parseWin(val); if (!enforceProWindow(w)) return render(); ui.window = w; }
  else if (id === 'haFilter') { if (val && !auth.isPro()) { openPricingModal('Home/Away splits are part of Ball Up Top Pro.'); return render(); } ui.ha = val; }
  else if (id === 'favOnly') ui.favOnly = e.target.checked;
  else if (id === 'sHideOut') ui.sHideOut = e.target.checked;
  else if (id === 'sMarket') { if (!enforceProMarket(val)) return render(); ui.sMarket = val; ui.sT = THRESHOLDS[val][0]; }
  else if (id === 'sT') ui.sT = Number(val);
  else if (id === 'sDir') ui.sDir = val;
  else if (id === 'sMinPct') ui.sMinPct = Number(val);
  else if (id === 'logPlayer') ui.player = val;
  else if (id === 'teamWin') { const w = parseWin(val); if (!enforceProWindow(w)) return render(); ui.teamWindow = w; }
  else if (id === 'tWin') { const w = parseWin(val); if (!enforceProWindow(w)) return render(); ui.tWindow = w; }
  else if (id === 'tMinPct') ui.tMinPct = Number(val);
  else if (id === 'tMinN') ui.tMinN = Math.max(1, Number(val) || 1);
  else if (id === 'cMarket') { if (!enforceProMarket(val)) return render(); ui.cMarket = val; ui.cT = THRESHOLDS[val][0]; }
  else if (id === 'cT') ui.cT = Number(val);
  else if (id === 'cDir') ui.cDir = val;
  else if (id === 'cWin') { const w = parseWin(val); if (!enforceProWindow(w)) return render(); ui.cWindow = w; }
  else if (id === 'cMin') ui.cMin = Math.max(1, Number(val) || 1);
  else if (id === 'impFile') {
    const f = e.target.files[0];
    if (f) f.text().then((t) => { document.getElementById('impText').value = t; });
    return;
  } else return;
  render();
});

view.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const s = document.getElementById('search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  }
});

view.addEventListener('click', async (e) => {
  const pBtn = e.target.closest('[data-player]');
  if (pBtn) {
    ui.modalPlayer = pBtn.dataset.player;
    ui.modalMarket = ui.tab === 'slate' ? ui.sMarket : 'pts';
    ui.modalThreshold = ui.tab === 'slate' ? ui.sT : THRESHOLDS[ui.modalMarket][0];
    trackEvent('player_profile_open', { player: ui.modalPlayer });
    renderPlayerModal();
    return;
  }
  const fBtn = e.target.closest('[data-fav]');
  if (fBtn) {
    await auth.toggleFavorite(fBtn.dataset.fav);
    render();
    return;
  }
  const sortTh = e.target.closest('[data-sort]');
  if (sortTh) {
    const k = sortTh.dataset.sort;
    if (ui.sSort === k) ui.sSortDir = ui.sSortDir === 'desc' ? 'asc' : 'desc';
    else { ui.sSort = k; ui.sSortDir = 'desc'; }
    render();
    return;
  }
  if (e.target.closest('[data-upgrade]')) { openPricingModal(); return; }
  const pinBtn = e.target.closest('[data-pin-player]');
  if (pinBtn) {
    ui.slip.push({
      player: pinBtn.dataset.pinPlayer,
      market: pinBtn.dataset.pinMarket,
      threshold: Number(pinBtn.dataset.pinT),
    });
    render();
    return;
  }
  const rmBtn = e.target.closest('[data-rm-slip]');
  if (rmBtn) {
    ui.slip.splice(Number(rmBtn.dataset.rmSlip), 1);
    render();
    return;
  }
  if (e.target.id === 'clearSlipBtn') { ui.slip = []; render(); return; }
  const openTeam = e.target.closest('[data-open-team]');
  if (openTeam) {
    ui.selectedTeam = openTeam.dataset.openTeam;
    ui.rosterStatus = ui.rostersCache[ui.selectedTeam] ? '' : 'Loading live roster…';
    render();
    if (!ui.rostersCache[ui.selectedTeam]) {
      fetch(`/api/rosters?team=${encodeURIComponent(ui.selectedTeam)}`)
        .then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then((j) => {
          const list = j?.rosters?.[ui.selectedTeam];
          if (Array.isArray(list) && list.length) {
            ui.rostersCache[ui.selectedTeam] = list;
            ui.rosterStatus = `Loaded ${list.length} players.`;
          } else {
            ui.rosterStatus = j?.error ? `Roster error: ${j.error}` : 'No roster returned from live feed.';
          }
          render();
        }).catch((err) => {
          ui.rosterStatus = `Roster fetch failed: ${err.message}`;
          render();
        });
    }
    return;
  }
  if (e.target.id === 'backTeamsBtn') { ui.selectedTeam = ''; ui.rosterStatus = ''; render(); return; }
  if (e.target.id === 'loadTeamRosterBtn') {
    const abbr = e.target.dataset.team;
    ui.rosterStatus = `Loading live roster for ${abbr}…`;
    render();
    try {
      const res = await fetch(`/api/rosters?team=${encodeURIComponent(abbr)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const list = json?.rosters?.[abbr];
      if (Array.isArray(list) && list.length) {
        ui.rostersCache[abbr] = list;
        ui.rosterStatus = `Loaded ${list.length} players.`;
      } else {
        ui.rosterStatus = json?.error ? `Roster error: ${json.error}` : 'No roster returned from live feed.';
      }
    } catch (err) {
      ui.rosterStatus = `Roster fetch failed: ${err.message}`;
    }
    render();
    return;
  }
  if (e.target.id === 'nlpApplyBtn') {
    ui.nlpQuery = document.getElementById('nlpInput')?.value || '';
    const parsed = parseQueryFilter(ui.nlpQuery);
    if (parsed) {
      if (parsed.market && enforceProMarket(parsed.market)) ui.sMarket = parsed.market;
      if (parsed.threshold != null) ui.sT = parsed.threshold;
      if (parsed.direction) ui.sDir = parsed.direction;
      if (parsed.minPct != null) ui.sMinPct = parsed.minPct;
      if (parsed.ha && auth.isPro()) ui.ha = parsed.ha;
    }
    render();
    return;
  }
  if (e.target.id === 'impBtn') doImport();
  if (e.target.id === 'refreshLiveBtn') { await fetchLiveData(); }
  if (e.target.id === 'clearBtn' && confirm('Clear all imported data from this browser?')) {
    imported = { playerGames: [], teamGames: [] };
    localStorage.removeItem(LS_KEY);
    importMsg = '<div class="ok">Imported data cleared.</div>';
    render();
  }
});

const modalBody = document.getElementById('modalBody');
modalBody.addEventListener('change', (e) => {
  if (!ui.modalPlayer) return;
  if (e.target.id === 'mMarket') { ui.modalMarket = e.target.value; ui.modalThreshold = THRESHOLDS[ui.modalMarket][0]; }
  else if (e.target.id === 'mThresh') ui.modalThreshold = Number(e.target.value) || 0;
  else if (e.target.id === 'mDir') ui.modalDir = e.target.value;
  else if (e.target.id === 'mWin') ui.modalWindow = parseWin(e.target.value);
  else if (e.target.id === 'mMinMin') ui.modalMinMin = Number(e.target.value) || 0;
  else if (e.target.id === 'mRest') ui.modalRest = e.target.value;
  else if (e.target.id === 'mTeammate') ui.modalTeammate = e.target.value;
  else if (e.target.id === 'mTeammateMode') ui.modalTeammateMode = e.target.value;
  else return;
  renderPlayerModal();
});

modalBody.addEventListener('click', async (e) => {
  if (e.target.id === 'mFavBtn' && ui.modalPlayer) {
    await auth.toggleFavorite(ui.modalPlayer);
    renderPlayerModal();
    render();
  } else if (e.target.id === 'closePricingBtn') {
    closeModal();
  } else if (e.target.id === 'mShareCardBtn' && ui._lastSharePayload) {
    trackEvent('share_card_exported', { player: ui.modalPlayer });
    downloadPropShareCard(ui._lastSharePayload);
  } else if (e.target.id === 'demoProBtn' || e.target.id === 'demoProBtn2') {
    auth.setDemoPro(!auth.isPro());
    closeModal();
    render();
  } else if (e.target.closest('[data-affiliate]')) {
    const affEl = e.target.closest('[data-affiliate]');
    trackEvent('affiliate_click', {
      sportsbook: affEl.dataset.affiliate,
      url: affEl.href || '',
      tab: ui.tab,
    });
  } else if (e.target.closest('[data-checkout-tier]')) {
    const tier = e.target.closest('[data-checkout-tier]').dataset.checkoutTier;
    trackEvent('checkout_started', { tier });
    try {
      if (auth.isPro() && auth.profile?.stripe_customer_id) await auth.openPortal();
      else await auth.startCheckout(tier);
    } catch (err) {
      alert(err.message);
    }
  } else if (e.target.id === 'portalBtn') {
    try { await auth.openPortal(); } catch (err) { alert(err.message); }
  } else if (e.target.id === 'signOutBtn') {
    await auth.signOut();
    closeModal();
    await fetchLiveData();
  } else if (e.target.id === 'forgotPassBtn') {
    const email = document.getElementById('authEmail').value.trim();
    const msg = document.getElementById('authMsg');
    if (!email) { msg.textContent = 'Enter your email address first.'; msg.className = 'errors'; return; }
    try {
      await auth.resetPassword(email);
      msg.textContent = 'Password reset email sent. Check your inbox.';
      msg.className = 'ok';
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'errors';
    }
  } else if (e.target.id === 'saveNewPassBtn') {
    const pass = document.getElementById('newPassInput').value;
    const msg = document.getElementById('newPassMsg');
    try {
      await auth.updatePassword(pass);
      closeModal();
      render();
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'errors';
    }
  } else if (e.target.id === 'doSignIn' || e.target.id === 'doSignUp') {
    const email = document.getElementById('authEmail').value.trim();
    const pass = document.getElementById('authPass').value;
    const msg = document.getElementById('authMsg');
    try {
      if (e.target.id === 'doSignIn') await auth.signIn(email, pass);
      else {
        await auth.signUp(email, pass);
        trackEvent('signup', { method: 'email' });
      }
      closeModal();
      await fetchLiveData();
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'errors';
    }
  }
});

// Init
auth.onPasswordRecovery = openSetPasswordModal;
render();
auth.init().then(() => {
  initAnalytics();
  const params = new URLSearchParams(window.location.search);
  if (params.get('checkout') === 'success') {
    trackEvent('trial_started', {
      source: 'stripe_checkout',
      trial_days: auth.config?.pricing?.trialDays || 7,
    });
    params.delete('checkout');
    const qs = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
  }
  return fetchLiveData();
});
