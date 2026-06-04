/**
 * Game Summary Tool — Deep game intelligence via ESPN Site + Core APIs.
 *
 * Fetches highlights (video clips), box score leaders, news, and game
 * metadata for a specific game. This is what gets invoked when a user
 * asks for "highlights", "recap", "box score", or game details.
 *
 * Architecture: Two-phase lookup:
 *   1. Scoreboard → find the game event ID from team name or matchup
 *   2. Summary → fetch deep data for that event
 *
 * The tool returns a structured GameSummary object that the frontend
 * renders as a GameSummaryCard via DisplayCardRegistry.
 */

import { fetchLiveScoreboard, type League } from './live-scoreboard.js';

// ── Types ─────────────────────────────────────────────────────────────────

export interface VideoHighlight {
  headline: string;
  description: string;
  thumbnail: string;
  /** Direct MP4 URL (360p) for inline playback */
  videoUrl: string | null;
  /** ESPN web page link as fallback */
  webUrl: string;
  duration: number;
}

export interface GameLeader {
  category: string;
  playerName: string;
  playerId: string | null;
  playerHeadshot: string | null;
  value: string;
  team: string;
  teamLogo: string | null;
}

export interface GameNewsItem {
  headline: string;
  description: string;
  image: string | null;
  url: string | null;
  published: string | null;
}

export interface GameSummary {
  eventId: string;
  matchup: string;
  league: string;
  status: string;
  statusDetail: string;
  isFinal: boolean;
  homeTeam: { name: string; abbreviation: string; score: string; logo: string | null };
  awayTeam: { name: string; abbreviation: string; score: string; logo: string | null };
  venue: string | null;
  broadcast: string | null;
  highlights: VideoHighlight[];
  leaders: GameLeader[];
  news: GameNewsItem[];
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

/**
 * Resolves a team name query to an ESPN event ID by scanning the current
 * scoreboard. Returns the first matching event or null.
 */
async function resolveEventId(
  league: League,
  teamQuery?: string
): Promise<{ eventId: string; matchup: string } | null> {
  const games = await fetchLiveScoreboard(league);
  if (games.length === 0) return null;

  // If no team specified, return the most recent/interesting game
  if (!teamQuery) {
    // Prefer live games, then final, then scheduled
    const liveGame = games.find(g => g.isLive);
    const finalGame = games.find(g => g.isFinal);
    const target = liveGame || finalGame || games[0];
    return {
      eventId: target.id,
      matchup: `${target.awayTeam.name} at ${target.homeTeam.name}`,
    };
  }

  // Fuzzy match team name
  const query = teamQuery.toLowerCase();
  const match = games.find(g =>
    g.homeTeam.name.toLowerCase().includes(query) ||
    g.awayTeam.name.toLowerCase().includes(query) ||
    g.homeTeam.abbreviation.toLowerCase() === query ||
    g.awayTeam.abbreviation.toLowerCase() === query
  );

  if (!match) return null;
  return {
    eventId: match.id,
    matchup: `${match.awayTeam.name} at ${match.homeTeam.name}`,
  };
}

/**
 * Fetches the full game summary from ESPN's site API.
 */
export async function fetchGameSummary(
  league: League,
  teamQuery?: string
): Promise<GameSummary | null> {
  const sportPath = SPORT_MAP[league];
  if (!sportPath) {
    throw new Error(`Unsupported league: ${league}`);
  }

  // Step 1: Resolve the event ID
  const resolved = await resolveEventId(league, teamQuery);
  if (!resolved) {
    return null; // No games found
  }

  // Step 2: Fetch the summary
  const url = `https://site.api.espn.com/apis/site/v2/sports/${sportPath}/summary?event=${resolved.eventId}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`ESPN Summary API returned ${res.status}`);
  }

  const data = await res.json();

  // ── Extract highlights/videos ─────────────────────────────────────
  const highlights: VideoHighlight[] = (data.videos || []).slice(0, 8).map((v: any) => ({
    headline: v.headline || '',
    description: v.description || '',
    thumbnail: v.thumbnail || '',
    videoUrl:
      v.links?.source?.href ||
      v.links?.mobile?.source?.href ||
      null,
    webUrl: v.links?.web?.href || v.links?.web?.self?.href || '',
    duration: v.duration || 0,
  }));

  // ── Extract game leaders ──────────────────────────────────────────
  const leaders: GameLeader[] = [];
  for (const teamLeaders of data.leaders || []) {
    const teamAbbr = teamLeaders.team?.abbreviation || '';
    const teamLogo = teamLeaders.team?.logo || null;
    for (const cat of (teamLeaders.leaders || []).slice(0, 3)) {
      const top = cat.leaders?.[0];
      if (!top) continue;
      leaders.push({
        category: cat.displayName || cat.name || '',
        playerName: top.athlete?.displayName || '',
        playerId: top.athlete?.id || null,
        playerHeadshot: top.athlete?.headshot?.href || null,
        value: top.displayValue || String(top.value || ''),
        team: teamAbbr,
        teamLogo,
      });
    }
  }

  // ── Extract news/recap ────────────────────────────────────────────
  const news: GameNewsItem[] = (data.news?.articles || []).slice(0, 3).map((a: any) => ({
    headline: a.headline || '',
    description: a.description || '',
    image: a.images?.[0]?.url || null,
    url: a.links?.web?.href || null,
    published: a.published || null,
  }));

  // ── Extract header info ───────────────────────────────────────────
  const header = data.header || {};
  const competition = header.competitions?.[0] || {};
  const competitors = competition.competitors || [];
  const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0] || {};
  const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1] || {};

  const statusType = competition.status?.type || {};

  return {
    eventId: resolved.eventId,
    matchup: resolved.matchup,
    league: league.toUpperCase(),
    status: statusType.name || 'UNKNOWN',
    statusDetail: statusType.detail || statusType.shortDetail || '',
    isFinal: statusType.completed === true,
    homeTeam: {
      name: homeComp.team?.shortDisplayName || homeComp.team?.displayName || 'Unknown',
      abbreviation: homeComp.team?.abbreviation || '???',
      score: homeComp.score || '0',
      logo: homeComp.team?.logo || null,
    },
    awayTeam: {
      name: awayComp.team?.shortDisplayName || awayComp.team?.displayName || 'Unknown',
      abbreviation: awayComp.team?.abbreviation || '???',
      score: awayComp.score || '0',
      logo: awayComp.team?.logo || null,
    },
    venue: data.gameInfo?.venue?.fullName || null,
    broadcast: competition.broadcasts?.[0]?.names?.[0] || null,
    highlights,
    leaders,
    news,
  };
}
