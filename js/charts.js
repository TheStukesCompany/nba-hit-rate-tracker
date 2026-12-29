import { statValue } from './engine.js';

export function renderBarChart(games, stat, threshold, direction = 'over') {
  const ordered = games.slice().reverse(); // oldest -> newest left-to-right
  const points = ordered
    .map((g) => ({ g, val: statValue(g, stat) }))
    .filter((x) => typeof x.val === 'number' && Number.isFinite(x.val));

  if (!points.length) {
    return '<div class="empty">No numeric game logs available to chart for this market.</div>';
  }

  const maxVal = Math.max(threshold * 1.15, ...points.map((p) => p.val), 1);
  const w = Math.max(540, points.length * 42 + 60);
  const h = 210;
  const padL = 36, padR = 18, padT = 20, padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const step = plotW / points.length;
  const barW = Math.min(28, Math.max(12, step * 0.62));

  const yFor = (v) => padT + plotH - (v / maxVal) * plotH;
  const tY = yFor(threshold);
  const isUnder = direction === 'under';

  const bars = points.map((p, i) => {
    const x = padL + i * step + (step - barW) / 2;
    const y = yFor(p.val);
    const barH = Math.max(2, padT + plotH - y);
    const hit = isUnder ? (Number.isInteger(threshold) ? p.val <= threshold : p.val < threshold) : p.val >= threshold;
    const fill = hit ? '#10b981' : '#ef4444';
    const opp = p.g.opponent || p.g.date.slice(5);
    const title = `${p.g.date} ${p.g.ha || ''} ${p.g.opponent || ''}: ${p.val}`;
    return `
      <g>
        <title>${title}</title>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${fill}" opacity="0.88"/>
        <text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - 4).toFixed(1)}" text-anchor="middle" fill="#eef2f7" font-size="11" font-weight="600">${p.val}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${h - 22}" text-anchor="middle" fill="#8f9bb3" font-size="10">${opp}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${h - 9}" text-anchor="middle" fill="#64748b" font-size="9">${p.g.date.slice(5)}</text>
      </g>`;
  }).join('');

  return `
    <div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Game-by-game bar chart">
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#263147" stroke-width="1"/>
        <line x1="${padL}" y1="${tY.toFixed(1)}" x2="${w - padR}" y2="${tY.toFixed(1)}" stroke="#f97316" stroke-width="1.5" stroke-dasharray="5 4"/>
        <text x="${padL - 5}" y="${(tY + 3).toFixed(1)}" text-anchor="end" fill="#f97316" font-size="10" font-weight="700">${threshold}</text>
        ${bars}
      </svg>
    </div>`;
}
