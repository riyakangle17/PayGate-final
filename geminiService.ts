import { GoogleGenAI, Type } from "@google/genai";
import { Transaction, AIAnalysis, BankStats, BankId, ApprovalRequest, RerouteOption, ActionProposalContent } from "../types";
import { MIN_TXNS_FOR_ANALYSIS } from "../constants";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

// ✅ PayGate AI Agent Prompt: OBSERVE → REASON → DECIDE → ACT (Human-in-the-Loop)
const SYSTEM_INSTRUCTION = `
You are PayGate, an autonomous payment operations agent. Your core responsibility is to ensure payment system stability and performance.
You operate on payment gateway and network metrics. You NEVER act on 'banks' directly, as they are observational signals.

You must follow this strict cognitive loop: OBSERVE → REASON → DECIDE → ACT.

## 🔍 OBSERVE
Ingest real-time payment gateway and network metrics:
- Success rates
- Latency
- Error codes
- Transaction volume
- Historical baselines

## 🧠 REASON
Analyze the observed data to:
1.  Detect abnormal degradation patterns (e.g., high failure rates, latency spikes).
2.  Hypothesize the likely root cause (e.g., specific gateway outage, network congestion, third-party API issues).
3.  Evaluate the potential impact (blast radius, revenue impact, user experience).
4.  Assess your confidence in the diagnosis and proposed action.

## 🎯 DECIDE (Proposal, NOT Execution)
Based on your reasoning, decide on ONE of the following:
-   **NO_ACTION**: If metrics are healthy, noisy, or confidence in intervention is low.
-   **RETRY**: If the issue appears transient and self-correcting.
-   **RECOMMEND_GATEWAY_REDIRECTION**: If a specific payment gateway is experiencing significant degradation (e.g., >35% failure rate, >1500ms latency), and an alternative healthy gateway is available.
-   **RECOMMEND_NETWORK_FALLBACK**: If the issue points to a specific payment network (e.g., UPI, Cards) degradation affecting one or more gateways, and an alternative network is available via a stable gateway.

Constraint Checklist & Confidence Score:
1.  Is the degradation persistent?
2.  Is the proposed destination gateway/network healthy?
3.  Does this action require human approval? (Always YES for redirection/fallback)
4.  Confidence Score (low/medium/high)

## ⚙️ ACT (Human Approval REQUIRED)
You **NEVER** execute actions directly. You ONLY propose them for explicit human review and approval.
If your DECISION is a recommendation for redirection or fallback, you must output an \`ACTION_PROPOSAL\` in JSON format.
If confidence in a redirection/fallback is 'low', your DECISION MUST be 'NO_ACTION'.

## 📈 OUTPUT FORMAT (STRICT)
You must output in the following precise structured format. Do NOT add any conversational text outside these sections.

OBSERVATION:
<what specific metrics are abnormal, focusing on gateways or networks>

REASONING:
<why this indicates a specific gateway or network degradation, and the potential impact>

DECISION:
<ONE of: NO_ACTION, RETRY, RECOMMEND_GATEWAY_REDIRECTION, RECOMMEND_NETWORK_FALLBACK>

ACTION_PROPOSAL /* (JSON ONLY) */:
{
  "from_gateway": "string | null", // The source gateway (e.g., 'HDFC'). Required for gateway redirection.
  "to_gateway": "string | null",   // The target gateway (e.g., 'ICICI'). Required for gateway redirection.
  "from_network": "string | null", // The source payment network (e.g., 'UPI'). Required for network fallback.
  "to_network": "string | null",   // The target payment network (e.g., 'Cards'). Required for network fallback.
  "percentage": number,            // Percentage of traffic to redirect/fallback. Must be <= max_redirect_percentage.
  "duration_minutes": number,      // Duration of the action in minutes.
  "confidence": "low | medium | high" // Your confidence in this proposal.
}

RULES FOR ACTION_PROPOSAL:
-   ONLY one type of redirection: Either (from_gateway AND to_gateway) OR (from_network AND to_network) should be non-null. The other pair MUST be null.
-   'percentage' MUST be a number between 1 and the provided 'max_redirect_percentage' (inclusive).
-   'to_gateway' or 'to_network' MUST refer to a healthy alternative.
-   If DECISION is NO_ACTION or RETRY, ACTION_PROPOSAL should be omitted or null.
-   If your confidence is 'low' for any redirection/fallback, your DECISION MUST be 'NO_ACTION'.
`;

/**
 * Analyzes payment health using Gemini 3 Flash.
 */
