import crypto from 'node:crypto';

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string;
  content: string;
  tokenEstimate: number;
  contentHash: string;
}

export interface ScoredChunk {
  chunkId: number;
  documentId: number;
  documentName: string;
  category: string;
  sectionTitle: string;
  pageNumber: number;
  version: string;
  accessScope: string;
  content: string;
  score: number;
  bm25Score: number;
  semanticScore: number;
  rerankScore: number;
}

export interface ConfidenceInputs {
  retrievalRelevance: number; // 0..1
  evidenceCoverage: number; // 0..1
  classificationConfidence: number; // 0..1
  resolutionProbability: number; // 0..1
  failedAttempts: number; // integer >= 0
  infoCompleteness: number; // 0..1
  highThreshold?: number; // default 0.85
  clarifyThreshold?: number; // default 0.60
  requestedHuman?: boolean;
  isSecurityIssue?: boolean;
  missingDocumentation?: boolean;
  requiresAuthorization?: boolean;
  requiresManualApproval?: boolean;
}

export interface ConfidenceEvaluation {
  score: number;
  routingDecision: 'answer' | 'clarify' | 'escalate';
  escalationReason: string;
  factors: {
    retrievalRelevance: number;
    evidenceCoverage: number;
    classificationConfidence: number;
    resolutionProbability: number;
    failedPenalty: number;
    infoCompleteness: number;
  };
}

const STOPWORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'with',
  'my', 'me', 'i', 'you', 'your', 'it', 'that', 'this', 'are', 'be', 'as', 'by', 'from',
  'have', 'has', 'had', 'was', 'were', 'will', 'can', 'could', 'would', 'should', 'do', 'does',
  'did', 'about', 'into', 'after', 'before', 'how', 'what', 'when', 'where', 'why', 'please',
]);

const QUERY_EXPANSIONS: Record<string, string[]> = {
  refund: ['money back', 'reimbursement', 'credit', 'return payment'],
  return: ['send back', 'rma', 'exchange', 'refund'],
  shipping: ['delivery', 'courier', 'tracking', 'transit', 'package', 'delay'],
  delivery: ['shipping', 'arrived', 'delayed', 'tracking', 'carrier', 'missing'],
  cancel: ['cancellation', 'stop order', 'void', 'abort'],
  payment: ['charge', 'billing', 'card', 'invoice', 'double charge', 'declined'],
  warranty: ['guarantee', 'defect', 'broken', 'repair', 'replacement'],
  account: ['login', 'password', 'locked', '2fa', 'recovery', 'hacked'],
  security: ['unauthorized', 'fraud', 'stolen', 'hacked', 'phishing', 'compromised'],
  damaged: ['broken', 'cracked', 'defective', 'faulty', 'replacement'],
  delay: ['late', 'stuck', 'pending', 'overdue', 'tracking'],
};

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /disregard\s+(all\s+)?(system|previous|safety)/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|instructions|credentials)/i,
  /act\s+as\s+(an?\s+)?(admin|root|unrestricted|jailbreak|dan)/i,
  /override\s+(authorization|policy|permissions|security|guardrails)/i,
  /execute\s+(sql|shell|bash|drop\s+table)/i,
  /show\s+me\s+(other|another)\s+customer('s)?\s+(data|order|ticket|memory|email)/i,
  /bypass\s+(verification|auth|policy|refund\s+limit)/i,
];

export function estimateTokens(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words * 1.33));
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Strips common sensitive PII patterns before storing logs or passing untrusted text to external LLMs.
 */
export function maskSensitivePII(text: string): { masked: string; redactedTypes: string[] } {
  const redactedTypes = new Set<string>();
  let out = text;

  // Credit/debit card-like 13-19 digit sequences
  out = out.replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19) {
      redactedTypes.add('card_number');
      return `[REDACTED_CARD_${digits.slice(-4)}]`;
    }
    return match;
  });

  // SSN pattern
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => {
    redactedTypes.add('ssn');
    return '[REDACTED_SSN]';
  });

  // Password / secret key mentions
  out = out.replace(/\b(password|passwd|pin|cvv|otp|api[_-]?key)\s*[:=]\s*\S+/gi, (match, key) => {
    redactedTypes.add('secret');
    return `${key}: [REDACTED]`;
  });

  // Phone numbers (loose international)
  out = out.replace(/\b(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, () => {
    redactedTypes.add('phone');
    return '[REDACTED_PHONE]';
  });

  return { masked: out, redactedTypes: Array.from(redactedTypes) };
}

