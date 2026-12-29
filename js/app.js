import { THRESHOLDS, appearances, windowGames, hitRate, formatRate, sampleLabel,
  playerRows, teamRows, parseCSV, consistency } from './engine.js';
import { SEED } from './data.js';

const LS_KEY = 'nbaHitRate.imported.v1';
const MARKETS = { pts: 'Pts', fg3m: '3PM', reb: 'Reb', ast: 'Ast' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const empty = msg => `<div class="empty">${esc(msg)}</div>`;
const fmtNum = (v, d = 1) => (v == null || Number.isNaN(v)) ? '—' : (Number.isInteger(v) ? v : Number(v).toFixed(d));

function loadImported() {
  try { const o = JSON.parse(localStorage.getItem(LS_KEY)); return { playerGames: o?.playerGames || [], teamGames: o?.teamGames || [] }; }
  catch { return { playerGames: [], teamGames: [] }; }
}
let imported = loadImported();
const saveImported = () => localStorage.setItem(LS_KEY, JSON.stringify(imported));

function mergeBy(base, extra, keyFn) {
  const m = new Map(); for (const r of base) m.set(keyFn(r), r); for (const r of extra) m.set(keyFn(r), r); return [...m.values()];
}
const pKey = r => `${r.player}|${r.date}`.toLowerCase();
const tKey = r => `${r.team}|${r.date}`.toLowerCase();
function state() {
  return {
    playerGames: mergeBy(SEED?.playerGames || [], imported.playerGames, pKey),
    teamGames: mergeBy(SEED?.teamGames || [], imported.teamGames, tKey),
    slate: SEED?.slate || [],
  };
}

const ui = { tab: 'master', window: 10, search: '', player: '', teamWindow: 'season', cMarket: 'reb', cT: 8, cMin: 10, cWindow: 'season', sMarket: 'reb', sT: 8 };
const TABS = { master: 'Player Master Table', log: 'Game Log', team: 'Team Scoring', slate: "Tonight's Slate", cons: 'Consistency', import: 'Import', dq: 'Data Quality' };
const winSelect = (id, val) => `<select id="${id}">${[[5, 'Last 5'], [10, 'Last 10'], [20, 'Last 20'], ['season', 'Season']]
  .map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const parseWin = v => v === 'season' ? 'season' : Number(v);
const badge = (cls, txt) => `<span class="badge ${cls}">${esc(txt)}</span>`;

function renderTabs() {
  document.getElementById('tabs').innerHTML = Object.entries(TABS)
    .map(([k, l]) => `<button data-tab="${k}" class="${ui.tab === k ? 'active' : ''}">${l}</button>`).join('');
}
document.getElementById('tabs').addEventListener('click', e => { const t = e.target.dataset.tab; if (t) { ui.tab = t; render(); } });

function viewMaster(s) {
  const cols = Object.entries(MARKETS).flatMap(([m, l]) => THRESHOLDS[m].map(t => [`${m}_${t}`, `${l} ${t}+`]));
  let rows = playerRows(s.playerGames, ui.window);
  const q = ui.search.trim().toLowerCase();
  if (q) rows = rows.filter(r => r.player.toLowerCase().includes(q) || (r.team || '').toLowerCase().includes(q));
  const body = rows.length ? `<div class="tablewrap"><table><thead><tr><th>Player</th><th>Team</th><th>GP</th><th>Sample</th>
    ${cols.map(c => `<th>${c[1]}</th>`).join('')}<th>PPG</th><th>3PM</th><th>3P%</th><th>RPG</th><th>APG</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.player)}${r.unverified ? badge('unv', 'Unverified') : ''}</td><td>${esc(r.team)}</td><td class="num">${r.gp}</td>
      <td class="muted">${sampleLabel(r.gp)}</td>${cols.map(([k]) => `<td class="num">${formatRate(r.rates[k] || { hits: 0, n: 0, pct: null })}</td>`).join('')}
      <td class="num">${fmtNum(r.avg?.pts)}</td><td class="num">${fmtNum(r.avg?.fg3m)}</td>
      <td class="num">${r.avg?.fg3pct == null ? '—' : fmtNum(r.avg.fg3pct * (r.avg.fg3pct <= 1 ? 100 : 1)) + '%'}</td>
      <td class="num">${fmtNum(r.avg?.reb)}</td><td class="num">${fmtNum(r.avg?.ast)}</td></tr>`).join('')}</tbody></table></div>`
    : empty(q ? 'No players match the search.' : 'Player data unavailable. Import game logs on the Import tab.');
  return `<div class="controls">${winSelect('win', ui.window)}<input id="search" placeholder="Search player or team" value="${esc(ui.search)}">
    <span class="muted">"—" = no eligible games with that stat recorded. GP counts appearances (DNPs excluded).</span></div>${body}`;
}