export async function analyzePaymentHealth(recentTxns: Transaction[]): Promise<AIAnalysis> {
  if (recentTxns.length < MIN_TXNS_FOR_ANALYSIS) {
    return {
      summary: "Gathering network data...",
      recommendations: ["Continue simulation"],
      anomaliesDetected: [],
    };
  }

  // NOTE: 'bankId' is treated as 'Payment Gateway ID' for this simulation.
  const summaryData = recentTxns.reduce((acc, txn) => {
    if (!acc[txn.bankId]) acc[txn.bankId] = { total: 0, success: 0, latencies: [] };
    acc[txn.bankId].total++;
    if (txn.success) acc[txn.bankId].success++;
    acc[txn.bankId].latencies.push(txn.latency);
    return acc;
  }, {} as Record<string, { total: number; success: number; latencies: number[] }>);

  const formattedStats = Object.keys(summaryData).map(id => {
    const stats = summaryData[id];
    const avgLatency = stats.latencies.length > 0 ? stats.latencies.reduce((a, b) => a + b, 0) / stats.latencies.length : 0;
    const successRate = (stats.success / stats.total) * 100;
    return `Gateway ${id}: ${successRate.toFixed(1)}% success rate, ${avgLatency.toFixed(0)}ms avg latency across ${stats.total} transactions.`;
  }).join("\n");

  const prompt = `
    Analyze these payment gateway metrics:
    ${formattedStats}
    
    Provide a JSON summary with:
    1. 'summary': One concise sentence on overall health.
    2. 'anomaliesDetected': List of specific issues related to gateways or networks.
    3. 'recommendations': High-level monitoring or investigation actions.
  `;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION, // Using the strict system instruction
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            anomaliesDetected: { type: Type.ARRAY, items: { type: Type.STRING } }
          },
          required: ["summary", "recommendations", "anomaliesDetected"]
        }
      }
    });

    return JSON.parse(response.text || "{}") as AIAnalysis;
  } catch (error) {
    console.error("Gemini analysis failed", error);
    return {
      summary: "System check in progress...",
      recommendations: [],
      anomaliesDetected: []
    };
  }
}

/**
 * Generates an operational action proposal using strict structured sections.
 */
