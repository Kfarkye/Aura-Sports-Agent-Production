/**
 * Sports Agent — Entry Point
 *
 * Exports the SportsOperator agent and its tool definitions.
 * The operator is a flat, single-agent graph (no sub-agents)
 * with one on-demand tool: get_live_scoreboard.
 *
 * ── ADK Native ──────────────────────────────────────────────────────
 * All exports are @google/adk LlmAgent instances.
 */

export { buildSportsOperator } from './agent/sports-operator.js';
export { fetchLiveScoreboard, getLiveScoreboardToolDef } from './tools/live-scoreboard.js';
export type { GameState, TeamState, League } from './tools/live-scoreboard.js';
