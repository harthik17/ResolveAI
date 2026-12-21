/**
 * ResolveAI Phase 2 — Pure ML Inference & Business-Rule Helpers.
 *
 * All outputs when running without trained Google Colab model artifacts are
 * explicitly flagged `sourceMode: 'pre_training_stub'` and `isArtifactBacked: false`.
 * Deterministic security/urgency & policy guardrails apply on top of model scores.
 */

export const ML_COMPLAINT_CATEGORIES = [
  'Payment',
  'Refund',
  'Delivery',
  'Product',
  'Account',
  'Cancellation',
  'Technical',
  'Returns',
  'Security',
  'General inquiry',
  'Others',
] as const;

export type MLComplaintCategory = (typeof ML_COMPLAINT_CATEGORIES)[number];

export const ML_EMOTIONS = [
  'happy',
  'angry',
  'frustrated',
  'sad',
  'worried',
  'neutral',
  'confused',
] as const;

export type MLEmotion = (typeof ML_EMOTIONS)[number];

export const ML_PRIORITIES = [
  'P1 Critical',
  'P2 High',
  'P3 Medium',
  'P4 Low',
] as const;

export type MLPriority = (typeof ML_PRIORITIES)[number];

export type DissatisfactionRisk = 'low' | 'moderate' | 'high' | 'critical';

export function mapMLPriorityToDb(p: MLPriority): 'critical' | 'high' | 'medium' | 'low' {
  if (p === 'P1 Critical') return 'critical';
  if (p === 'P2 High') return 'high';
  if (p === 'P3 Medium') return 'medium';
  return 'low';
}

export function normalizeDistribution(scores: Record<string, number>): Record<string, number> {
  const entries = Object.entries(scores).map(([k, v]) => [k, Math.max(0.0001, v)] as const);
  const sum = entries.reduce((acc, [, v]) => acc + v, 0);
  const out: Record<string, number> = {};
  for (const [k, v] of entries) {
    out[k] = Number((v / sum).toFixed(4));
  }
  return out;
}

export function classifyComplaintStub(text: string): {
  category: MLComplaintCategory;
  confidence: number;
  isAmbiguous: boolean;
  topCandidates: { category: MLComplaintCategory; probability: number }[];
  sourceMode: 'pre_training_stub';
} {
  const lower = text.toLowerCase();
  const raw: Record<MLComplaintCategory, number> = {
    Payment: 0.2,
    Refund: 0.2,
    Delivery: 0.2,
    Product: 0.2,
    Account: 0.2,
    Cancellation: 0.2,
    Technical: 0.2,
    Returns: 0.2,
    Security: 0.15,
    'General inquiry': 0.25,
    Others: 0.18,
  };

  if (/(hack|unauthorized|stolen|phish|fraud|account takeover|breach|suspicious login|security|scam)/.test(lower)) raw.Security += 4.8;
  if (/(double charge|charged twice|billing|invoice|card declined|payment|3ds|vat|transaction)/.test(lower)) raw.Payment += 4.0;
  if (/(refund|money back|reimburs|credit back|partial refund)/.test(lower)) raw.Refund += 4.4;
  if (/(return label|send back|exchange|rma|returned item|returns policy)/.test(lower)) raw.Returns += 3.6;
  if (/(deliver|shipping|late|delay|package|parcel|tracking|carrier|lost|crushed|label created)/.test(lower) && !/refund/.test(lower)) raw.Delivery += 3.8;
  if (/(cancel|cancellation|stop order|duplicate order)/.test(lower)) raw.Cancellation += 3.8;
  if (/(login|password|reset|locked out|2fa|sign in|account|email change)/.test(lower)) raw.Account += 3.5;
  if (/(error|crash|bug|coupon|promo|safari|chrome|app|checkout|broken link|404|technical|qr code)/.test(lower)) raw.Technical += 3.7;
  if (/(quality|defective|damaged|wrong color|missing|gasket|size|warranty|product|battery)/.test(lower)) raw.Product += 3.4;
  if (/(how do i|when does|availability|cutoff|policy|question|general|info|hours)/.test(lower)) raw['General inquiry'] += 2.6;

  const dist = normalizeDistribution(raw);
  const ranked = (Object.entries(dist) as [MLComplaintCategory, number][])
    .sort((a, b) => b[1] - a[1])
    .map(([category, probability]) => ({ category, probability }));

  const top = ranked[0];
  const isAmbiguous = top.probability < 0.35;
  return {
    category: isAmbiguous ? 'Others' : top.category,
    confidence: top.probability,
    isAmbiguous,
    topCandidates: ranked.slice(0, 3),
    sourceMode: 'pre_training_stub',
  };
}

