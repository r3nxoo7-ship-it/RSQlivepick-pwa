// Women's football is left out everywhere (live board, fixtures, watch list, scanner):
// the filters and confidence model were built on men's games only.

/** Bzzoiro league ids of women's competitions (some names don't say so, e.g. Première Ligue, Northern Super League). */
export const WOMEN_LEAGUE_IDS = new Set([36, 72, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129]);

const WOMEN_LEAGUE = /\bwom[ae]n|femenil|f[ée]minin|femenin|frauen|damen|ladies|\bliga f\b|\bnwsl\b|\bwsl\b|\bw championship\b|damallsvenskan|toppserien|kvindeliga|\bw-league\b/i;
const WOMEN_TEAM = /\b(women|wfc|ladies|f[ée]minines?|femenino|frauen|damen)\b|\s\(w\)$|\sw$/i;

export function isWomenMatch(m: { leagueId?: number | null; league?: string | null; home?: string | null; away?: string | null }): boolean {
  if (m.leagueId && WOMEN_LEAGUE_IDS.has(m.leagueId)) return true;
  if (m.league && WOMEN_LEAGUE.test(m.league)) return true;
  return WOMEN_TEAM.test(m.home ?? '') || WOMEN_TEAM.test(m.away ?? '');
}
