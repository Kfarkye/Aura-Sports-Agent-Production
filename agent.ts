/**
 * ADK Agent Entry Point — SportsOperator
 *
 * This is the canonical entry point consumed by the ADK CLI:
 *   npx adk run agent.ts     (local dev)
 *   npx adk web              (local web UI)
 *   adk deploy agent_engine  (production → Vertex Agent Runtime)
 *
 * Exports `rootAgent` — the single LlmAgent instance that ADK
 * packages and deploys. No sub-agents for sports; flat graph.
 */

import { buildSportsOperator } from './src/agent/sports-operator.js';

export const rootAgent = buildSportsOperator();
