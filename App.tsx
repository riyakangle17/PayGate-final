
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { 
  Activity, 
  AlertTriangle, 
  ShieldCheck, 
  Zap, 
  History,
  BrainCircuit,
  Settings2,
  RefreshCw,
  Search,
  Flame,
  CheckCircle2,
  XCircle,
  CreditCard,
  ShoppingCart,
  Siren,
  Waves,
  Split,
  Undo2,
  Network,
  Timer,
  X,
  Server,
  Route,
  Router,
  Waypoints,
  LayoutDashboard,
  PlayCircle,
  PauseCircle,
  RotateCcw,
  Loader2,
  TimerReset,
  Handshake,
  ArrowUpRight,
  ArrowDownRight,
  Minus // For neutral outcome
} from 'lucide-react';
import { 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area,
  ReferenceLine
} from 'recharts';

import { Transaction, BankId, AIAnalysis, BankStats, ApprovalRequest, ActiveRerouteRule, InterventionRecord } from './types';
import { 
  BANKS as STATIC_BANKS, 
  BANK_LIST, 
  SIMULATION_TICK_MS,
  MIN_TXNS_FOR_ANALYSIS,
  DEFAULT_MAX_REDIRECT_PERCENTAGE,
} from './constants';
import { StatsCard } from './components/StatsCard';
import { analyzePaymentHealth, explainRootCause, generateActionProposal } from './services/geminiService';

// --- UI Helpers for "Mock" Data (Merchant Names, Amounts) ---
const MERCHANTS = ['Uber', 'Amazon', 'Flipkart', 'Zomato', 'Swiggy', 'Netflix', 'Spotify', 'Apple'];
const getMockDetails = (id: string) => {
    // Deterministic generation based on ID char codes
    const sum = id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const merchant = MERCHANTS[sum % MERCHANTS.length];
    const amount = (sum % 5000) + 50;
    return { merchant, amount };
};

// --- Components ---

