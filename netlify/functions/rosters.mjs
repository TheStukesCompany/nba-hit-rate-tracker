const ESPN_TEAMS_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams";

export default async (req) => {
  const url = req?.url ? new URL(req.url) : null;
  const teamFilter = (url?.searchParams.get("team") || "").trim().toUpperCase();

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
        abbr: t.abbreviation,
        name: t.displayName,
        logo: t.logos?.[0]?.href || "",
      };
    });

    const targets = teamFilter
      ? teams.filter((t) => String(t.abbr || "").toUpperCase() === teamFilter)
      : teams;

    const rosters = {};
    await Promise.all(
      targets.map(async (t) => {
        try {
          const rRes = await fetch(`${ESPN_TEAMS_URL}/${encodeURIComponent(t.id)}/roster`);
          if (!rRes.ok) return;
          const rJson = await rRes.json();
          const players = [];
          for (const grp of rJson.athletes || []) {
            for (const ath of grp.items || []) {
              players.push({
                name: ath.displayName || ath.fullName || "",
                jersey: ath.jersey || "",
                pos: ath.position?.abbreviation || "",
                height: ath.displayHeight || "",
                weight: ath.displayWeight || "",
                experience: ath.experience?.years != null ? `${ath.experience.years} yr` : "",
              });
            }
          }
          rosters[t.abbr] = players;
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
