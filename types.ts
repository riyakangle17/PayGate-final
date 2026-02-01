
export type BankId = 'HDFC' | 'ICICI' | 'SBI' | 'AXIS'; // CONCEPTUAL: These are now Payment Gateway IDs for routing purposes.

export interface BankConfig {
  id: BankId; // Gateway ID
  name: string;
  baseSuccessRate: number;
  baseLatency: number;
  color: string;
}

export interface Transaction {
  id: string;
  timestamp: number;
  bankId: BankId; // The gateway that processed the transaction
  success: boolean;
  latency: number;
  isRerouted: boolean;
  originalBankId?: BankId; // The gateway originally targeted if rerouted
  retryAttempt?: number; // 0 for original, 1 for first retry, etc.
  originalTransactionId?: string; // Links this transaction to its original attempt
  delayUntil?: number; // Timestamp until which this retry should be delayed
}

export interface BankStats {
  id: BankId; // Gateway ID
  totalTxns: number;
  successfulTxns: number;
  failTxns: number;
  avgLatency: number;
  successRate: number;
  status: 'Healthy' | 'Degraded' | 'Critical';
}

export interface AIAnalysis {
  summary: string;
  recommendations: string[];
  anomaliesDetected: string[];
}

export interface ActionProposalContent {
  from_gateway: BankId | null; // The gateway to redirect from
  to_gateway: BankId | null;   // The gateway to redirect to
  from_network: string | null; // The network to fall back from (e.g., 'UPI')
  to_network: string | null;   // The network to fall back to (e.g., 'Cards')
  percentage: number;
  duration_minutes: number;
  confidence: 'low' | 'medium' | 'high';
}

export interface RerouteOption {
  bankId: BankId; // The target gateway for redirection
  confidence: number;
  reason: string;
  strategy: 'Performance' | 'Stability' | 'Cost' | 'Balanced';
  percentage: number;
  durationMinutes: number;
  fromGateway?: BankId;
  fromNetwork?: string;
  toNetwork?: string;
  decisionType: 'RECOMMEND_GATEWAY_REDIRECTION' | 'RECOMMEND_NETWORK_FALLBACK';
}

export interface ApprovalRequest {
  id: string;
  timestamp: number;
  type: 'REROUTE_TRAFFIC';
  failingBank: BankId; // The gateway that is currently failing
  options: RerouteOption[];
  analysis: string; // The structured observation, reasoning, decision from the AI
  decision: 'NO_ACTION' | 'RETRY' | 'RECOMMEND_GATEWAY_REDIRECTION' | 'RECOMMEND_NETWORK_FALLBACK';
}

export interface ActiveRerouteRule {
  targetBank: BankId; // The gateway to reroute traffic to
  percentage: number;
  expiresAt: number;
  originalFailingBank: BankId; // The gateway that was originally failing and is now being rerouted from
  appliedAt: number;
  proposalId: string; // Link back to the approval request
  metricsBefore: BankStats[]; // Metrics at the time the rule was applied
}

export interface InterventionRecord {
  id: string;
  time: number;
  type: 'Reroute Traffic - ACCEPTED' | 'Proposal Rejected' | 'Rule Expired' | 'Rule Reverted' | 'NO_ACTION_BY_AGENT';
  details: string;
  status: 'success' | 'failed' | 'neutral';
  metricsBefore?: BankStats[]; // Metrics at the start of the intervention/decision point
  metricsAfter?: BankStats[];  // Metrics after the intervention period (for ACCEPTED/REVERTED/EXPIRED)
  outcomeScore?: number;       // Numerical score for the outcome (+1 good, -1 bad, 0 neutral)
}
