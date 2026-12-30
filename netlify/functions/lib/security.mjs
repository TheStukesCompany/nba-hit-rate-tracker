const RATE_BUCKETS = new Map();
const COMBO_MARKETS = new Set(["pra", "pr", "pa", "ra", "sb", "dd", "td"]);

export function getClientIp(req) {
  if (!req || !req.headers) return "unknown";
  const nfIp = req.headers.get("x-nf-client-connection-ip");
  if (nfIp) return nfIp.trim();
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return "unknown";
}

export function checkRateLimit(ip, { limit = 60, windowMs = 60000, now = Date.now() } = {}) {
  const key = ip || "unknown";
  let hits = RATE_BUCKETS.get(key) || [];
  hits = hits.filter((ts) => now - ts < windowMs);

  if (hits.length >= limit) {
    const oldest = hits[0];
    const retryAfter = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    RATE_BUCKETS.set(key, hits);
    return { allowed: false, remaining: 0, retryAfter };
  }

  hits.push(now);
  RATE_BUCKETS.set(key, hits);
  return { allowed: true, remaining: Math.max(0, limit - hits.length), retryAfter: 0 };
}

export function resetRateLimits() {
  RATE_BUCKETS.clear();
}

export async function resolveUserTier(req, sb) {
  const fallback = { userId: null, plan: "free", subscriptionStatus: "inactive" };
  if (!req || !sb) return fallback;
  const authHeader = req.headers?.get("authorization") || req.headers?.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return fallback;
  const token = authHeader.slice(7).trim();
  if (!token) return fallback;

  try {
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return fallback;
    const userId = data.user.id;
    const { data: profile } = await sb
      .from("profiles")
      .select("plan, subscription_status")
      .eq("id", userId)
      .maybeSingle();

    return {
      userId,
      plan: profile?.plan === "pro" ? "pro" : "free",
      subscriptionStatus: profile?.subscription_status || "inactive",
    };
  } catch {
    return fallback;
  }
}

export function enforceFreeTierPayload({ playerGames = [], teamGames = [], slate = [] }) {
  const byPlayer = new Map();
  const sortedPlayers = [...playerGames].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const g of sortedPlayers) {
    const list = byPlayer.get(g.player) || [];
    if (list.length < 5) {
      list.push(g);
      byPlayer.set(g.player, list);
    }
  }
  const cappedPlayers = [...byPlayer.values()].flat();
  const cappedSlate = slate
    .filter((s) => !COMBO_MARKETS.has(String(s.market || "").toLowerCase()))
    .slice(0, 15);

  return {
    playerGames: cappedPlayers,
    teamGames,
    slate: cappedSlate,
    truncated: true,
  };
}
