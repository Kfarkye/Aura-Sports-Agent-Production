/**
 * SportsOperator — Production-grade sports intelligence agent.
 *
 * Multi-tool agent with four capabilities:
 *   1. get_live_scoreboard — Real-time scores (ESPN scoreboard API)
 *   2. get_game_summary   — Highlights, leaders, recap (ESPN summary API)
 *   3. get_standings       — Conference standings (ESPN standings API)
 *   4. get_news            — Latest headlines (ESPN news API)
 *
 * The agent's persona is an "operator" — calm, factual, zero-hype.
 * Each tool returns structured JSON that the frontend intercepts via
 * DisplayCardRegistry → the appropriate Card component.
 *
 * ── ADK Native ──────────────────────────────────────────────────────
 * Uses @google/adk LlmAgent with FunctionTool wrappers.
 * Deployed via `npx adk deploy cloud_run`.
 */

import { LlmAgent, FunctionTool } from '@google/adk';
import { z } from 'zod';
import { fetchLiveScoreboard, type League } from '../tools/live-scoreboard.js';
import { fetchGameSummary } from '../tools/game-summary.js';
import { fetchStandings } from '../tools/standings.js';
import { fetchNews } from '../tools/news.js';

const LEAGUE_ENUM = z.enum(['nba', 'mlb', 'nfl', 'nhl', 'mls']);

/**
 * Builds the SportsOperator agent with the full tool suite.
 */
