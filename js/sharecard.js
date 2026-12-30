import { statValue } from './engine.js';

export function downloadPropShareCard({
  player, team, marketLabel, threshold, direction = 'over',
  l5, l10, season, streak = 0, games = [], stat = 'pts',
}) {
  const w = 1080, h = 600;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  ctx.fillStyle = '#090c12';
  ctx.fillRect(0, 0, w, h);

  // Subtle top accent bar
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, 0, w, 8);

  // Header brand
  ctx.fillStyle = '#f97316';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('BALL UP TOP', 48, 56);
  ctx.fillStyle = '#8f9bb3';
  ctx.font = '18px system-ui, -apple-system, sans-serif';
  ctx.fillText('nba-hit-rate-tracker.netlify.app', 710, 56);

  // Player + Prop
  ctx.fillStyle = '#eef2f7';
  ctx.font = 'bold 46px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${player} (${team || 'NBA'})`, 48, 126);

  const dirTxt = direction === 'under' ? 'Under' : 'Over';
  ctx.fillStyle = '#f97316';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${marketLabel} · ${dirTxt} ${threshold}${streak > 0 ? `  ·  ${streak}G Active Streak` : ''}`, 48, 170);

  // Stat boxes
  const fmt = (r) => (r && r.n ? `${r.hits}/${r.n} (${Math.round(r.pct)}%)` : '—');
  const boxes = [
    ['LAST 5', fmt(l5)],
    ['LAST 10', fmt(l10)],
    ['SEASON', fmt(season)],
  ];
  boxes.forEach(([lbl, val], i) => {
    const bx = 48 + i * 336;
    const by = 200;
    ctx.fillStyle = '#111622';
    ctx.strokeStyle = '#1f2738';
    ctx.lineWidth = 2;
    ctx.fillRect(bx, by, 312, 102);
    ctx.strokeRect(bx, by, 312, 102);

    ctx.fillStyle = '#8f9bb3';
    ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(lbl, bx + 20, by + 34);
    ctx.fillStyle = '#eef2f7';
    ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(val, bx + 20, by + 76);
  });

  // Mini bar chart (up to 10 recent games)
  const pts = games.slice(0, 10).reverse()
    .map((g) => ({ val: statValue(g, stat), opp: g.opponent || g.date.slice(5) }))
    .filter((x) => typeof x.val === 'number' && Number.isFinite(x.val));

  if (pts.length) {
    const cx = 48, cy = 330, cw = w - 96, ch = 185;
    ctx.fillStyle = '#111622';
    ctx.fillRect(cx, cy, cw, ch);
    const maxV = Math.max(threshold * 1.2, ...pts.map((p) => p.val), 1);
    const step = (cw - 40) / pts.length;
    const barW = Math.min(48, step * 0.58);
    const isUnder = direction === 'under';

    // Threshold line
    const tY = cy + ch - 32 - (threshold / maxV) * (ch - 56);
    ctx.strokeStyle = '#f97316';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(cx + 16, tY);
    ctx.lineTo(cx + cw - 16, tY);
    ctx.stroke();
    ctx.setLineDash([]);

    pts.forEach((p, idx) => {
      const bx = cx + 20 + idx * step + (step - barW) / 2;
      const bh = Math.max(4, (p.val / maxV) * (ch - 56));
      const by = cy + ch - 32 - bh;
      const hit = isUnder ? (Number.isInteger(threshold) ? p.val <= threshold : p.val < threshold) : p.val >= threshold;
      ctx.fillStyle = hit ? '#10b981' : '#ef4444';
      ctx.fillRect(bx, by, barW, bh);

      ctx.fillStyle = '#eef2f7';
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(p.val), bx + barW / 2, by - 6);
      ctx.fillStyle = '#8f9bb3';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText(p.opp, bx + barW / 2, cy + ch - 12);
    });
    ctx.textAlign = 'left';
  }

  // Disclaimer footer
  ctx.fillStyle = '#8f9bb3';
  ctx.font = '15px system-ui, -apple-system, sans-serif';
  ctx.fillText('Historical game-log research indicator only — not a prediction or betting advice. Verify status before tip-off.', 48, 566);

  const link = document.createElement('a');
  link.download = `${player.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${stat}-${threshold}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
