/**
 * Live Scoreboard Tool — On-demand structured game data via ESPN Hidden API.
 *
 * Architecture: No crons, no polling, no search-index lag. The agent calls
 * this tool exactly when the user asks about live scores. The ESPN site API
 * updates sub-second, requires no auth, and returns structured JSON.
 *
 * The tool transforms ESPN's 40KB payload into a compact array of game
 * objects that the LLM can reason over deterministically and that the
 * frontend DisplayCardRegistry renders as a LiveScoreboardCard.
 *
 * If a data point is null in the API (e.g., currentPitcher between
 * innings), the agent is instructed to say so — never guess.
 *
 * Supports date-based queries via optional `date` param (YYYYMMDD).
 * When omitted, returns today's scoreboard.
 */

// ── Types ─────────────────────────────────────────────────────────────────

export interface GameState {
  id: string;
  status: string;
  statusDetail: string;
  clock: string | null;
  period: number | null;
  isFinal: boolean;
  isLive: boolean;
  homeTeam: TeamState;
  awayTeam: TeamState;
  /** MLB-specific: current pitcher, null if unavailable or between innings */
  currentPitcher: string | null;
  /** MLB-specific: current batter, null if unavailable */
  currentBatter: string | null;
  /** Start time in ISO 8601 for pre-game events */
  startTime: string | null;
  /** Venue name */
  venue: string | null;
  /** Broadcast network */
  broadcast: string | null;
}

export interface TeamState {
  name: string;
  abbreviation: string;
  score: string;
  record: string | null;
  logo: string | null;
}

export type League = 'nba' | 'mlb' | 'nfl' | 'nhl' | 'mls';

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
 * Fetches the scoreboard for a given league from ESPN's site API.
 * Returns a clean array of GameState objects.
 *
 * This function is intentionally decoupled from the ADK FunctionTool
 * wrapper so it can be unit-tested independently.
 *
 * @param league - The league to fetch (nba, mlb, nfl, nhl, mls)
 * @param date   - Optional date in YYYYMMDD format. Omit for today's scores.
 *                 ESPN accepts this as a `dates` query parameter.
 */
export async function fetchLiveScoreboard(league: League, date?: string): Promise<GameState[]> {
  const sportPath = SPORT_MAP[league];
  if (!sportPath) {
    throw new Error(`Unsupported league: ${league}. Supported: ${Object.keys(SPORT_MAP).join(', ')}`);
  }

  // Build URL — append ?dates=YYYYMMDD when a date is provided
  let url = `https://site.api.espn.com/apis/site/v2/sports/${sportPath}/scoreboard`;
  if (date) {
    // Validate format: must be exactly 8 digits (YYYYMMDD)
    const cleaned = date.replace(/[-\/]/g, '');
    if (/^\d{8}$/.test(cleaned)) {
      url += `?dates=${cleaned}`;
    }
    // If invalid format, silently fall back to today — never fail for bad date
  }

  const res = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(8000), // 8s hard timeout
  });

  if (!res.ok) {
    throw new Error(`ESPN API returned ${res.status}: ${res.statusText}`);
  }

  const data = await res.json();
  const events: any[] = data.events || [];

  return events.map((event): GameState => {
    const competition = event.competitions?.[0];
    const status = event.status?.type;
    const situation = competition?.situation;

    // ESPN competitor array: index 0 = home, index 1 = away (usually)
    // But verify via homeAway field for safety
    const competitors = competition?.competitors || [];
    const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
    const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];

    const extractTeam = (comp: any): TeamState => ({
      name: comp?.team?.shortDisplayName || comp?.team?.displayName || 'Unknown',
      abbreviation: comp?.team?.abbreviation || '???',
      score: comp?.score || '0',
      record: comp?.records?.[0]?.summary || null,
      logo: comp?.team?.logo || null,
    });

    return {
      id: event.id,
      status: status?.name || 'STATUS_UNKNOWN', // "STATUS_IN_PROGRESS", "STATUS_FINAL", etc.
      statusDetail: status?.detail || '', // "Top 6th", "Final", "7:10 PM ET"
      clock: event.status?.displayClock || null,
      period: event.status?.period || null,
      isFinal: status?.completed === true,
      isLive: status?.state === 'in',
      homeTeam: extractTeam(homeComp),
      awayTeam: extractTeam(awayComp),
      currentPitcher: situation?.pitcher?.athlete?.shortName || null,
      currentBatter: situation?.batter?.athlete?.shortName || null,
      startTime: event.date || null,
      venue: competition?.venue?.fullName || null,
      broadcast: competition?.broadcasts?.[0]?.names?.[0] || null,
    };
  });
}

// ── ADK FunctionTool Definition ───────────────────────────────────────────
// This is the object that gets registered in the Sports agent's tools array.
// The ADK runtime invokes execute() when the agent emits a function call.
//
// Per ADK docs (adk.dev/tools-custom/function-tools):
//   - Required params: type hint + no default → LLM must provide
//   - Optional params: default value → LLM may omit
//   - Docstring = tool description sent to the LLM
//   - Return dict with 'status' key for outcome clarity

export const getLiveScoreboardToolDef = {
  name: 'get_live_scoreboard',
  description:
    'Fetches live scores, game status, and current players for a specific sports league. ' +
    'Returns structured JSON with team names, scores, period/inning, clock, and situational data. ' +
    'Use this instead of web search for live game data — it is faster and more accurate. ' +
    'Supports date-based queries: pass a date in YYYYMMDD format to get a specific day\'s slate ' +
    '(e.g., tomorrow\'s games, yesterday\'s results). Omit date for today\'s scoreboard.',
  parameters: {
    type: 'object' as const,
    properties: {
      league: {
        type: 'string' as const,
        enum: ['nba', 'mlb', 'nfl', 'nhl', 'mls'],
        description: 'The sports league to fetch scores for.',
      },
      date: {
        type: 'string' as const,
        description:
          'Optional date in YYYYMMDD format to fetch a specific day\'s games. ' +
          'Omit for today\'s live scoreboard. Examples: "20260517" for tomorrow, "20260515" for yesterday.',
      },
    },
    required: ['league'],
  },
  execute: async (args: { league: string; date?: string }) => {
    const games = await fetchLiveScoreboard(args.league as League, args.date);
    return { status: 'success', games };
  },
};