export function detectEmotionStub(text: string): {
  emotion: MLEmotion;
  confidence: number;
  distribution: Record<MLEmotion, number>;
  sourceMode: 'pre_training_stub';
} {
  const lower = text.toLowerCase();
  const raw: Record<MLEmotion, number> = {
    happy: 0.25,
    angry: 0.2,
    frustrated: 0.25,
    sad: 0.18,
    worried: 0.22,
    neutral: 0.55,
    confused: 0.2,
  };

  if (/(thank|great|awesome|love|happy|appreciate|pleased|perfect|satisfied|quick)/.test(lower)) raw.happy += 2.8;
  if (/(furious|outrage|unacceptable|lawsuit|scam|worst|terrible|angry|horrible|ridiculous)/.test(lower)) raw.angry += 3.4;
  if (/(frustrated|still waiting|again|annoyed|delay|stuck|twice|days ago|never arrived|broken|missing)/.test(lower)) raw.frustrated += 2.7;
  if (/(disappointed|upset|sad|regret|let down|ruined|unfortunate)/.test(lower)) raw.sad += 2.6;
  if (/(worried|anxious|afraid|concerned|fraud|unauthorized|stolen|lost|risk|urgent)/.test(lower)) raw.worried += 2.7;
  if (/(confused|don't understand|unclear|why did|how come|not sure|\?\?)/.test(lower)) raw.confused += 2.6;

  const dist = normalizeDistribution(raw) as Record<MLEmotion, number>;
  const ranked = (Object.entries(dist) as [MLEmotion, number][]).sort((a, b) => b[1] - a[1]);
  return {
    emotion: ranked[0][0],
    confidence: ranked[0][1],
    distribution: dist,
    sourceMode: 'pre_training_stub',
  };
}

export interface PriorityInput {
  text: string;
  category: string;
  emotion: string;
  financialImpactUsd?: number;
  waitingHours?: number;
  previousComplaints?: number;
  unresolvedTickets?: number;
  repeatedAttempts?: number;
}

export function predictPriorityWithRules(input: PriorityInput): {
  priority: MLPriority;
  confidence: number;
  ruleOverrideApplied: boolean;
  ruleReason: string | null;
  factors: string[];
  sourceMode: 'pre_training_stub';
} {
  const lower = input.text.toLowerCase();
  const factors: string[] = [];

  // Deterministic business rules for security & urgent financial/legal threats
  if (
    input.category === 'Security' ||
    /(unauthorized|account takeover|fraud|stolen card|data breach|hacked|identity theft)/.test(lower)
  ) {
    return {
      priority: 'P1 Critical',
      confidence: 1.0,
      ruleOverrideApplied: true,
      ruleReason: 'Deterministic security rule: sensitive security incidents always escalate to P1 Critical with human review.',
      factors: ['Security category or fraud/unauthorized access signal detected'],
      sourceMode: 'pre_training_stub',
    };
  }

  let score = 15;
  if (['Payment', 'Refund'].includes(input.category)) {
    score += 22;
    factors.push(`High-impact category (${input.category})`);
  } else if (['Delivery', 'Cancellation', 'Returns'].includes(input.category)) {
    score += 12;
    factors.push(`Time-sensitive category (${input.category})`);
  }

  if (input.emotion === 'angry') {
    score += 32;
    factors.push('Angry customer emotion detected');
  } else if (input.emotion === 'frustrated' || input.emotion === 'worried') {
    score += 18;
    factors.push(`Elevated emotion (${input.emotion})`);
  }

  const impact = input.financialImpactUsd ?? 0;
  if (impact >= 200) {
    score += 25;
    factors.push(`High financial impact ($${impact})`);
  } else if (impact >= 75) {
    score += 12;
    factors.push(`Moderate financial impact ($${impact})`);
  }

  const wait = input.waitingHours ?? 0;
  if (wait >= 72) {
    score += 24;
    factors.push(`Long wait time (${wait}h)`);
  } else if (wait >= 24) {
    score += 10;
    factors.push(`Extended wait time (${wait}h)`);
  }

  if ((input.unresolvedTickets ?? 0) >= 2) {
    score += 14;
    factors.push(`${input.unresolvedTickets} unresolved tickets`);
  }
  if ((input.repeatedAttempts ?? 0) >= 2) {
    score += 15;
    factors.push(`${input.repeatedAttempts} repeated contact attempts`);
  }
  if (/(double charge|charged twice|immediately|emergency|legal)/.test(lower)) {
    score += 28;
    factors.push('Urgent financial or escalation keyword');
  }

  let priority: MLPriority = 'P4 Low';
  if (score >= 70) priority = 'P1 Critical';
  else if (score >= 48) priority = 'P2 High';
  else if (score >= 28) priority = 'P3 Medium';

  const ruleOverride = /(double charge|charged twice)/.test(lower) && priority !== 'P1 Critical';
  return {
    priority: ruleOverride ? 'P1 Critical' : priority,
    confidence: Number(Math.min(0.89, 0.52 + score / 250).toFixed(2)),
    ruleOverrideApplied: ruleOverride,
    ruleReason: ruleOverride
      ? 'Deterministic billing rule: duplicate charge reports escalate to P1 Critical.'
      : null,
    factors: factors.length ? factors : ['Baseline low-urgency inquiry signals'],
    sourceMode: 'pre_training_stub',
  };
}

export interface CandidateSolutionEvaluation {
  solution: string;
  resolutionProbability: number;
  failureProbability: number;
  policyAllowed: boolean;
  policyNote: string;
  topFactors: string[];
  rank: number;
  isArtifactBacked: false;
}

const DISALLOWED_POLICY_PATTERNS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /(share.*password|send.*cvv|full card number|disable.*2fa.*permanently|bypass verification)/i,
    reason: 'Blocked by security policy: never request passwords, CVV, full card numbers, or bypass identity verification.',
  },
  {
    pattern: /(unlimited refund|refund without verification|1000% refund|waive all fraud checks)/i,
    reason: 'Blocked by refund policy: refunds require order/warehouse or ledger verification first.',
  },
];

