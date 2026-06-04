/**
 * News Tool — League-level sports news via ESPN Site API.
 *
 * Returns the latest headlines, descriptions, and images for a league.
 * Useful when the user asks "what's happening in the NBA" or
 * "latest NFL news".
 */

import type { League } from './live-scoreboard.js';

// ── Types ─────────────────────────────────────────────────────────────────

export interface SportsNewsItem {
  headline: string;
  description: string;
  image: string | null;
  url: string;
  published: string | null;
  type: string;
}

export interface SportsNewsResult {
  league: string;
  articles: SportsNewsItem[];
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

export async function fetchNews(league: League, limit: number = 10): Promise<SportsNewsResult> {
  const sportPath = SPORT_MAP[league];
  if (!sportPath) {
    throw new Error(`Unsupported league: ${league}`);
  }

  const url = `https://site.api.espn.com/apis/site/v2/sports/${sportPath}/news?limit=${limit}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`ESPN News API returned ${res.status}`);
  }

  const data = await res.json();
  const articles: SportsNewsItem[] = (data.articles || []).map((a: any) => ({
    headline: a.headline || '',
    description: a.description || '',
    image: a.images?.[0]?.url || null,
    url: a.links?.web?.href || a.links?.web?.self?.href || '',
    published: a.published || null,
    type: a.type || 'Article',
  }));

  return {
    league: league.toUpperCase(),
    articles,
  };
}