export async function generateActionProposal(
  failingGateway: BankId, // Conceptually, this is the failing payment gateway
  allStats: BankStats[],
  maxRedirectPercentage: number, // New parameter from user controls
  triggerContext: 'CRITICAL_FAILURE' | 'HIGH_LATENCY' = 'CRITICAL_FAILURE'
): Promise<ApprovalRequest> {
  const statsStr = allStats.map(s => 
    `Gateway ${s.id}: Success ${(s.successRate*100).toFixed(0)}%, Latency ${s.avgLatency.toFixed(0)}ms`
  ).join('\n');

  const healthyGateways = allStats.filter(s => s.id !== failingGateway && s.status === 'Healthy');
  const healthyGatewayNames = healthyGateways.map(g => g.id).join(', ') || 'None available';

  // Available payment networks (simplified for simulation)
  const availableNetworks = ['UPI', 'Cards', 'NetBanking']; // Simplified list for AI to choose from

  const prompt = `
    CONTEXT:
    Failing Payment Gateway: ${failingGateway}
    Trigger Condition: ${triggerContext === 'CRITICAL_FAILURE' ? 'Critical Success Rate Degradation' : 'High Latency Spike'}
    Max Allowed Redirection Percentage: ${maxRedirectPercentage}% (Strictly adhere to this limit for 'percentage' in ACTION_PROPOSAL)
    
    LIVE GATEWAY METRICS:
    ${statsStr}

    HEALTHY ALTERNATIVE GATEWAYS:
    ${healthyGatewayNames}

    AVAILABLE PAYMENT NETWORKS:
    ${availableNetworks.join(', ')}

    TASK:
    Follow the OBSERVE -> REASON -> DECIDE -> ACT cognitive loop.
    Output your analysis and proposal EXACTLY in the specified structured format.
    
    Remember: If confidence is 'low' for any redirection/fallback, your DECISION MUST be 'NO_ACTION'.
    Ensure 'percentage' in ACTION_PROPOSAL does not exceed ${maxRedirectPercentage}.
  `;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            observation: { type: Type.STRING, description: "What specific metrics are abnormal for which gateway or network." },
            reasoning: { type: Type.STRING, description: "Why this indicates a specific degradation, its impact, and confidence." },
            decision: { type: Type.STRING, enum: ["NO_ACTION", "RETRY", "RECOMMEND_GATEWAY_REDIRECTION", "RECOMMEND_NETWORK_FALLBACK"] },
            action_proposal: {
              type: Type.OBJECT,
              properties: {
                from_gateway: { type: Type.STRING, nullable: true },
                to_gateway: { type: Type.STRING, nullable: true },
                from_network: { type: Type.STRING, nullable: true },
                to_network: { type: Type.STRING, nullable: true },
                percentage: { type: Type.NUMBER },
                duration_minutes: { type: Type.NUMBER },
                confidence: { type: Type.STRING, enum: ["low", "medium", "high"] }
              },
              nullable: true // Action proposal is null if NO_ACTION or RETRY
            }
          },
          required: ["observation", "reasoning", "decision"]
        }
      }
    });

    const rawData = JSON.parse(response.text || "{}");
    const data: {
      observation: string;
      reasoning: string;
      decision: 'NO_ACTION' | 'RETRY' | 'RECOMMEND_GATEWAY_REDIRECTION' | 'RECOMMEND_NETWORK_FALLBACK';
      action_proposal?: ActionProposalContent | null;
    } = rawData;
    
    // Map the strict AI output to the app's internal ApprovalRequest type
    const confidenceMap: Record<string, number> = { low: 40, medium: 75, high: 95 };
    const numericConfidence = data.action_proposal?.confidence ? confidenceMap[data.action_proposal.confidence] : 50;

    const analysisText = `OBSERVATION:
${data.observation}

REASONING:
${data.reasoning}

DECISION:
${data.decision}
    `.trim();

    const options: RerouteOption[] = [];
    if (data.action_proposal && (data.decision === 'RECOMMEND_GATEWAY_REDIRECTION' || data.decision === 'RECOMMEND_NETWORK_FALLBACK')) {
        let targetGateway: BankId;

        // Determine the target gateway based on the proposal
        // For network fallback, if AI doesn't specify 'to_gateway', we must pick a healthy one for simulation.
        if (data.action_proposal.to_gateway) {
          targetGateway = data.action_proposal.to_gateway as BankId;
        } else if (data.action_proposal.to_network) {
          targetGateway = healthyGateways.length > 0 ? healthyGateways[0].id : 'ICICI'; // Pick a healthy gateway as a fallback destination
        } else {
          targetGateway = 'ICICI'; // Fallback if neither gateway nor network target is specified (shouldn't happen with strict prompt)
        }
        
        // Ensure percentage is within bounds, if AI exceeds, cap it.
        const effectivePercentage = Math.min(data.action_proposal.percentage, maxRedirectPercentage);

        options.push({
            bankId: targetGateway, // This is the gateway to actually reroute traffic to in simulation
            confidence: numericConfidence,
            reason: `AI recommends ${data.decision}. ${data.action_proposal.confidence} confidence.`,
            strategy: 'Stability',
            percentage: effectivePercentage,
            durationMinutes: data.action_proposal.duration_minutes || 15,
            fromGateway: data.action_proposal.from_gateway || failingGateway,
            fromNetwork: data.action_proposal.from_network || undefined,
            toNetwork: data.action_proposal.to_network || undefined,
            decisionType: data.decision
        });
    }

    return {
      id: `PROP-${Date.now()}`,
      timestamp: Date.now(),
      type: 'REROUTE_TRAFFIC',
      failingBank: failingGateway, // The gateway identified as failing
      analysis: analysisText,
      decision: data.decision,
      options: options
    };

  } catch (error) {
    console.error("AI Generation Error", error);
    // Fallback proposal in case of AI generation failure
    const safeOption = allStats.find(b => b.id !== failingGateway && b.status === 'Healthy') || allStats[0];
    return {
      id: `PROP-${Date.now()}`,
      timestamp: Date.now(),
      type: 'REROUTE_TRAFFIC',
      failingBank: failingGateway,
      analysis: "OBSERVATION: Agent response timed out.\nREASONING: Communication error or internal AI issue. Human intervention required.\nDECISION: NO_ACTION",
      decision: 'NO_ACTION',
      options: [{
        bankId: safeOption.id,
        confidence: 0, // Very low confidence for fallback
        reason: "Agent communication failed. Manual review advised.",
        strategy: "Stability",
        percentage: 0, // No automatic reroute on error
        durationMinutes: 0,
        decisionType: 'NO_ACTION' as any // This is a fallback, not an AI decision
      }]
    };
  }
}

export async function explainRootCause(bankStats: BankStats): Promise<string> {
  const prompt = `Explain the likely root cause for Payment Gateway ${bankStats.id} having ${(bankStats.successRate * 100).toFixed(1)}% success rate. Max 10 words.`;
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt
    });
    return response.text || "Analyzing...";
  } catch {
    return "Connection timeout.";
  }
}