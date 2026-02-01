
import { BankConfig, BankId } from './types';

// CONCEPTUAL NOTE: For the purpose of this simulation, 'BankId' values
// are treated as 'Payment Gateway IDs' in the agent's decision-making
// and routing actions, as per the updated requirements.
export const BANKS: Record<BankId, BankConfig> = {
  HDFC: {
    id: 'HDFC', // Payment Gateway A (e.g., associated with HDFC Bank)
    name: 'HDFC Gateway',
    baseSuccessRate: 0.60,
    baseLatency: 1200,
    color: '#ef4444', // Red-500
  },
  ICICI: {
    id: 'ICICI', // Payment Gateway B (e.g., associated with ICICI Bank)
    name: 'ICICI Gateway',
    baseSuccessRate: 0.96,
    baseLatency: 450,
    color: '#22c55e', // Green-500
  },
  SBI: {
    id: 'SBI', // Payment Gateway C (e.g., associated with SBI)
    name: 'SBI Gateway',
    baseSuccessRate: 0.82,
    baseLatency: 800,
    color: '#3b82f6', // Blue-500
  },
  AXIS: {
    id: 'AXIS', // Payment Gateway D (e.g., associated with Axis Bank)
    name: 'Axis Gateway',
    baseSuccessRate: 0.78,
    baseLatency: 950,
    color: '#a855f7', // Purple-500
  },
};

export const BANK_LIST: BankId[] = ['HDFC', 'ICICI', 'SBI', 'AXIS']; // List of Payment Gateways
export const FAILURE_THRESHOLD = 0.35; // 35% failure triggers bad gateway status
export const MIN_TXNS_FOR_ANALYSIS = 10; // Minimum transactions required for reliable detection and scoring
export const SIMULATION_TICK_MS = 800;

// --- Scoring Constants ---
export const SUCCESS_RATE_WEIGHT = 0.6;
export const INVERSE_LATENCY_WEIGHT = 0.3;
export const RETRY_COST_WEIGHT = 0.1;
export const RETRY_COST_FACTOR = 0.1; // Cost multiplier for (1 - successRate)
export const MIN_LATENCY_FOR_NORMALIZATION = 50; // Milliseconds, best possible latency
export const MAX_LATENCY_FOR_NORMALIZATION = 2000; // Milliseconds, worst plausible latency
export const QUARANTINE_SCORE_PENALTY = 0.3; // Score deduction for quarantined gateways
export const OUTAGE_SCORE_PENALTY = -100; // Very low score to effectively disable gateways in outage

// --- Retry Constants ---
export const MAX_RETRIES = 2; // 0 (original) + 1st retry + 2nd retry = 3 attempts total
export const RETRY_DELAY_BASE_MS = 1500; // Base delay for the first retry
export const RETRY_DELAY_MULTIPLIER = 1.5; // Delay increases by this factor for subsequent retries

// --- Agent & UI Constants ---
export const DEFAULT_MAX_REDIRECT_PERCENTAGE = 80; // Default max traffic percentage for agent to propose redirection