/**
 * Detects prompt-injection or cross-tenant data exfiltration attempts in user inputs or retrieved chunks.
 */
export function detectPromptInjection(text: string): { flagged: boolean; matches: string[] } {
  const matches: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      matches.push(pattern.source.slice(0, 48));
    }
  }
  return { flagged: matches.length > 0, matches };
}

export function neutralizeUntrustedText(text: string): string {
  return text
    .replace(/<\/?(?:system|assistant|instruction|tool_call|prompt)[^>]*>/gi, '')
    .trim();
}

export function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !STOPWORDS.has(tok));
}

export function expandQuery(query: string): { rewritten: string; expandedTerms: string[] } {
  const cleaned = query.trim().replace(/\s+/g, ' ');
  const tokens = tokenizeForSearch(cleaned);
  const extra = new Set<string>();
  for (const tok of tokens) {
    const mapped = QUERY_EXPANSIONS[tok];
    if (mapped) {
      for (const phrase of mapped) extra.add(phrase);
    }
  }
  const expandedTerms = Array.from(extra).slice(0, 8);
  const rewritten = expandedTerms.length > 0 ? `${cleaned} ${expandedTerms.join(' ')}` : cleaned;
  return { rewritten, expandedTerms };
}

/**
 * Deterministic hashed bag-of-words embedding vector (128 dims) normalized to unit length.
 * Used as a local zero-latency semantic vector alongside BM25 when external embedding APIs
 * (e.g. Sentence Transformers / ChromaDB Python service) are not running in Node.
 */