export function evaluateCandidateSolutionsStub(params: {
  complaintText: string;
  category: string;
  emotion: string;
  attemptedSolutions?: string;
  failedAttempts?: number;
  candidates: string[];
}): {
  evaluations: CandidateSolutionEvaluation[];
  recommendedNextAction: string;
  dataReadinessNotice: string;
} {
  const attemptedLower = (params.attemptedSolutions ?? '').toLowerCase();
  const penalty = Math.min(0.28, (params.failedAttempts ?? 0) * 0.08);

  const rawEvals = params.candidates
    .map((c) => c.trim())
    .filter(Boolean)
    .map((solution) => {
      const solLower = solution.toLowerCase();
      const violation = DISALLOWED_POLICY_PATTERNS.find((p) => p.pattern.test(solLower));
      if (violation) {
        return {
          solution,
          resolutionProbability: 0,
          failureProbability: 1,
          policyAllowed: false,
          policyNote: violation.reason,
          topFactors: ['Policy guardrail triggered'],
          rank: 99,
          isArtifactBacked: false as const,
        };
      }

      let prob = 0.56 - penalty;
      const factors: string[] = [];

      if (params.category === 'Refund' && /(warehouse|scan|verify|ledger|manual refund|30-day)/.test(solLower)) {
        prob += 0.24;
        factors.push('Matches verified refund playbook steps');
      } else if (params.category === 'Delivery' && /(trace|carrier|reship|credit|tracking)/.test(solLower)) {
        prob += 0.22;
        factors.push('Matches carrier trace / delivery SLA playbook');
      } else if (params.category === 'Payment' && /(transaction|reversal|gateway|ledger|pending auth|vat|invoice)/.test(solLower)) {
        prob += 0.23;
        factors.push('Targets billing ledger reconciliation');
      } else if (params.category === 'Cancellation' && /(dispatch|fulfillment|cancel before)/.test(solLower)) {
        prob += 0.22;
        factors.push('Directly addresses fulfillment dispatch window');
      } else if (params.category === 'Security' && /(lock account|reset password|2fa|fraud team)/.test(solLower)) {
        prob += 0.25;
        factors.push('Follows account protection protocol');
      } else if (/(escalat|human|specialist)/.test(solLower)) {
        prob += 0.14;
        factors.push('Escalation reduces repeat friction');
      }

      if (params.emotion === 'angry' && /(apolog|credit|expedit|manual|priority)/.test(solLower)) {
        prob += 0.08;
        factors.push('Acknowledges high-frustration tone');
      }
      if (attemptedLower && attemptedLower.includes(solLower.slice(0, 14))) {
        prob -= 0.22;
        factors.push('Similar action already attempted');
      }
      if ((params.failedAttempts ?? 0) > 0) {
        factors.push(`${params.failedAttempts} prior failed attempt(s)`);
      }

      const clamped = Number(Math.max(0.08, Math.min(0.92, prob)).toFixed(3));
      return {
        solution,
        resolutionProbability: clamped,
        failureProbability: Number((1 - clamped).toFixed(3)),
        policyAllowed: true,
        policyNote: 'Compliant with starter e-commerce policy rules.',
        topFactors: factors.length ? factors : ['Baseline pre-training heuristic'],
        rank: 0,
        isArtifactBacked: false as const,
      };
    });

  rawEvals.sort((a, b) => {
    if (a.policyAllowed !== b.policyAllowed) return a.policyAllowed ? -1 : 1;
    return b.resolutionProbability - a.resolutionProbability;
  });

  rawEvals.forEach((ev, idx) => {
    ev.rank = idx + 1;
  });

  const best = rawEvals.find((e) => e.policyAllowed);
  return {
    evaluations: rawEvals,
    recommendedNextAction: best
      ? best.solution
      : 'No policy-compliant solution found — escalate to a senior support lead.',
    dataReadinessNotice:
      'Simulator is running on Phase 2 pre-training heuristics. Train Model 4 in Google Colab (05_resolution_simulator.ipynb) and record real ticket outcomes to enable calibrated XGBoost probabilities.',
  };
}