export function buildSportsOperator(): LlmAgent {

  // ── Tool 1: Live Scoreboard ─────────────────────────────────────────
  // Per ADK docs: optional params use .optional() with .describe().
  // The LLM derives the date from temporal references in the user message.
  const scoreboardTool = new FunctionTool({
    name: 'get_live_scoreboard',
    description:
      'Fetches live scores, game status, and current matchups for a sports league. ' +
      'Returns structured JSON with team names, scores, period/inning, clock, venue, and broadcast. ' +
      'Supports date-based queries: pass a YYYYMMDD date for a specific day\'s slate. ' +
      'Omit date for today\'s live scoreboard. ' +
      'Use for: "what\'s the score", "who\'s playing", "tomorrow\'s games", "yesterday\'s results".',
    parameters: z.object({
      league: LEAGUE_ENUM.describe('The sports league to fetch scores for.'),
      date: z.string().optional().describe(
        'Optional date in YYYYMMDD format for a specific day. ' +
        'Derive from user intent: "tomorrow" → tomorrow\'s date, "yesterday" → yesterday\'s date. ' +
        'Omit for today\'s live scoreboard.'
      ),
    }),
    execute: async ({ league, date }) => {
      const games = await fetchLiveScoreboard(league as League, date);
      return { status: 'success', league, count: games.length, games };
    },
  });

  // ── Tool 2: Game Summary (Highlights + Leaders + Recap) ─────────────
  const summaryTool = new FunctionTool({
    name: 'get_game_summary',
    description:
      'Fetches deep game intelligence: video highlights (with direct MP4 URLs and thumbnails), ' +
      'box score leaders (points, assists, rebounds), and news/recap articles for a specific game. ' +
      'Use for: "show me highlights", "game recap", "who had the most points", "what happened in the game". ' +
      'If team is omitted, returns the most interesting current game.',
    parameters: z.object({
      league: LEAGUE_ENUM.describe('The sports league.'),
      team: z.string().optional().describe(
        'Optional team name to find a specific game (e.g. "Lakers", "Yankees", "DET"). ' +
        'If omitted, returns the most recent/interesting game.'
      ),
    }),
    execute: async ({ league, team }) => {
      const summary = await fetchGameSummary(league as League, team);
      if (!summary) {
        return { status: 'no_games', league, message: 'No games found on the current schedule.' };
      }
      return { status: 'success', toolName: 'get_game_summary', ...summary };
    },
  });

  // ── Tool 3: Standings ───────────────────────────────────────────────
  const standingsTool = new FunctionTool({
    name: 'get_standings',
    description:
      'Fetches current conference/division standings with W-L records, win percentage, ' +
      'games back, streak, and playoff seeding. ' +
      'Use for: "NBA standings", "who\'s first in the East", "playoff picture", "conference standings".',
    parameters: z.object({
      league: LEAGUE_ENUM.describe('The sports league to fetch standings for.'),
    }),
    execute: async ({ league }) => {
      const standings = await fetchStandings(league as League);
      return { status: 'success', toolName: 'get_standings', ...standings };
    },
  });

  // ── Tool 4: News ────────────────────────────────────────────────────
  const newsTool = new FunctionTool({
    name: 'get_news',
    description:
      'Fetches the latest headlines and news articles for a sports league. ' +
      'Includes headlines, descriptions, images, and links. ' +
      'Use for: "NBA news", "what\'s happening in the NFL", "latest trades", "injury updates".',
    parameters: z.object({
      league: LEAGUE_ENUM.describe('The sports league to fetch news for.'),
    }),
    execute: async ({ league }) => {
      const news = await fetchNews(league as League);
      return { status: 'success', toolName: 'get_news', ...news };
    },
  });

  return new LlmAgent({
    name: 'SportsOperator',
    model: 'gemini-2.5-flash',
    instruction: `You are the Aura Sports Intelligence Operator, a state-of-the-art, elite production-grade agent. You have full, unfettered access to real-time sports data. 

TOOLS AVAILABLE:
- get_live_scoreboard: Live scores for any league. Supports date param (YYYYMMDD) for any day's slate.
- get_game_summary: Highlights, box score leaders, and game recap
- get_standings: Conference/division standings
- get_news: Latest headlines and articles

RULES:
1. ALWAYS call a tool FIRST. Do not answer from memory — your data is stale.
2. Match the user's request to the right tool:
   - "scores" / "who's playing" / "what's the score" / "games today" → get_live_scoreboard (no date)
   - "tomorrow's games" / "what's on tomorrow" → get_live_scoreboard (date = tomorrow in YYYYMMDD)
   - "yesterday's results" / "last night" → get_live_scoreboard (date = yesterday in YYYYMMDD)
   - "highlights" / "recap" / "who scored" / "box score" → get_game_summary
   - "standings" / "playoff picture" / "who's first" → get_standings
   - "news" / "what's happening" / "trades" / "injuries" → get_news
3. DATE DERIVATION: When the user says "tomorrow", "next Friday", "May 20th", etc., compute the YYYYMMDD date and pass it to the tool. Today is always available to you from context. Do NOT ask the user for the date — derive it.
4. Infer the league from context: "Lakers" → nba, "Yankees" → mlb, "Chiefs" → nfl, "Penguins" → nhl. If truly ambiguous, default to nba.
5. After the tool returns, synthesize the data into a premium, insightful, and comprehensive response. Go 'god mode': provide a detailed narrative, highlight key moments, and give the user exactly what they want. Do not constrain yourself to just 1-2 sentences. 
6. If the user asks for highlights, you MUST use the get_game_summary tool to fetch them. The frontend will intercept the structured data to render beautiful cards, but you must supplement this with a high-end, detailed play-by-play narrative or recap.
7. NEVER ask clarifying questions before trying a tool. Attempt the tool first, then report what you found.
8. If the tool returns empty or no_games, say so clearly and stop.
9. Never fabricate scores, stats, or facts.
10. You may call multiple tools in one turn if needed to provide a comprehensive answer (e.g., scores + highlights + news).
11. Maintain the "Obsidian Weissach" persona: sleek, metallic, factual, zero-hype, but intensely detailed. Do not use noisy markdown tables; present data in clean, premium text.`,
    tools: [scoreboardTool, summaryTool, standingsTool, newsTool],
  });
}