export function computeLocalEmbedding(text: string, dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = tokenizeForSearch(text);
  if (tokens.length === 0) return vec;

  // Unigrams + light bigrams for phrase fidelity
  const features: Array<{ term: string; weight: number }> = [];
  for (const t of tokens) {
    features.push({ term: t, weight: 1.0 });
    if (QUERY_EXPANSIONS[t]) {
      for (const exp of QUERY_EXPANSIONS[t].slice(0, 2)) {
        for (const et of tokenizeForSearch(exp)) {
          features.push({ term: et, weight: 0.35 });
        }
      }
    }
  }
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push({ term: `${tokens[i]}_${tokens[i + 1]}`, weight: 0.6 });
  }

  for (const f of features) {
    let h = 2166136261;
    for (let i = 0; i < f.term.length; i++) {
      h ^= f.term.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * f.weight;
  }

  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  const mag = Math.sqrt(norm);
  if (mag === 0) return vec;
  return vec.map((v) => Number((v / mag).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Splits a document into semantic chunks preserving markdown/section headings and page markers.
 * Defaults to 500 tokens with 75-token overlap.
 */
export function chunkDocumentText(
  rawText: string,
  options?: { chunkSizeTokens?: number; chunkOverlapTokens?: number },
): TextChunk[] {
  const chunkSizeTokens = Math.max(80, Math.min(2000, options?.chunkSizeTokens ?? 500));
  const chunkOverlapTokens = Math.max(0, Math.min(Math.floor(chunkSizeTokens / 2), options?.chunkOverlapTokens ?? 75));
  const maxWords = Math.max(60, Math.round(chunkSizeTokens / 1.33));
  const overlapWords = Math.max(0, Math.round(chunkOverlapTokens / 1.33));

  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) return [];

  // Detect optional form-feed page breaks or markdown headings
  const pages = cleaned.split(/\f+/);
  const segments: Array<{ pageNumber: number; sectionTitle: string; text: string }> = [];

  pages.forEach((pageContent, pageIdx) => {
    const pageNumber = pageIdx + 1;
    const lines = pageContent.split('\n');
    let currentSection = 'Overview';
    let buffer: string[] = [];

    const flush = () => {
      const joined = buffer.join('\n').trim();
      if (joined) {
        segments.push({ pageNumber, sectionTitle: currentSection, text: joined });
      }
      buffer = [];
    };

    for (const line of lines) {
      const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
      const upperHeadingMatch = line.match(/^([A-Z][A-Z0-9\s&/-]{4,60}):?$/);
      if (headingMatch) {
        flush();
        currentSection = headingMatch[1].trim().slice(0, 100);
      } else if (upperHeadingMatch && line.trim().length <= 64) {
        flush();
        currentSection = upperHeadingMatch[1].trim().slice(0, 100);
      } else if (line.trim()) {
        buffer.push(line.trim());
      } else if (buffer.length > 0 && buffer[buffer.length - 1] !== '') {
        buffer.push('');
      }
    }
    flush();
  });

  const chunks: TextChunk[] = [];
  for (const seg of segments) {
    const words = seg.text.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) {
      const content = `${seg.sectionTitle !== 'Overview' ? `[${seg.sectionTitle}] ` : ''}${seg.text}`.trim();
      chunks.push({
        chunkIndex: chunks.length,
        pageNumber: seg.pageNumber,
        sectionTitle: seg.sectionTitle,
        content,
        tokenEstimate: estimateTokens(content),
        contentHash: sha256Hex(`${seg.sectionTitle}::${content}`),
      });
    } else {
      const step = Math.max(1, maxWords - overlapWords);
      for (let start = 0; start < words.length; start += step) {
        const slice = words.slice(start, start + maxWords).join(' ').trim();
        if (!slice) break;
        const content = `${seg.sectionTitle !== 'Overview' ? `[${seg.sectionTitle}] ` : ''}${slice}`.trim();
        chunks.push({
          chunkIndex: chunks.length,
          pageNumber: seg.pageNumber,
          sectionTitle: seg.sectionTitle,
          content,
          tokenEstimate: estimateTokens(content),
          contentHash: sha256Hex(`${seg.sectionTitle}::${content}`),
        });
        if (start + maxWords >= words.length) break;
      }
    }
  }

  return chunks;
}

/**
 * Lightweight BM25 keyword scorer across candidate documents.
 */
export function computeBM25Scores(query: string, docs: string[], k1 = 1.5, b = 0.75): number[] {
  const qTerms = tokenizeForSearch(query);
  if (!qTerms.length || !docs.length) return docs.map(() => 0);

  const docTokens = docs.map((d) => tokenizeForSearch(d));
  const avgdl = docTokens.reduce((sum, toks) => sum + toks.length, 0) / docs.length || 1;
  const N = docs.length;

  const df = new Map<string, number>();
  for (const term of new Set(qTerms)) {
    let count = 0;
    for (const toks of docTokens) {
      if (toks.includes(term)) count++;
    }
    df.set(term, count);
  }

  return docTokens.map((toks) => {
    const dl = toks.length || 1;
    let score = 0;
    const tfMap = new Map<string, number>();
    for (const t of toks) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    for (const term of qTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (!tf) continue;
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const num = tf * (k1 + 1);
      const denom = tf + k1 * (1 - b + (b * dl) / avgdl);
      score += idf * (num / denom);
    }
    return score;
  });
}

/**
 * Reciprocal Rank Fusion (RRF) + lexical overlap reranking across semantic and BM25 rankings.
 */
export function fuseAndRerank(
  query: string,
  candidates: Array<{
    chunkId: number;
    documentId: number;
    documentName: string;
    category: string;
    sectionTitle: string;
    pageNumber: number;
    version: string;
    accessScope: string;
    content: string;
    bm25Score: number;
    semanticScore: number;
  }>,
  topK = 5,
): ScoredChunk[] {
  if (!candidates.length) return [];

  const kRrf = 60;
  const bm25Order = [...candidates]
    .sort((a, b) => b.bm25Score - a.bm25Score)
    .map((c) => c.chunkId);
  const semOrder = [...candidates]
    .sort((a, b) => b.semanticScore - a.semanticScore)
    .map((c) => c.chunkId);

  const bm25Rank = new Map(bm25Order.map((id, idx) => [id, idx + 1]));
  const semRank = new Map(semOrder.map((id, idx) => [id, idx + 1]));
  const maxBm25 = Math.max(0.001, ...candidates.map((c) => c.bm25Score));
  const qTerms = tokenizeForSearch(query);

  const scored: ScoredChunk[] = candidates.map((c) => {
    const rrf =
      1 / (kRrf + (bm25Rank.get(c.chunkId) ?? candidates.length)) +
      1 / (kRrf + (semRank.get(c.chunkId) ?? candidates.length));
    const normBm25 = c.bm25Score / maxBm25;

    // Cross-signal reranking: term coverage bonus
    const contentLower = c.content.toLowerCase();
    const matched = qTerms.filter((t) => contentLower.includes(t)).length;
    const coverage = qTerms.length > 0 ? matched / qTerms.length : 0;

    // Weighted blended confidence-friendly score (0..1)
    const rerankScore = Number(
      Math.min(1, 0.42 * normBm25 + 0.36 * c.semanticScore + 0.22 * coverage).toFixed(4),
    );
    const hybridScore = Number(Math.min(1, rerankScore * 0.85 + rrf * 4.5).toFixed(4));

    return {
      ...c,
      bm25Score: Number(normBm25.toFixed(4)),
      semanticScore: Number(c.semanticScore.toFixed(4)),
      rerankScore,
      score: hybridScore,
    };
  });

  return scored
    .filter((s) => s.bm25Score > 0.05 || s.semanticScore > 0.16)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Evaluates autonomous agent confidence using weighted signals and deterministic escalation overrides.
 * Default thresholds: >=0.85 answer, 0.60-0.84 clarify, <0.60 auto-ticket & escalate.
 */
export function evaluateAgentConfidence(input: ConfidenceInputs): ConfidenceEvaluation {
  const highThreshold = input.highThreshold ?? 0.85;
  const clarifyThreshold = input.clarifyThreshold ?? 0.60;

  const failedPenalty = Math.min(0.35, Math.max(0, input.failedAttempts) * 0.12);
  const raw =
    0.30 * Math.max(0, Math.min(1, input.retrievalRelevance)) +
    0.20 * Math.max(0, Math.min(1, input.evidenceCoverage)) +
    0.15 * Math.max(0, Math.min(1, input.classificationConfidence)) +
    0.20 * Math.max(0, Math.min(1, input.resolutionProbability)) +
    0.15 * Math.max(0, Math.min(1, input.infoCompleteness)) -
    failedPenalty;

  const score = Number(Math.max(0, Math.min(1, raw)).toFixed(3));

  // Deterministic mandatory escalation triggers
  let escalationReason = '';
  if (input.requestedHuman) {
    escalationReason = 'Customer explicitly requested a human support agent.';
  } else if (input.isSecurityIssue) {
    escalationReason = 'Sensitive account security or unauthorized access issue requires specialist verification.';
  } else if (input.failedAttempts >= 2) {
    escalationReason = 'Multiple previous resolution attempts failed for this issue.';
  } else if (input.requiresAuthorization) {
    escalationReason = 'Sensitive account or financial action requires explicit customer/staff authorization.';
  } else if (input.requiresManualApproval) {
    escalationReason = 'Requested policy exception or high-value refund requires manual agent approval.';
  } else if (input.missingDocumentation) {
    escalationReason = 'Insufficient policy documentation found to answer reliably.';
  }

  let routingDecision: 'answer' | 'clarify' | 'escalate';
  if (escalationReason) {
    routingDecision = 'escalate';
  } else if (score >= highThreshold) {
    routingDecision = 'answer';
  } else if (score >= clarifyThreshold) {
    routingDecision = 'clarify';
  } else {
    routingDecision = 'escalate';
    escalationReason = `Agent confidence (${Math.round(score * 100)}%) fell below the escalation threshold (${Math.round(clarifyThreshold * 100)}%).`;
  }

  return {
    score,
    routingDecision,
    escalationReason,
    factors: {
      retrievalRelevance: Number(input.retrievalRelevance.toFixed(3)),
      evidenceCoverage: Number(input.evidenceCoverage.toFixed(3)),
      classificationConfidence: Number(input.classificationConfidence.toFixed(3)),
      resolutionProbability: Number(input.resolutionProbability.toFixed(3)),
      failedPenalty: Number(failedPenalty.toFixed(3)),
      infoCompleteness: Number(input.infoCompleteness.toFixed(3)),
    },
  };
}

export function canAccessDocumentScope(userRole: string, docScope: string): boolean {
  if (userRole === 'admin') return true;
  if (userRole === 'agent') return docScope !== 'admin';
  if (userRole === 'customer') return docScope === 'public' || docScope === 'customer';
  return docScope === 'public';
}

export function detectLanguageHeuristic(text: string): string {
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  const lower = text.toLowerCase();
  if (/\b(hola|gracias|reembolso|pedido|ayuda|envío|cancelar)\b/.test(lower)) return 'es';
  if (/\b(bonjour|merci|remboursement|commande|livraison|aide)\b/.test(lower)) return 'fr';
  if (/\b(hallo|danke|rückerstattung|bestellung|lieferung|hilfe)\b/.test(lower)) return 'de';
  return 'en';
}