export function predictSatisfactionStub(params: {
  emotion: string;
  responseTimeMinutes?: number;
  waitingHours?: number;
  messageCount?: number;
  resolutionProbability?: number;
  escalated?: boolean;
  priorRatingAvg?: number;
}): {
  satisfactionProbability: number;
  dissatisfactionRisk: DissatisfactionRisk;
  predictedCategory: 'Satisfied' | 'Neutral' | 'At Risk' | 'Dissatisfied';
  alertMessage: string | null;
  factors: string[];
  sourceMode: 'pre_training_stub';
} {
  let score = 0.72;
  const factors: string[] = [];

  if (params.emotion === 'happy') {
    score += 0.2;
    factors.push('Positive customer emotion');
  } else if (params.emotion === 'angry') {
    score -= 0.42;
    factors.push('Angry emotion elevates dissatisfaction risk');
  } else if (params.emotion === 'frustrated') {
    score -= 0.24;
    factors.push('Frustrated emotion detected');
  } else if (params.emotion === 'worried' || params.emotion === 'sad') {
    score -= 0.16;
    factors.push(`Concerned tone (${params.emotion})`);
  } else if (params.emotion === 'confused') {
    score -= 0.08;
    factors.push('Customer shows confusion');
  }

  if ((params.waitingHours ?? 0) >= 48) {
    score -= 0.15;
    factors.push(`Long waiting duration (${params.waitingHours}h)`);
  }
  if ((params.responseTimeMinutes ?? 0) >= 120) {
    score -= 0.1;
    factors.push(`Slow first response (${params.responseTimeMinutes} min)`);
  }
  if ((params.messageCount ?? 0) >= 8) {
    score -= 0.08;
    factors.push(`High back-and-forth count (${params.messageCount} msgs)`);
  }
  if (params.escalated) {
    score -= 0.07;
    factors.push('Ticket required escalation');
  }
  if (typeof params.resolutionProbability === 'number') {
    score += (params.resolutionProbability - 0.5) * 0.25;
    factors.push(`Estimated resolution probability ${Math.round(params.resolutionProbability * 100)}%`);
  }
  if (typeof params.priorRatingAvg === 'number' && params.priorRatingAvg > 0) {
    score += (params.priorRatingAvg - 3.5) * 0.05;
  }

  const prob = Number(Math.max(0.05, Math.min(0.97, score)).toFixed(3));
  let risk: DissatisfactionRisk = 'low';
  let category: 'Satisfied' | 'Neutral' | 'At Risk' | 'Dissatisfied' = 'Satisfied';
  let alertMessage: string | null = null;

  if (prob < 0.35) {
    risk = 'critical';
    category = 'Dissatisfied';
    alertMessage = 'High dissatisfaction risk — consider proactive recovery, expedited resolution, or supervisor review.';
  } else if (prob < 0.55) {
    risk = 'high';
    category = 'At Risk';
    alertMessage = 'Customer is at risk of leaving a low rating — acknowledge delay and confirm a concrete next step.';
  } else if (prob < 0.72) {
    risk = 'moderate';
    category = 'Neutral';
  }

  return {
    satisfactionProbability: prob,
    dissatisfactionRisk: risk,
    predictedCategory: category,
    alertMessage,
    factors: factors.length ? factors : ['Baseline interaction signals'],
    sourceMode: 'pre_training_stub',
  };
}
