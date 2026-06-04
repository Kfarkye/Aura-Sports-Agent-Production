/**
 * Standings Tool — Conference/division standings via ESPN Site API.
 *
 * Returns structured standings data with team records, streaks, and
 * conference position. The frontend renders this as a StandingsCard.
 */

import type { League } from './live-scoreboard.js';

// ── Types ─────────────────────────────────────────────────────────────────

export interface TeamStanding {
  rank: number;
  name: string;
  abbreviation: string;
  logo: string | null;
  wins: number;
  losses: number;
  winPct: string;
  gamesBack: string;
  streak: string;
  last10: string | null;
  /** Playoff seed if applicable */
  playoffSeed: number | null;
  /** Conference name */
  conference: string;
}

export interface StandingsResult {
  league: string;
  season: string;
  conferences: Array<{
    name: string;
    teams: TeamStanding[];
  }>;
}

// ── ESPN API Mappings ─────────────────────────────────────────────────────

const SPORT_MAP: Record<League, string> = {
  nba: 'basketball/nba',
  mlb: 'baseball/mlb',
  nfl: 'football/nfl',
  nhl: 'hockey/nhl',
  mls: 'soccer/usa.1',
};

// ── Core Fetch Logic ──────────────────────────────────────────────────────

export async function fetchStandings(league: League): Promise<StandingsResult> {
  const sportPath = SPORT_MAP[league];
  if (!sportPath) {
    throw new Error(`Unsupported league: ${league}`);
  }

  const url = `https://site.api.espn.com/apis/v2/sports/${sportPath}/standings`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`ESPN Standings API returned ${res.status}`);
  }

  const data = await res.json();
  const conferences: StandingsResult['conferences'] = [];

  // ESPN returns children → standings → entries
  for (const group of data.children || []) {
    const confName = group.name || group.abbreviation || 'Unknown';
    const entries = group.standings?.entries || [];

    const teams: TeamStanding[] = entries.map((entry: any, idx: number) => {
      const team = entry.team || {};
      const stats = entry.stats || [];

      // Helper to find a stat by name
      const stat = (name: string): string => {
        const found = stats.find((s: any) => s.name === name || s.abbreviation === name);
        return found?.displayValue || found?.value?.toString() || '';
      };

      return {
        rank: idx + 1,
        name: team.shortDisplayName || team.displayName || team.name || 'Unknown',
        abbreviation: team.abbreviation || '???',
        logo: team.logos?.[0]?.href || null,
        wins: parseInt(stat('wins') || stat('W') || '0', 10),
        losses: parseInt(stat('losses') || stat('L') || '0', 10),
        winPct: stat('winPercent') || stat('PCT') || stat('winPct') || '.000',
        gamesBack: stat('gamesBehind') || stat('GB') || stat('gamesBack') || '-',
        streak: stat('streak') || stat('STRK') || '-',
        last10: stat('Last Ten Games') || stat('record10') || null,
        playoffSeed: parseInt(stat('playoffSeed') || '0', 10) || null,
        conference: confName,
      };
    });

    conferences.push({ name: confName, teams });
  }

  return {
    league: league.toUpperCase(),
    season: data.seasons?.[0]?.displayName || data.children?.[0]?.standings?.seasonDisplayName || '',
    conferences,
  };
}