const CheckoutWidget: React.FC<{
  onPay: (amount: number) => void;
  status: 'idle' | 'processing' | 'success' | 'failed';
  retryCount: number;
  activeRoute?: BankId; // CONCEPTUAL: This is the currently active Payment Gateway
  isRerouted: boolean;
}> = ({ onPay, status, retryCount, activeRoute = 'HDFC', isRerouted }) => {
  const [amount, setAmount] = useState<string>("2499");

  return (
    <div className="bg-[#1f2937] rounded-xl border border-gray-700 p-4 shadow-xl">
        <div className="flex items-center justify-between mb-4">
            <h3 className="text-gray-300 text-xs font-bold uppercase tracking-wider flex items-center gap-2">
                <ShoppingCart size={14} className="text-indigo-400" /> Checkout Simulator
            </h3>
            <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded border border-indigo-500/30 font-mono">
                API: v3
            </span>
        </div>

        <div className="space-y-3">
            <div className="bg-gray-800/50 p-2 rounded-lg border border-gray-700 relative group-focus-within:border-indigo-500/50 transition-colors">
                <div className="flex justify-between text-xs text-gray-400 mb-1">
                    <span>Total Amount</span>
                    <span className="font-mono">INR</span>
                </div>
                <div className="flex items-center text-white font-mono text-lg">
                    <span className="text-gray-500 mr-2">₹</span>
                    <input 
                        type="number" 
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className="bg-transparent w-full focus:outline-none placeholder-gray-600"
                        placeholder="0.00"
                    />
                </div>
            </div>

            <div className="flex items-center justify-between text-[10px] text-gray-500 font-mono bg-gray-900/50 p-2 rounded">
                <span>ROUTE</span>
                <span className={`flex items-center gap-1 ${isRerouted ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {activeRoute} {/* CONCEPTUAL: This displays the currently chosen Payment Gateway */}
                    {isRerouted && <Split size={10} />}
                </span>
            </div>

            <button
                onClick={() => onPay(parseFloat(amount) || 0)}
                disabled={status === 'processing'}
                className={`w-full py-3 rounded-lg font-bold text-xs transition-all flex items-center justify-center gap-2 ${
                    status === 'failed' ? 'bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20' :
                    status === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20' :
                    'bg-indigo-600 text-white hover:bg-indigo-500 shadow-lg shadow-indigo-500/20 active:scale-95'
                }`}
            >
                {status === 'processing' ? <RefreshCw className="animate-spin" size={14} /> : 
                 status === 'failed' ? <RefreshCw size={14} /> : <CreditCard size={14} />}
                {status === 'processing' ? 'PROCESSING' : status === 'failed' ? 'RETRY PAYMENT' : status === 'success' ? 'PAID' : 'PAY NOW'}
            </button>
        </div>
    </div>
  );
};

// --- Main App ---

const App: React.FC = () => {
  // --- Simulation State ---
  const [isRunning, setIsRunning] = useState(true);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  // rerouteRules now maps original failing gateway to an ActiveRerouteRule
  const [rerouteRules, setRerouteRules] = useState<Map<BankId, ActiveRerouteRule>>(new Map());
  const [now, setNow] = useState(Date.now());
  
  // --- Checkout State ---
  const [checkoutStatus, setCheckoutStatus] = useState<'idle' | 'processing' | 'success' | 'failed'>('idle');
  const [checkoutRetryCount, setCheckoutRetryCount] = useState(0);

  // --- Governance / Approval State ---
  const [approvalRequest, setApprovalRequest] = useState<ApprovalRequest | null>(null);
  const [isGeneratingProposal, setIsGeneratingProposal] = useState(false); // Guard to prevent duplicate API calls
  const [ignoredAlerts, setIgnoredAlerts] = useState<Map<BankId, number>>(new Map()); // Maps failing gateway ID to timestamp of ignore
  const [interventionHistory, setInterventionHistory] = useState<InterventionRecord[]>([]);
  
  // --- Config State ---
  const [bankConfigs, setBankConfigs] = useState(() => 
    Object.fromEntries(BANK_LIST.map(id => [id, { ...STATIC_BANKS[id] }]))
  );
  // Chaos injection states (outages and latency spikes for gateways)
  const [outages, setOutages] = useState<Record<BankId, boolean>>({ HDFC: false, ICICI: false, SBI: false, AXIS: false });
  const [latencySpikes, setLatencySpikes] = useState<Record<BankId, boolean>>({ HDFC: false, ICICI: false, SBI: false, AXIS: false });
  const [analysisWindowSize, setAnalysisWindowSize] = useState(15);

  // User-defined parameters for AI agent behavior
  const [maxRedirectPercentage, setMaxRedirectPercentage] = useState<number>(DEFAULT_MAX_REDIRECT_PERCENTAGE);
  
  // --- AI Analysis State ---
  const [aiAnalysis, setAiAnalysis] = useState<AIAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const tickRef = useRef<number>(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // --- Derived Data ---
  const activeOutageCount = useMemo(() => Object.values(outages).filter(Boolean).length, [outages]);
  
  const currentBankStats = useMemo(() => BANK_LIST.map(id => {
    // CONCEPTUAL: 'bankTxns' here refers to transactions processed by a specific Payment Gateway
    const bankTxns = transactions.filter(t => t.originalBankId === id || (t.bankId === id && !t.isRerouted));
    const total = bankTxns.length;
    const success = bankTxns.filter(t => t.success).length;
    const latencies = bankTxns.map(t => t.latency);
    const avgLatency = latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
    const successRate = total > 0 ? success / total : 1;
    return { id, totalTxns: total, successfulTxns: success, failTxns: total - success, avgLatency, successRate, status: successRate > 0.85 ? 'Healthy' : successRate > 0.65 ? 'Degraded' : 'Critical' } as BankStats;
  }), [transactions]);

  const systemMetrics = useMemo(() => {
    if (transactions.length === 0) return { sr: 100, lat: 0, count: 0 };
    const sr = (transactions.filter(t => t.success).length / transactions.length) * 100;
    const lat = transactions.reduce((a, b) => a + b.latency, 0) / transactions.length;
    return { sr, lat, count: transactions.length };
  }, [transactions]);

  const chartData = useMemo(() => {
    return transactions.slice(-50).map((t, i) => ({
      name: i,
      latency: t.latency,
      status: t.success ? 'Success' : 'Fail'
    }));
  }, [transactions]);

  // --- Helper for Agent's "LEARN" phase (evaluate outcome) ---
  const evaluateOutcome = useCallback((metricsBefore: BankStats[], metricsAfter: BankStats[], failingBankId: BankId): number => {
    const beforeFailing = metricsBefore.find(s => s.id === failingBankId);
    const afterFailing = metricsAfter.find(s => s.id === failingBankId);
    
    // Simple evaluation: check if the failing gateway's success rate improved and latency decreased
    // Or if the overall system improved.
    if (!beforeFailing || !afterFailing) return 0;

    const successRateDelta = afterFailing.successRate - beforeFailing.successRate;
    const latencyDelta = beforeFailing.avgLatency - afterFailing.avgLatency; // Positive if latency decreased

    // Calculate a score, weighted towards success rate improvement
    // Adjust thresholds and weights as needed for desired learning behavior
    const score = (successRateDelta * 2) + (latencyDelta / 1000); // Latency delta in seconds

    if (score > 0.2) return 1; // Significant improvement
    if (score < -0.2) return -1; // Significant degradation
    return 0; // Neutral or minor change
  }, []);

  // --- Actions ---

  const processTransaction = async (isManual: boolean = false, retryNum: number = 0) => {
    // All transactions initially target 'HDFC' gateway in this simulation
    const originalTargetGatewayId: BankId = 'HDFC'; 
    let selectedGatewayId: BankId = originalTargetGatewayId;
    let isRerouted = false;

    // Production-safe: Check for active, time-bound reroute rules
    const rule = rerouteRules.get(originalTargetGatewayId);
    if (rule) {
        if (Date.now() > rule.expiresAt) {
            // Rule expired, clean it up. Transaction not rerouted.
            setRerouteRules(prev => {
                const next = new Map(prev);
                next.delete(originalTargetGatewayId);
                return next;
            });
            // Update intervention history for the expired rule
            setInterventionHistory(prev => prev.map(hist => {
              if (hist.id === rule.proposalId && hist.type === 'Reroute Traffic - ACCEPTED' && !hist.metricsAfter) {
                const outcome = evaluateOutcome(hist.metricsBefore!, currentBankStats, rule.originalFailingBank);
                return {
                  ...hist,
                  type: 'Rule Expired',
                  details: `Reroute from ${rule.originalFailingBank} to ${rule.targetBank} expired. Outcome: ${outcome > 0 ? 'Positive' : outcome < 0 ? 'Negative' : 'Neutral'}`,
                  status: outcome > 0 ? 'success' : outcome < 0 ? 'failed' : 'neutral',
                  metricsAfter: currentBankStats,
                  outcomeScore: outcome
                };
              }
              return hist;
            }));
        } else {
             // Redirection is percentage-based: Roll dice for reroute
             if (Math.random() * 100 < rule.percentage) {
                 selectedGatewayId = rule.targetBank;
                 isRerouted = true;
             }
        }
    }

    const config = bankConfigs[selectedGatewayId];
    const isOutage = outages[selectedGatewayId];
    const isLatencySpike = latencySpikes[selectedGatewayId];
    
    const congestionLatency = activeOutageCount > 0 && !isOutage ? (350 * activeOutageCount) + (Math.random() * 200) : 0;
    const spikeLatency = isLatencySpike ? 2000 + (Math.random() * 1000) : 0;

    if (isManual) {
        setCheckoutStatus('processing');
        const uxDelay = isRerouted ? 1200 : 600;
        await new Promise(resolve => setTimeout(resolve, uxDelay + congestionLatency * 0.5 + (isLatencySpike ? 1000 : 0))); 
    }

    const effectiveSuccessRate = isOutage ? 0.05 : config.baseSuccessRate;
    const success = Math.random() < effectiveSuccessRate;
    const baseLatencyVariance = (Math.random() - 0.5) * 200;
    const failureLatencyPenalty = success ? 0 : 400;
    const latency = Math.floor(config.baseLatency + baseLatencyVariance + congestionLatency + spikeLatency + failureLatencyPenalty);

    const newTxn: Transaction = {
      id: `TXN-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
      timestamp: Date.now(),
      bankId: selectedGatewayId,
      success,
      latency,
      isRerouted,
      originalBankId: isRerouted ? originalTargetGatewayId : undefined,
      retryAttempt: retryNum
    };

    setTransactions(prev => [...prev.slice(-99), newTxn]);

    if (isManual) {
        if (success) {
            setCheckoutStatus('success');
            setCheckoutRetryCount(0);
        } else {
            setCheckoutStatus('failed');
            setCheckoutRetryCount(prev => prev + 1);
        }
    }
  };

  const handleManualPay = (amount: number) => {
    if (checkoutStatus === 'success') {
        setCheckoutStatus('idle'); 
        return;
    }
    processTransaction(true, checkoutRetryCount);
  };

  const checkForAnomalies = async () => {
      // Production-safe: Agent observes, reasons, and decides, but DOES NOT act without human approval.
      if (approvalRequest || isGeneratingProposal) return; // Prevent new proposals while one is pending or being generated
      
      const now = Date.now();
      const COOLDOWN_MS = 20000; // Time to wait before proposing for the same failing gateway again

      const recentTxns = transactions.slice(-analysisWindowSize); // Analyze the last `analysisWindowSize` transactions
      
      const recentStats = BANK_LIST.map(id => { // CONCEPTUAL: Iterate through Payment Gateways
          const bankTxns = recentTxns.filter(t => t.bankId === id);
          if (bankTxns.length < 3) return null; // Require minimum transactions for reliable stats
          const success = bankTxns.filter(t => t.success).length;
          const avgLatency = bankTxns.reduce((a, b) => a + b.latency, 0) / bankTxns.length;
          return { id, successRate: success / bankTxns.length, avgLatency };
      }).filter(Boolean);

      const failingGateway = recentStats.find(b => 
          b!.successRate < 0.45 && // Gateway success rate below critical threshold
          !rerouteRules.has(b!.id as BankId) && // No active reroute from this gateway
          (!ignoredAlerts.has(b!.id as BankId) || now - ignoredAlerts.get(b!.id as BankId)! > COOLDOWN_MS) // Not recently ignored
      );
      
      if (failingGateway) {
          setIsGeneratingProposal(true);
          try {
              // Agent is triggered: OBSERVE -> REASON -> DECIDE
              const proposal = await generateActionProposal(failingGateway.id as BankId, currentBankStats, maxRedirectPercentage, 'CRITICAL_FAILURE');
              if (proposal.decision === 'RECOMMEND_GATEWAY_REDIRECTION' || proposal.decision === 'RECOMMEND_NETWORK_FALLBACK') {
                setApprovalRequest(proposal); // Agent proposes, human must approve
              } else {
                console.log("Agent decided NO_ACTION or RETRY for critical failure:", proposal.analysis);
                // Record NO_ACTION_BY_AGENT for learning purposes if a problem was detected but no action proposed
                setInterventionHistory(prev => [{
                  id: `NOACTION-${Date.now()}`,
                  time: Date.now(),
                  type: 'NO_ACTION_BY_AGENT',
                  details: `Agent observed critical failure on ${failingGateway.id} but decided ${proposal.decision}.`,
                  status: 'neutral',
                  metricsBefore: currentBankStats,
                  outcomeScore: 0 // Neutral outcome for no action
                }, ...prev]);
                setIgnoredAlerts(prev => new Map(prev).set(failingGateway.id as BankId, Date.now())); // Cooldown on the alert
              }
          } finally {
              setIsGeneratingProposal(false);
          }
          return;
      }

      const sluggishGateway = recentStats.find(b => 
          b!.avgLatency > 1500 && // Gateway latency above acceptable threshold
          b!.successRate >= 0.45 && // But not critically failing (yet)
          !rerouteRules.has(b!.id as BankId) && 
          (!ignoredAlerts.has(b!.id as BankId) || now - ignoredAlerts.get(b!.id as BankId)! > COOLDOWN_MS)
      );

      // Randomly trigger for sluggishness to avoid constant proposals
      if (sluggishGateway && Math.random() > 0.4) {
         setIsGeneratingProposal(true);
         try {
             const proposal = await generateActionProposal(sluggishGateway.id as BankId, currentBankStats, maxRedirectPercentage, 'HIGH_LATENCY');
             if (proposal.decision === 'RECOMMEND_GATEWAY_REDIRECTION' || proposal.decision === 'RECOMMEND_NETWORK_FALLBACK') {
                setApprovalRequest(proposal);
             } else {
                console.log("Agent decided NO_ACTION or RETRY for high latency:", proposal.analysis);
                // Record NO_ACTION_BY_AGENT for learning purposes if a problem was detected but no action proposed
                setInterventionHistory(prev => [{
                  id: `NOACTION-${Date.now()}`,
                  time: Date.now(),
                  type: 'NO_ACTION_BY_AGENT',
                  details: `Agent observed high latency on ${sluggishGateway.id} but decided ${proposal.decision}.`,
                  status: 'neutral',
                  metricsBefore: currentBankStats,
                  outcomeScore: 0 // Neutral outcome for no action
                }, ...prev]);
                setIgnoredAlerts(prev => new Map(prev).set(sluggishGateway.id as BankId, Date.now()));
             }
         } finally {
             setIsGeneratingProposal(false);
         }
      }
  };

  // Human-in-the-loop: User ACCEPTs action
  const handleApplyReroute = (
    originalFailingBank: BankId, // The gateway that was failing (e.g., HDFC)
    targetBank: BankId,         // The gateway to reroute to (e.g., ICICI)
    percentage: number,
    durationMinutes: number
  ) => {
      if (!approvalRequest) return;
      
      const expiresAt = Date.now() + (durationMinutes * 60 * 1000);
      const appliedAt = Date.now();
      const proposalId = approvalRequest.id;

      // Production-safe: Apply time-bound, percentage-based reroute rule
      setRerouteRules(prev => new Map(prev).set(originalFailingBank, {
          targetBank,
          percentage,
          expiresAt,
          originalFailingBank,
          appliedAt,
          proposalId,
          metricsBefore: currentBankStats // Capture metrics BEFORE applying the rule
      }));
      
      // Log for audit and history
      setInterventionHistory(prev => [{
          id: proposalId,
          time: Date.now(),
          type: 'Reroute Traffic - ACCEPTED',
          details: `ACCEPTED: Rerouted ${percentage}% traffic from ${originalFailingBank} to ${targetBank} for ${durationMinutes}m`,
          status: 'success',
          metricsBefore: currentBankStats // Store for later outcome evaluation
      }, ...prev]);

      // Clear ignored alert for the affected gateway
      if (ignoredAlerts.has(originalFailingBank)) {
          setIgnoredAlerts(prev => {
              const next = new Map(prev);
              next.delete(originalFailingBank);
              return next;
          });
      }
      
      setApprovalRequest(null); // Clear the approval request after action
  };

  // Human-in-the-loop: User REJECTs action
  const handleRejectProposal = () => {
      if (approvalRequest) {
          // Log rejection for audit and cooldown the alert
          setIgnoredAlerts(prev => new Map(prev).set(approvalRequest.failingBank, Date.now()));
          
          // For learning: Record the rejection with a potential negative outcome score (representing a missed intervention)
          const outcome = -0.5; // Arbitrary negative score for rejection
          setInterventionHistory(prev => [{
            id: approvalRequest.id,
            time: Date.now(),
            type: 'Proposal Rejected',
            details: `REJECTED: User rejected reroute proposal for ${approvalRequest.failingBank}. Decision: ${approvalRequest.decision}`,
            status: 'failed',
            metricsBefore: currentBankStats, // Metrics at the time of rejection
            metricsAfter: currentBankStats, // No change as no action was taken
            outcomeScore: outcome
        }, ...prev]);
      }
      setApprovalRequest(null); // Clear the approval request
  };

  // Human-in-the-loop: User manually reverts an active rule
  const handleRevertRule = (bankId: BankId) => { // bankId here is the originalFailingBank
      const rule = rerouteRules.get(bankId);
      if (!rule) return;

      setRerouteRules(prev => {
          const next = new Map(prev);
          next.delete(bankId);
          return next;
      });

      // For learning: Evaluate outcome when rule is manually reverted
      const outcome = evaluateOutcome(rule.metricsBefore, currentBankStats, rule.originalFailingBank);
      setInterventionHistory(prev => {
        const updatedHistory = prev.map(hist => {
          if (hist.id === rule.proposalId && hist.type === 'Reroute Traffic - ACCEPTED' && !hist.metricsAfter) {
            return {
              ...hist,
              type: 'Rule Reverted',
              details: `Manual stop of reroute rule for ${bankId}. Outcome: ${outcome > 0 ? 'Positive' : outcome < 0 ? 'Negative' : 'Neutral'}`,
              status: outcome > 0 ? 'success' : outcome < 0 ? 'failed' : 'neutral',
              metricsAfter: currentBankStats,
              outcomeScore: outcome
            };
          }
          return hist;
        });
        // Also add a new log for the manual revert if the original wasn't found/updated
        const existingRecordUpdated = updatedHistory.some(hist => hist.id === rule.proposalId);
        if (!existingRecordUpdated) {
          return [{
            id: `REV-${Date.now()}`,
            time: Date.now(),
            type: 'Rule Reverted (Manual)',
            details: `Manual stop of reroute rule for ${bankId}.`,
            status: 'neutral',
            outcomeScore: 0 // Manual reverts are neutral unless explicitly evaluated
          }, ...updatedHistory];
        }
        return updatedHistory;
      });
  }

  const runTick = useCallback(async () => {
    tickRef.current += 1;
    const baseTrafficProbability = 0.4;
    const stressTrafficProbability = activeOutageCount > 0 ? 0.8 : 0.0; 
    
    if (Math.random() < (baseTrafficProbability + (stressTrafficProbability * 0.5))) {
        processTransaction(false);
    }
    
    // Production-safe: Automatically clean up expired time-bound rules
    // Moved rule expiration evaluation inside processTransaction for immediate evaluation.
    // This loop now only checks for rules that *might* have expired.
    if (tickRef.current % 10 === 0) { // Check every 10 ticks for expired rules
        let changed = false;
        const now = Date.now();
        const nextRerouteRules = new Map<BankId, ActiveRerouteRule>(rerouteRules); // Use current state
        for (const [id, rule] of nextRerouteRules.entries()) {
            if (now > rule.expiresAt) {
                // Rule will be handled and removed in processTransaction for learning purposes
                // No direct removal here to avoid race conditions with processTransaction
                // just ensure processTransaction runs to trigger evaluation/cleanup.
                changed = true; // Indicate a change is pending.
            }
        }
        if (changed) {
          // Force a transaction to trigger the cleanup/learning in processTransaction
          // This might lead to an extra transaction but ensures learning is captured.
          processTransaction(false);
        }
    }


    if (tickRef.current % 5 === 0) checkForAnomalies(); // Agent's observation cycle
    if (tickRef.current % 60 === 0 && transactions.length > MIN_TXNS_FOR_ANALYSIS) {
        setIsAnalyzing(true);
        analyzePaymentHealth(transactions.slice(-analysisWindowSize)).then(res => {
            setAiAnalysis(res);
            setIsAnalyzing(false);
        });
    }
  }, [transactions, rerouteRules, outages, latencySpikes, activeOutageCount, analysisWindowSize, approvalRequest, ignoredAlerts, isGeneratingProposal, maxRedirectPercentage, currentBankStats, evaluateOutcome]); 

  useEffect(() => {
    let interval: number;
    if (isRunning) interval = window.setInterval(runTick, SIMULATION_TICK_MS);
    return () => clearInterval(interval);
  }, [isRunning, runTick]);

  // --- Chaos Injection / Scenario Controls ---
  const toggleOutage = (id: BankId) => {
    setOutages(prev => ({ ...prev, [id]: !prev[id] }));
    setTimeout(() => { processTransaction(false); processTransaction(false); }, 100);
  };

  const toggleLatencySpike = (id: BankId) => setLatencySpikes(prev => ({ ...prev, [id]: !prev[id] }));
  
  const triggerScenario = (scenario: 'latency-spike' | 'gateway-outage' | 'network-degradation') => {
    resetData(); // Start fresh for scenarios
    setTimeout(() => {
        setIsRunning(true);
        switch (scenario) {
            case 'latency-spike':
                // Simulate HDFC gateway experiencing high latency
                setLatencySpikes(prev => ({ ...prev, HDFC: true }));
                // Manually trigger agent check after some transactions have built up
                setTimeout(() => checkForAnomalies(), SIMULATION_TICK_MS * 10);
                break;
            case 'gateway-outage':
                // Simulate HDFC gateway experiencing an outage
                setOutages(prev => ({ ...prev, HDFC: true }));
                setTimeout(() => checkForAnomalies(), SIMULATION_TICK_MS * 10);
                break;
            case 'network-degradation':
                // For simulation, network degradation will manifest as an HDFC gateway issue
                // that the AI *reasons* is network related and proposes a network fallback
                setOutages(prev => ({ ...prev, HDFC: true })); // Gateway fails
                // The AI's prompt will guide it to suggest network fallback in its reasoning
                setTimeout(() => checkForAnomalies(), SIMULATION_TICK_MS * 10);
                break;
            default:
                break;
        }
    }, 100);
  };

  const resetData = () => {
    setTransactions([]);
    setRerouteRules(new Map());
    setAiAnalysis(null);
    setCheckoutStatus('idle');
    setCheckoutRetryCount(0);
    setApprovalRequest(null);
    setIgnoredAlerts(new Map());
    setInterventionHistory([]);
    setOutages({ HDFC: false, ICICI: false, SBI: false, AXIS: false });
    setLatencySpikes({ HDFC: false, ICICI: false, SBI: false, AXIS: false });
    tickRef.current = 0;
  };

  return (
    <div className="min-h-screen bg-[#020617] text-gray-300 font-sans flex flex-col overflow-hidden">
      
      {/* HEADER */}
      <header className="h-16 border-b border-gray-800 bg-[#0f172a] flex items-center justify-between px-6 z-50">
          <div className="flex items-center gap-3">
              <div className="bg-indigo-600 p-2 rounded-lg">
                  <Waves className="text-white" size={20} />
              </div>
              <h1 className="text-xl font-bold text-white tracking-tight">PayGate</h1>
          </div>
          <div className="flex items-center gap-6">
              <div className="flex items-center gap-4 text-xs font-mono text-gray-500">
                  <span className="flex items-center gap-2"><LayoutDashboard size={14} /> OPS VIEW</span>
                  <span className="h-4 w-[1px] bg-gray-700" />
                  <span className="text-gray-400">{new Date(now).toLocaleTimeString()}</span>
              </div>
              <div className="flex items-center gap-3">
                 <button className="p-2 text-gray-400 hover:text-white transition-colors relative">
                    <Siren size={20} />
                    {approvalRequest && <span className="absolute -top-1 -right-1 flex h-3 w-3"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span><span className="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span></span>}
                    {activeOutageCount > 0 && <span className="absolute top-2 right-2 w-2 h-2 bg-red-500 rounded-full animate-pulse" />}
                 </button>
                 <button className="p-2 text-gray-400 hover:text-white transition-colors">
                    <Settings2 size={20} />
                 </button>
                 <div className="w-8 h-8 rounded-full bg-gray-700 flex items-center justify-center text-xs font-bold text-white">
                    JS
                 </div>
              </div>
          </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        
        {/* SIDEBAR */}
        <aside className="w-80 bg-[#0b0f19] border-r border-gray-800 flex flex-col overflow-y-auto">
            <div className="p-6 border-b border-gray-800">
                <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Settings2 size={14} /> Simulation Context
                </h2>
                <div className="flex items-center justify-between bg-gray-900 p-3 rounded-lg border border-gray-800 mb-4">
                    <span className="text-sm font-medium text-gray-300">System Status</span>
                    <div className="flex gap-2">
                        <button onClick={() => setIsRunning(!isRunning)} className={`p-1.5 rounded ${isRunning ? 'text-emerald-400 bg-emerald-500/10' : 'text-gray-500 hover:text-white'}`}>
                            {isRunning ? <PauseCircle size={18} /> : <PlayCircle size={18} />}
                        </button>
                        <button onClick={resetData} className="p-1.5 rounded text-gray-500 hover:text-white hover:bg-white/5">
                            <RotateCcw size={18} />
                        </button>
                    </div>
                </div>

                {/* New: Max Redirect Percentage Control */}
                <div className="bg-gray-900/50 p-2 rounded-lg border border-gray-700 relative mb-4">
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                        <span>Max Redirect %</span>
                        <span className="font-mono">{maxRedirectPercentage}%</span>
                    </div>
                    <input 
                        type="range" 
                        min="10" 
                        max="100" 
                        step="10" 
                        value={maxRedirectPercentage}
                        onChange={(e) => setMaxRedirectPercentage(parseInt(e.target.value))}
                        className="w-full h-1.5 bg-gray-700 rounded-lg appearance-none cursor-pointer range-sm accent-indigo-500"
                    />
                </div>

                <CheckoutWidget 
                    onPay={handleManualPay} 
                    status={checkoutStatus} 
                    retryCount={checkoutRetryCount}
                    // activeRoute now reflects the currently targeted gateway for the manual transaction
                    activeRoute={rerouteRules.get('HDFC')?.targetBank || 'HDFC'}
                    isRerouted={rerouteRules.has('HDFC')}
                />
            </div>

            <div className="p-6 border-b border-gray-800">
                <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Flame size={14} /> Chaos Injection (Gateways)
                </h2>
                <div className="space-y-4">
                    {BANK_LIST.map(id => ( // CONCEPTUAL: Iterate through Payment Gateways
                        <div key={id} className="bg-gray-900/50 p-3 rounded-lg border border-gray-800 group hover:border-gray-700 transition-all">
                            <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: STATIC_BANKS[id].color }} />
                                    <span className="text-sm font-bold text-gray-300">{STATIC_BANKS[id].name.replace(' Gateway', '')}</span> {/* Display cleaner name */}
                                </div>
                                <div className="flex gap-1">
                                    <button 
                                        onClick={() => toggleLatencySpike(id)}
                                        className={`p-1.5 rounded ${latencySpikes[id] ? 'bg-amber-500 text-black' : 'text-gray-600 hover:bg-gray-800'}`}
                                        title="Simulate Latency Spike"
                                    >
                                        <Timer size={14} />
                                    </button>
                                    <button 
                                        onClick={() => toggleOutage(id)}
                                        className={`p-1.5 rounded ${outages[id] ? 'bg-red-500 text-white' : 'text-gray-600 hover:bg-gray-800'}`}
                                        title="Simulate Gateway Outage"
                                    >
                                        <PowerIcon active={outages[id]} />
                                    </button>
                                </div>
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-gray-600 font-mono">
                                <div className="flex gap-2">
                                    <span>SR: {(bankConfigs[id].baseSuccessRate * 100).toFixed(0)}%</span>
                                    <span>LAT: {bankConfigs[id].baseLatency}ms</span>
                                </div>
                                {/* Show active reroute indicator (from this failing gateway) */}
                                {rerouteRules.has(id) && (
                                    <div className="flex items-center gap-1 text-blue-400">
                                        <Split size={10} />
                                        <span>Rerouting to {rerouteRules.get(id)?.targetBank}</span>
                                        <button onClick={() => handleRevertRule(id)} className="ml-1 hover:text-white" title="Revert Reroute"><X size={10}/></button>
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Demo Scenarios */}
            <div className="p-6">
                <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Handshake size={14} /> Demo Scenarios
                </h2>
                <div className="space-y-3">
                    <button 
                        onClick={() => triggerScenario('latency-spike')}
                        className="w-full text-left py-2 px-3 rounded-lg bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs font-medium flex items-center gap-2"
                    >
                        <TimerReset size={14} /> HDFC Gateway Latency Spike
                    </button>
                    <button 
                        onClick={() => triggerScenario('gateway-outage')}
                        className="w-full text-left py-2 px-3 rounded-lg bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs font-medium flex items-center gap-2"
                    >
                        <Router size={14} /> HDFC Gateway Outage
                    </button>
                    <button 
                        onClick={() => triggerScenario('network-degradation')}
                        className="w-full text-left py-2 px-3 rounded-lg bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs font-medium flex items-center gap-2"
                    >
                        <Network size={14} /> HDFC Network Degradation
                    </button>
                </div>
            </div>
        </aside>

        {/* MAIN DASHBOARD */}
        <main className="flex-1 overflow-y-auto p-8 relative">
            
            {/* METRICS ROW */}
            <div className="grid grid-cols-4 gap-6 mb-8 h-32">
                <StatsCard 
                    label="Success Rate" 
                    value={`${systemMetrics.sr.toFixed(2)}%`} 
                    trend={systemMetrics.sr > 90 ? 'up' : 'down'}
                    subValue={systemMetrics.sr > 90 ? "1.2% vs last hour" : "4.5% vs last hour"}
                    color={systemMetrics.sr > 90 ? 'emerald' : 'rose'}
                    icon={<ShieldCheck size={20} />}
                />
                <StatsCard 
                    label="Avg Latency" 
                    value={`${systemMetrics.lat.toFixed(0)}ms`} 
                    trend={systemMetrics.lat < 1000 ? 'up' : 'down'}
                    subValue={systemMetrics.lat < 1000 ? "12ms vs last hour" : "350ms vs last hour"}
                    color={systemMetrics.lat < 1000 ? 'blue' : 'amber'}
                    icon={<Activity size={20} />}
                />
                <StatsCard 
                    label="Processed (1h)" 
                    value={(systemMetrics.count * 12).toLocaleString()} 
                    trend="neutral"
                    subValue="Volume steady"
                    color="blue"
                    icon={<Server size={20} />}
                />
                <StatsCard 
                    label="Active Incidents" 
                    value={activeOutageCount} 
                    alertCount={activeOutageCount}
                    color={activeOutageCount > 0 ? 'rose' : 'emerald'}
                    icon={<AlertTriangle size={20} />}
                />
            </div>

            <div className="grid grid-cols-3 gap-8">
                
                {/* LEFT COL (2/3): Chart & Logs */}
                <div className="col-span-2 space-y-8">
                    
                    {/* CHART */}
                    <div className="bg-[#111827] border border-gray-800 rounded-xl p-6 h-96 relative overflow-hidden">
                        <div className="flex justify-between items-center mb-6">
                            <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2">
                                <Activity size={16} className="text-blue-500" /> Latency Trend (Real-time)
                            </h3>
                        </div>
                        <div className="w-full h-full pb-8">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={chartData}>
                                    <defs>
                                        <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor={activeOutageCount > 0 ? '#ef4444' : '#10b981'} stopOpacity={0.2}/>
                                            <stop offset="95%" stopColor={activeOutageCount > 0 ? '#ef4444' : '#10b981'} stopOpacity={0}/>
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
                                    <XAxis dataKey="name" hide />
                                    <YAxis hide domain={[0, 3000]} />
                                    <Tooltip 
                                        contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', color: '#f3f4f6' }}
                                        itemStyle={{ color: '#e5e7eb' }}
                                        labelStyle={{ display: 'none' }}
                                    />
                                    <Area 
                                        type="monotone" 
                                        dataKey="latency" 
                                        stroke={activeOutageCount > 0 ? '#ef4444' : '#10b981'} 
                                        strokeWidth={2}
                                        fill="url(#chartFill)" 
                                        animationDuration={300}
                                    />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* LIVE PAYMENT STREAM */}
                    <div className="bg-[#111827] border border-gray-800 rounded-xl overflow-hidden">
                        <div className="px-6 py-4 border-b border-gray-800 flex items-center gap-2">
                            <CreditCard size={16} className="text-blue-500" />
                            <h3 className="text-sm font-bold text-gray-300 uppercase tracking-wide">Live Payment Stream</h3>
                        </div>
                        <div className="max-h-96 overflow-y-auto">
                            {transactions.slice().reverse().map(t => {
                                const details = getMockDetails(t.id);
                                return (
                                <div key={t.id} className="flex items-center justify-between p-4 border-b border-gray-800/50 hover:bg-gray-800/30 transition-colors group">
                                    <div className="flex items-center gap-4">
                                        <div className={`w-10 h-10 rounded-full flex items-center justify-center ${t.success ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-500'}`}>
                                            {t.success ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span className="font-bold text-white">₹{details.amount.toFixed(2)}</span>
                                                <span className="text-gray-500 text-sm">• {details.merchant}</span>
                                            </div>
                                            <div className="text-xs font-mono text-gray-600 group-hover:text-gray-500 transition-colors">
                                                ID: {t.id}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className={`text-sm font-bold ${t.latency > 1500 ? 'text-amber-500' : 'text-gray-400'}`}>
                                            {t.latency}ms
                                        </div>
                                        <div className="text-xs text-gray-600">
                                            Gateway: {t.bankId} {t.isRerouted && <span className="text-amber-400">(Rerouted from {t.originalBankId})</span>}
                                        </div>
                                        <div className="text-xs text-gray-600">
                                            {new Date(t.timestamp).toLocaleTimeString()}
                                        </div>
                                    </div>
                                </div>
                            )})}
                        </div>
                    </div>
                </div>

                {/* RIGHT COL (1/3): Agent Intelligence */}
                <div className="space-y-6">
                    
                    {/* AGENT STATE CARD */}
                    <div className="bg-[#1e293b] border border-gray-700 rounded-xl p-6 relative overflow-hidden transition-all duration-300">
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-sm font-bold text-white uppercase tracking-widest flex items-center gap-2">
                                <BrainCircuit size={18} className="text-indigo-400" /> Agent Cognitive State
                            </h3>
                            {/* DEMO: This indicates the AI is actively reasoning */}
                            {isGeneratingProposal && <Loader2 size={16} className="animate-spin text-indigo-400" title="AI is reasoning..." />}
                        </div>

                        {approvalRequest ? (
                            <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
                                {/* DEMO: Highlights a pending critical decision requiring human input */}
                                <div className="flex items-center gap-2 text-blue-400">
                                    <span className="relative flex h-3 w-3">
                                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                                      <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span>
                                    </span>
                                    <span className="text-sm font-bold tracking-wide">HUMAN INTERVENTION REQUIRED</span>
                                    <span className="ml-auto text-xs font-mono text-gray-500">{new Date(approvalRequest.timestamp).toLocaleTimeString()}</span>
                                </div>

                                <div className="space-y-2">
                                    <span className="text-xs font-bold text-gray-500 uppercase flex items-center gap-1">
                                        <Search size={12} /> Agent Analysis (OBSERVE → REASON → DECIDE)
                                    </span>
                                    {/* DEMO: AI's structured reasoning is displayed here. AI does not act directly. */}
                                    <div className="bg-[#111827] border border-gray-700 p-3 rounded-lg text-sm text-gray-300 italic border-l-2 border-l-amber-500">
                                        <pre className="whitespace-pre-wrap font-sans text-xs">{approvalRequest.analysis}</pre>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <span className="text-xs font-bold text-gray-500 uppercase flex items-center gap-1">
                                        <Zap size={12} /> Proposed Action
                                    </span>
                                    {approvalRequest.options.slice(0, 1).map((opt, i) => (
                                        <div key={i} className="bg-emerald-900/10 border border-emerald-500/30 p-4 rounded-lg">
                                            <div className="flex justify-between items-center mb-2">
                                                <h4 className="font-bold text-emerald-400 text-sm">
                                                    {opt.decisionType === 'RECOMMEND_GATEWAY_REDIRECTION' && <span className="flex items-center gap-2"><Route size={16}/> Gateway Redirection</span>}
                                                    {opt.decisionType === 'RECOMMEND_NETWORK_FALLBACK' && <span className="flex items-center gap-2"><Waypoints size={16}/> Network Fallback</span>}
                                                </h4>
                                                <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded">Action Ready</span>
                                            </div>
                                            
                                            <div className="grid grid-cols-2 gap-2 mb-3">
                                                {opt.fromGateway && (
                                                    <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded">
                                                        <span className="text-[10px] text-gray-400 block uppercase">From Gateway</span>
                                                        <span className="text-sm font-bold text-white">{opt.fromGateway}</span>
                                                    </div>
                                                )}
                                                {opt.bankId && ( // bankId here is the targetGateway
                                                    <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded">
                                                        <span className="text-[10px] text-gray-400 block uppercase">To Gateway</span>
                                                        <span className="text-sm font-bold text-white">{opt.bankId}</span>
                                                    </div>
                                                )}
                                                {opt.fromNetwork && (
                                                     <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded">
                                                        <span className="text-[10px] text-gray-400 block uppercase">From Network</span>
                                                        <span className="text-sm font-bold text-white">{opt.fromNetwork}</span>
                                                    </div>
                                                )}
                                                {opt.toNetwork && (
                                                     <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded">
                                                        <span className="text-[10px] text-gray-400 block uppercase">To Network</span>
                                                        <span className="text-sm font-bold text-white">{opt.toNetwork}</span>
                                                    </div>
                                                )}
                                                <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded">
                                                    <span className="text-[10px] text-gray-400 block uppercase">Traffic Split</span>
                                                    <span className="text-sm font-bold text-white">{opt.percentage}%</span>
                                                </div>
                                                <div className="bg-emerald-500/5 border border-emerald-500/10 p-2 rounded col-span-2">
                                                    <span className="text-[10px] text-gray-400 block uppercase">Duration</span>
                                                    <span className="text-sm font-bold text-white">{opt.durationMinutes} Minutes</span>
                                                </div>
                                            </div>

                                            {/* DEMO: Human controls the final action (ACT step) */}
                                            <div className="flex gap-2">
                                                <button 
                                                    onClick={() => handleApplyReroute(approvalRequest.failingBank, opt.bankId, opt.percentage, opt.durationMinutes)}
                                                    className="flex-1 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold py-2 rounded transition-all cursor-pointer z-10"
                                                >
                                                    ACCEPT
                                                </button>
                                                <button 
                                                    onClick={handleRejectProposal}
                                                    className="px-3 bg-gray-700 hover:bg-gray-600 active:bg-gray-800 text-white text-xs font-bold rounded transition-all cursor-pointer z-10"
                                                >
                                                    REJECT
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="h-64 flex flex-col items-center justify-center text-gray-600 space-y-3 opacity-50">
                                <ShieldCheck size={48} className="text-gray-700" />
                                <span className="text-sm font-medium">System Nominal</span>
                                <span className="text-xs">Monitoring 4,200 data points/sec</span>
                            </div>
                        )}
                    </div>

                    {/* INTERVENTION HISTORY */}
                    <div className="bg-[#111827] border border-gray-800 rounded-xl overflow-hidden">
                        <div className="px-6 py-4 border-b border-gray-800">
                             <h3 className="text-sm font-bold text-gray-300 uppercase tracking-wide flex items-center gap-2">
                                <History size={16} /> Intervention History
                             </h3>
                        </div>
                        <div className="p-4 space-y-4">
                            {interventionHistory.length === 0 ? (
                                <p className="text-xs text-gray-600 text-center py-4">No recent interventions</p>
                            ) : (
                                interventionHistory.slice(0, 5).map((hist, i) => (
                                    <div key={i} className="relative pl-4 border-l-2 border-gray-700 animate-in slide-in-from-left-2 fade-in duration-300">
                                        <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${hist.status === 'success' ? 'bg-blue-500' : hist.status === 'failed' ? 'bg-red-500' : 'bg-gray-500'}`} />
                                        <div className="flex justify-between items-start">
                                            <span className="text-xs font-mono text-gray-500">{new Date(hist.time).toLocaleTimeString()}</span>
                                            <span className={`text-[10px] px-1.5 rounded border ${hist.status === 'success' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' : hist.status === 'failed' ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-gray-500/10 text-gray-500 border-gray-500/20'}`}>
                                                {hist.status === 'success' ? 'Applied' : hist.status === 'failed' ? 'Rejected' : 'Expired'}
                                            </span>
                                        </div>
                                        <h4 className="text-sm font-bold text-gray-200 mt-1">{hist.type}</h4>
                                        <p className="text-xs text-gray-500 mt-1 line-clamp-2">{hist.details}</p>
                                        {hist.outcomeScore !== undefined && (
                                          <div className="flex items-center text-xs mt-1">
                                            <span className="text-gray-500 mr-1">Outcome:</span>
                                            {hist.outcomeScore > 0 ? (
                                              <span className="flex items-center text-emerald-400 font-medium">
                                                <ArrowUpRight size={12} className="mr-0.5" /> Positive ({hist.outcomeScore.toFixed(2)})
                                              </span>
                                            ) : hist.outcomeScore < 0 ? (
                                              <span className="flex items-center text-red-400 font-medium">
                                                <ArrowDownRight size={12} className="mr-0.5" /> Negative ({hist.outcomeScore.toFixed(2)})
                                              </span>
                                            ) : (
                                              <span className="flex items-center text-gray-500 font-medium">
                                                <Minus size={12} className="mr-0.5" /> Neutral ({hist.outcomeScore.toFixed(2)})
                                              </span>
                                            )}
                                          </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                </div>
            </div>
        </main>
      </div>
    </div>
  );
};

const PowerIcon = ({ active }: { active: boolean }) => (
    <svg 
        xmlns="http://www.w3.org/2000/svg" 
        width="14" 
        height="14" 
        viewBox="0 0 24 24" 
        fill="none" 
        stroke="currentColor" 
        strokeWidth="2" 
        strokeLinecap="round" 
        strokeLinejoin="round" 
        className={active ? "animate-pulse" : ""}
    >
        <path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path>
        <line x1="12" y1="2" x2="12" y2="12"></line>
    </svg>
);

export default App;