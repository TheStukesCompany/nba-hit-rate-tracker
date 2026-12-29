// Seed: ONLY the Nov 2, 2026 rebound snapshot from the master project doc.
// Rebounds only; all other stats null. Dates are synthetic descending order
// (newest first) because the source did not provide game dates.
const SNAPSHOT = [
  ["Domantas Sabonis", "SAC", [14, 15, 14, 15, 19, 18]],
  ["Karl-Anthony Towns", "NYK", [12, 13, 20, 14, 10, 12]],
  ["Rudy Gobert", "MIN", [13, 4, 20, 13, 9, 15]],
  ["Giannis Antetokounmpo", "MIA", [18, 18, 14, 6, 12, 6]],
  ["Victor Wembanyama", "SAS", [7, 14, 10, 7, 13, 13]],
  ["Cameron Boozer", "MEM", [9, 12, 7, 11, 13, 11]],
  ["Walker Kessler", "LAL", [15, 13, 9, 8, 7, 8, 9]],
  ["Nikola Jokić", "DEN", [7, 13, 7, 15, 7]],
  ["Moussa Diabaté", "CHA", [8, 12, 9, 17, 5, 8, 8]],
  ["Joel Embiid", "PHI", [7, 11, 11, 7, 11]],
];

function syntheticDate(i) {
  const d = new Date(Date.UTC(2026, 10, 2 - i));
  return d.toISOString().slice(0, 10);
}

export const SEED = {
  playerGames: SNAPSHOT.flatMap(([player, team, rebs]) =>
    rebs.map((reb, i) => ({
      player, team, date: syntheticDate(i), opponent: "", ha: "",
      minutes: null, pts: null, fg3m: null, fg3a: null, reb, ast: null,
      dnp: false,
      notes: "Synthetic date (order only); source gave no dates. Recheck before use.",
      verified: false, source: "Prior snapshot – unverified",
    }))
  ),
  teamGames: [],
  slate: [],
};