function viewLog(s) {
  const players = [...new Set(s.playerGames.map(g => g.player))].sort();
  if (!players.length) return empty('Game log data unavailable. Import player game CSVs on the Import tab.');
  if (!players.includes(ui.player)) ui.player = players[0];
  const games = s.playerGames.filter(g => g.player === ui.player).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const apps = appearances(s.playerGames, ui.player).length;
  return `<div class="controls"><select id="logPlayer">${players.map(p => `<option ${p === ui.player ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
    <span class="muted">${apps} appearance(s) · ${sampleLabel(apps)}</span></div>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Opponent</th><th>H/A</th><th>Min</th><th>Pts</th><th>3PM</th><th>3PA</th><th>Reb</th><th>Ast</th><th>Status / notes</th><th>Source</th></tr></thead><tbody>
    ${games.map(g => `<tr><td>${esc(g.date)}</td><td>${esc(g.opponent) || '—'}</td><td>${esc(g.ha) || '—'}</td><td class="num">${fmtNum(g.minutes)}</td>
      <td class="num">${fmtNum(g.pts)}</td><td class="num">${fmtNum(g.fg3m)}</td><td class="num">${fmtNum(g.fg3a)}</td><td class="num">${fmtNum(g.reb)}</td><td class="num">${fmtNum(g.ast)}</td>
      <td>${g.dnp ? badge('out', 'DNP') : ''}${esc(g.notes)}</td><td class="muted">${esc(g.source)}${g.verified ? '' : badge('unv', 'Unverified')}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function viewTeam(s) {
  const rows = teamRows(s.teamGames, ui.teamWindow);
  const body = rows.length ? `<div class="tablewrap"><table><thead><tr><th>Rank</th><th>Team</th><th>GP</th><th>Sample</th>
    ${THRESHOLDS.team.map(t => `<th>${t}+</th>`).join('')}<th>PPG</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td class="num">${i + 1}</td><td>${esc(r.team)}</td><td class="num">${r.gp}</td><td class="muted">${sampleLabel(r.gp)}</td>
      ${THRESHOLDS.team.map(t => `<td class="num">${formatRate(r.rates[t] || { hits: 0, n: 0, pct: null })}</td>`).join('')}<td class="num">${fmtNum(r.ppg)}</td></tr>`).join('')}
    </tbody></table></div>` : empty('Team scoring data unavailable. Import team game CSVs (final scores) on the Import tab.');
  return `<div class="controls">${winSelect('teamWin', ui.teamWindow)}<span class="muted">Hit rates computed from individual final scores, never inferred from PPG.</span></div>${body}`;
}

function viewSlate(s) {
  if (!s.slate.length) return empty("Tonight's slate data unavailable. No games or availability have been loaded.");
  const m = ui.sMarket, T = ui.sT;
  const mkOpts = Object.entries(MARKETS).map(([k, l]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${l}</option>`).join('');
  const tOpts = THRESHOLDS[m].map(t => `<option ${t === T ? 'selected' : ''}>${t}</option>`).join('');
  return `<div class="controls"><select id="sMarket">${mkOpts}</select><select id="sT">${tOpts}</select>
    <span class="muted">Questionable/doubtful/out players are flagged and must not be treated as confirmed active.</span></div>
    <div class="tablewrap"><table><thead><tr><th>Game</th><th>Player</th><th>Team</th><th>Market</th><th>Threshold</th><th>Last 5</th><th>Last 10</th><th>Season</th><th>Availability</th><th>Notes</th></tr></thead><tbody>
    ${s.slate.map(r => {
      const apps = appearances(s.playerGames, r.player);
      const rate = w => formatRate(hitRate(windowGames(apps, w), m, T));
      const st = r.status || 'unknown', flag = ['questionable', 'doubtful'].includes(st) ? 'flag' : st === 'out' ? 'out' : '';
      return `<tr class="${flag}"><td>${esc(r.game)}</td><td>${esc(r.player)}</td><td>${esc(r.team)}</td><td>${MARKETS[m]}</td><td class="num">${T}+</td>
        <td class="num">${rate(5)}</td><td class="num">${rate(10)}</td><td class="num">${rate('season')}</td><td>${badge(st, st)}</td><td>${esc(r.notes)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function viewCons(s) {
  const m = ui.cMarket; if (!THRESHOLDS[m].includes(ui.cT)) ui.cT = THRESHOLDS[m][0];
  const pool = s.playerGames.filter(g => !g.dnp);
  const players = [...new Set(pool.map(g => g.player))];
  const windowed = players.flatMap(p => windowGames(appearances(s.playerGames, p), ui.cWindow));
  const list = consistency(windowed, m, ui.cT, ui.cMin);
  const body = list.length ? `<div class="tablewrap"><table><thead><tr><th>#</th><th>Player</th><th>${MARKETS[m]} ${ui.cT}+</th><th>Sample</th></tr></thead><tbody>
    ${list.map((r, i) => `<tr><td class="num">${i + 1}</td><td>${esc(r.player)}</td><td class="num">${formatRate(r.rate)}</td><td class="muted">${sampleLabel(r.rate.n)}</td></tr>`).join('')}
    </tbody></table></div>` : empty(`No players have at least ${ui.cMin} eligible games for this market. Data unavailable at this sample size.`);
  return `<div class="controls"><select id="cMarket">${Object.entries(MARKETS).map(([k, l]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="cT">${THRESHOLDS[m].map(t => `<option ${t === ui.cT ? 'selected' : ''}>${t}</option>`).join('')}</select>
    ${winSelect('cWin', ui.cWindow)}<label class="muted">Min sample <input id="cMin" type="number" min="1" value="${ui.cMin}" style="width:70px"></label>
    <span class="muted">All players compared at the same threshold.</span></div>${body}`;
}

let importMsg = '';
function viewImport() {
  return `<div class="card"><div class="controls"><select id="impKind"><option value="player">Player games</option><option value="team">Team games</option></select>
    <input type="file" id="impFile" accept=".csv,text/csv"><button class="btn" id="impBtn">Parse &amp; merge</button>
    <button class="btn danger" id="clearBtn">Clear imported data</button></div>
    <textarea id="impText" placeholder="Paste CSV with header row here (see README for headers)"></textarea>
    <div id="impMsg">${importMsg}</div></div>
    <p class="muted">Stored locally in your browser: ${imported.playerGames.length} player game(s), ${imported.teamGames.length} team game(s). Rows with same player/team + date replace earlier ones.</p>
    <div class="card muted">Player header: <code>player,team,date,opponent,ha,minutes,pts,fg3m,fg3a,reb,ast,dnp,notes,verified,source</code><br>
    Team header: <code>team,date,opponent,ha,pts,oppPts,verified,source</code></div>`;
}
function doImport() {
  const kind = document.getElementById('impKind').value, text = document.getElementById('impText').value;
  if (!text.trim()) { importMsg = '<div class="errors">No CSV text provided.</div>'; return render(); }
  let res; try { res = parseCSV(text, kind); } catch (e) { res = { records: [], errors: [String(e.message || e)] }; }
  const recs = res?.records || [], errs = res?.errors || [];
  if (kind === 'player') imported.playerGames = mergeBy(imported.playerGames, recs, pKey);
  else imported.teamGames = mergeBy(imported.teamGames, recs, tKey);
  saveImported();
  importMsg = `<div class="ok">Imported ${recs.length} ${kind} record(s).</div>` +
    (errs.length ? `<div class="errors">${errs.length} error(s):\n${errs.map(e => esc(typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}</div>` : '');
  render();
}

function viewDQ(s) {
  const unv = s.playerGames.filter(g => !g.verified).length;
  const nullPts = s.playerGames.filter(g => !g.dnp && g.pts == null).length;
  return `<div class="card"><h3>Current dataset</h3><ul>
    <li>${s.playerGames.length} player game rows (${unv} unverified), ${s.teamGames.length} team game rows, ${s.slate.length} slate rows.</li>
    <li>${nullPts} appearance rows have no points recorded; those games are excluded from points denominators.</li></ul></div>
    <div class="card"><h3>Rules</h3><ul>
    <li>Every rate is shown as hits/opportunities (pct). A percentage is never shown alone.</li>
    <li>DNPs and games not appeared in are not appearances. Games with a missing stat are excluded from that stat's denominator.</li>
    <li>Windows show actual sample size: a player with 7 games has a sample of 7, not 10.</li>
    <li>Seed data is a prior rebounds-only snapshot marked <em>Unverified</em>; its dates are ordering placeholders. Replace via import with sourced game logs.</li>
    <li>Team hit rates come only from individual final scores, never from PPG.</li>
    <li>Questionable/doubtful/out players are never treated as confirmed active. Recheck status near tip-off.</li>
    <li>Missing data is shown as unavailable — nothing is estimated or fabricated.</li></ul></div>`;
}

const VIEWS = { master: viewMaster, log: viewLog, team: viewTeam, slate: viewSlate, cons: viewCons, import: viewImport, dq: viewDQ };
function render() {
  renderTabs();
  const v = document.getElementById('view');
  try { v.innerHTML = VIEWS[ui.tab](state()); } catch (e) { v.innerHTML = empty('Data unavailable: ' + e.message); console.error(e); }
}

const view = document.getElementById('view');
view.addEventListener('change', e => {
  const id = e.target.id, val = e.target.value;
  if (id === 'win') ui.window = parseWin(val);
  else if (id === 'logPlayer') ui.player = val;
  else if (id === 'teamWin') ui.teamWindow = parseWin(val);
  else if (id === 'cMarket') { ui.cMarket = val; ui.cT = THRESHOLDS[val][0]; }
  else if (id === 'cT') ui.cT = Number(val);
  else if (id === 'cWin') ui.cWindow = parseWin(val);
  else if (id === 'cMin') ui.cMin = Math.max(1, Number(val) || 1);
  else if (id === 'sMarket') { ui.sMarket = val; ui.sT = THRESHOLDS[val][0]; }
  else if (id === 'sT') ui.sT = Number(val);
  else if (id === 'impFile') {
    const f = e.target.files[0]; if (f) f.text().then(t => { document.getElementById('impText').value = t; });
    return;
  } else return;
  render();
});
view.addEventListener('input', e => {
  if (e.target.id === 'search') {
    ui.search = e.target.value; const pos = e.target.selectionStart; render();
    const s = document.getElementById('search'); s.focus(); s.setSelectionRange(pos, pos);
  }
});
view.addEventListener('click', e => {
  if (e.target.id === 'impBtn') doImport();
  if (e.target.id === 'clearBtn' && confirm('Clear all imported data from this browser?')) {
    imported = { playerGames: [], teamGames: [] }; localStorage.removeItem(LS_KEY); importMsg = '<div class="ok">Imported data cleared.</div>'; render();
  }
});
render();
