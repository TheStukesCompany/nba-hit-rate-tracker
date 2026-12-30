const ESPN_TEAMS_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams";

const ESPN_ABBR_MAP = {
  GS: "GSW",
  NO: "NOP",
  NY: "NYK",
  SA: "SAS",
  UTAH: "UTA",
  WSH: "WAS",
};

export function normalizeAbbr(abbr) {
  const up = String(abbr || "").trim().toUpperCase();
  return ESPN_ABBR_MAP[up] || up;
}

export function parseEspnRoster(rJson) {
  const players = [];
  for (const entry of rJson?.athletes || []) {
    const items = Array.isArray(entry?.items) ? entry.items : [entry];
    for (const ath of items) {
      const name = ath?.displayName || ath?.fullName || "";
      if (!name) continue;
      players.push({
        name,
        jersey: ath.jersey || "",
        pos: ath.position?.abbreviation || "",
        height: ath.displayHeight || "",
        weight: ath.displayWeight || "",
        experience: ath.experience?.years != null ? `${ath.experience.years} yr` : "",
        status: ath.status?.type || "",
      });
    }
  }
  return players;
}

export default async (req) => {
  const url = req?.url ? new URL(req.url) : null;
  const teamFilter = normalizeAbbr(url?.searchParams.get("team") || "");

  try {
    const res = await fetch(ESPN_TEAMS_URL);
    if (!res.ok) {
      return new Response(JSON.stringify({ teams: [], rosters: {}, error: `ESPN teams HTTP ${res.status}` }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
      });
    }
    const json = await res.json();
    const rawTeams = json.sports?.[0]?.leagues?.[0]?.teams || [];
    const teams = rawTeams.map((entry) => {
      const t = entry.team || {};
      return {
        id: t.id,
        abbr: normalizeAbbr(t.abbreviation),
        name: t.displayName,
        logo: t.logos?.[0]?.href || "",
      };
    });

    const targets = teamFilter
      ? teams.filter((t) => t.abbr === teamFilter)
      : teams;

    const rosters = {};
    await Promise.all(
      targets.map(async (t) => {
        try {
          const rRes = await fetch(`${ESPN_TEAMS_URL}/${encodeURIComponent(t.id)}/roster`);
          if (!rRes.ok) return;
          const rJson = await rRes.json();
          rosters[t.abbr] = parseEspnRoster(rJson);
        } catch {
          // Leave team empty if individual roster request fails
        }
      })
    );

    return new Response(JSON.stringify({ teams, rosters, fetchedAt: new Date().toISOString() }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=1800" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ teams: [], rosters: {}, error: err.message }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
};
