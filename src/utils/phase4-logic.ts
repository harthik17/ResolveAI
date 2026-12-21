import { computeLocalEmbedding, cosineSimilarity, maskSensitivePII, sha256Hex } from './rag-logic.ts';

export type SupportedLanguage = 'en' | 'te' | 'hi' | 'ta' | 'es' | 'fr' | 'de';

export const LANGUAGE_LABELS: Record<SupportedLanguage, { label: string; bcp47: string; native: string }> = {
  en: { label: 'English', bcp47: 'en-US', native: 'English' },
  te: { label: 'Telugu', bcp47: 'te-IN', native: 'తెలుగు' },
  hi: { label: 'Hindi', bcp47: 'hi-IN', native: 'हिन्दी' },
  ta: { label: 'Tamil', bcp47: 'ta-IN', native: 'தமிழ்' },
  es: { label: 'Spanish', bcp47: 'es-ES', native: 'Español' },
  fr: { label: 'French', bcp47: 'fr-FR', native: 'Français' },
  de: { label: 'German', bcp47: 'de-DE', native: 'Deutsch' },
};

/**
 * Detects language (including mixed-language code-switching across English + Telugu/Hindi/Tamil).
 */
export function detectMultilingualText(text: string): {
  primaryLanguage: SupportedLanguage;
  detectedLanguages: SupportedLanguage[];
  isMixedLanguage: boolean;
} {
  const langs: SupportedLanguage[] = [];
  if (/[\u0C00-\u0C7F]/.test(text)) langs.push('te');
  if (/[\u0B80-\u0BFF]/.test(text)) langs.push('ta');
  if (/[\u0900-\u097F]/.test(text)) langs.push('hi');
  if (/[a-zA-Z]{2,}/.test(text)) {
    const low = text.toLowerCase();
    if (/\b(hola|gracias|reembolso|pedido|ayuda|envío)\b/.test(low)) langs.push('es');
    else if (/\b(bonjour|merci|remboursement|commande|livraison)\b/.test(low)) langs.push('fr');
    else if (/\b(hallo|danke|rückerstattung|bestellung|lieferung)\b/.test(low)) langs.push('de');
    else langs.push('en');
  }
  const unique = Array.from(new Set(langs));
  const primary = unique[0] || 'en';
  return {
    primaryLanguage: primary,
    detectedLanguages: unique.length ? unique : ['en'],
    isMixedLanguage: unique.length > 1,
  };
}

/**
 * Extracts immutable entities (order IDs, ticket codes, currency amounts, dates)
 * to verify preservation during multilingual translation.
 */
export function extractPreservableEntities(text: string): string[] {
  const out = new Set<string>();
  const matches = [
    ...(text.match(/\b(?:ORD|RES)-\d{4}(?:-\d{3,6})?\b/gi) ?? []),
    ...(text.match(/\bORD-\d{3,6}\b/gi) ?? []),
    ...(text.match(/[$€₹£]\s?\d+(?:[.,]\d{1,2})?/g) ?? []),
    ...(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []),
    ...(text.match(/\b(?:AeroSound|CloudBrew|TrailPulse|ErgoDesk)\b/gi) ?? []),
  ];
  for (const m of matches) out.add(m.trim());
  return Array.from(out);
}

export function verifyEntitiesPreserved(sourceText: string, translatedText: string): {
  preserved: boolean;
  missing: string[];
} {
  const entities = extractPreservableEntities(sourceText);
  const lowTarget = translatedText.toLowerCase();
  const missing = entities.filter((e) => !lowTarget.includes(e.toLowerCase()));
  return { preserved: missing.length === 0, missing };
}

/**
 * Clusters semantically similar complaint texts using greedy cosine-similarity clustering
 * (lightweight CPU equivalent to DBSCAN for zero-dependency live Node scans).
 */
export interface ClusterItem {
  id: number;
  customerId: number;
  category: string;
  text: string;
  createdAt: Date;
}

export interface ComplaintCluster {
  clusterKey: string;
  category: string;
  items: ClusterItem[];
  affectedCustomers: number;
  firstDetectedAt: Date;
  representativeText: string;
}

export function clusterComplaints(items: ClusterItem[], similarityThreshold = 0.34): ComplaintCluster[] {
  const clusters: Array<{ category: string; centroid: number[]; items: ClusterItem[] }> = [];

  for (const item of items) {
    const vec = computeLocalEmbedding(`${item.category} ${item.text}`);
    let bestIdx = -1;
    let bestSim = 0;

    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i].category !== item.category) continue;
      const sim = cosineSimilarity(vec, clusters[i].centroid);
      if (sim >= similarityThreshold && sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const c = clusters[bestIdx];
      c.items.push(item);
      // Update running centroid average
      const n = c.items.length;
      c.centroid = c.centroid.map((v, k) => (v * (n - 1) + vec[k]) / n);
    } else {
      clusters.push({ category: item.category, centroid: vec, items: [item] });
    }
  }

  return clusters.map((c) => {
    const customerSet = new Set(c.items.map((x) => x.customerId));
    const sorted = [...c.items].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const keySeed = `${c.category}::${sorted[0].text.toLowerCase().slice(0, 48)}`;
    return {
      clusterKey: `inc_${sha256Hex(keySeed).slice(0, 12)}`,
      category: c.category,
      items: sorted,
      affectedCustomers: customerSet.size,
      firstDetectedAt: sorted[0].createdAt,
      representativeText: sorted[0].text,
    };
  });
}

/**
 * Computes rolling-baseline anomaly score and incident severity.
 */
export function scoreIncidentAnomaly(params: {
  currentCount: number;
  baselineAvg: number;
  affectedCustomers: number;
  category: string;
}): { anomalyScore: number; severity: 'low' | 'medium' | 'high' | 'critical'; isAnomaly: boolean } {
  const safeBaseline = Math.max(0.5, params.baselineAvg);
  const ratio = params.currentCount / safeBaseline;
  const anomalyScore = Number(Math.min(1, Math.max(0, (ratio - 1) / 3)).toFixed(3));
  const isAnomaly = params.currentCount >= 2 && (ratio >= 1.4 || params.affectedCustomers >= 2);

  let severity: 'low' | 'medium' | 'high' | 'critical' = 'low';
  if (params.category === 'Security' || (ratio >= 3 && params.affectedCustomers >= 3) || params.currentCount >= 8) {
    severity = 'critical';
  } else if (ratio >= 2 || params.affectedCustomers >= 3 || params.currentCount >= 4) {
    severity = 'high';
  } else if (isAnomaly) {
    severity = 'medium';
  }

  return { anomalyScore, severity, isAnomaly };
}

/**
 * Checks whether an alert is currently suppressed by its cooldown window.
 */
export function isAlertInCooldown(lastAlertedAt: Date | null, cooldownMinutes: number, now = new Date()): boolean {
  if (!lastAlertedAt) return false;
  return now.getTime() - lastAlertedAt.getTime() < cooldownMinutes * 60_000;
}

/**
 * Calculates knowledge gap impact score (0..100) and priority.
 */
export function scoreKnowledgeGap(params: {
  frequency: number;
  affectedCustomers: number;
  docCoverageScore: number; // 0..1 (lower = bigger gap)
  escalationRate: number; // 0..1
}): { impactScore: number; priority: 'low' | 'medium' | 'high' | 'critical' } {
  const freqNorm = Math.min(1, params.frequency / 10);
  const custNorm = Math.min(1, params.affectedCustomers / 6);
  const missingNorm = 1 - Math.max(0, Math.min(1, params.docCoverageScore));
  const escNorm = Math.max(0, Math.min(1, params.escalationRate));

  const raw = (0.30 * freqNorm + 0.25 * custNorm + 0.25 * missingNorm + 0.20 * escNorm) * 100;
  const impactScore = Number(raw.toFixed(1));
  const priority =
    impactScore >= 75 ? 'critical' : impactScore >= 55 ? 'high' : impactScore >= 35 ? 'medium' : 'low';
  return { impactScore, priority };
}

/**
 * Validates and PII-masks a feedback training record prior to human verification.
 */
export function sanitizeFeedbackRecord(rawText: string): {
  maskedText: string;
  dedupHash: string;
  qualityPassed: boolean;
  reason: string;
} {
  const trimmed = rawText.trim();
  const masked = maskSensitivePII(trimmed).masked;
  const normalized = masked.toLowerCase().replace(/\s+/g, ' ');
  const qualityPassed = normalized.length >= 12 && !/^(ok|hi|yes|no|thanks|good|bad)$/i.test(normalized);
  return {
    maskedText: masked.slice(0, 2000),
    dedupHash: sha256Hex(normalized),
    qualityPassed,
    reason: qualityPassed ? 'ok' : 'Text too short or low-information for model retraining.',
  };
}

/**
 * Computes Brier Score (probability calibration) and drift status for predicted vs actual outcomes.
 */
export function computeCalibrationMetrics(pairs: Array<{ predicted: number; actual: boolean }>): {
  brierScore: number | null;
  accuracy: number | null;
  sampleCount: number;
  driftStatus: 'insufficient_data' | 'well_calibrated' | 'watch' | 'drift_detected';
} {
  if (!pairs.length) {
    return { brierScore: null, accuracy: null, sampleCount: 0, driftStatus: 'insufficient_data' };
  }
  let sqErr = 0;
  let correct = 0;
  for (const p of pairs) {
    const y = p.actual ? 1 : 0;
    const prob = Math.max(0, Math.min(1, p.predicted));
    sqErr += (prob - y) * (prob - y);
    if ((prob >= 0.5) === p.actual) correct++;
  }
  const brierScore = Number((sqErr / pairs.length).toFixed(4));
  const accuracy = Number((correct / pairs.length).toFixed(4));
  const driftStatus =
    pairs.length < 5
      ? 'insufficient_data'
      : brierScore <= 0.18
        ? 'well_calibrated'
        : brierScore <= 0.28
          ? 'watch'
          : 'drift_detected';
  return { brierScore, accuracy, sampleCount: pairs.length, driftStatus };
}

/**
 * Generates a minimal valid single-page PDF Buffer from plain text lines (zero external deps).
 */
export function buildSimplePdfBuffer(title: string, lines: string[]): Buffer {
  const escapePdf = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[^\x20-\x7E]/g, ' ');
  const contentLines = [
    'BT',
    '/F1 16 Tf',
    '48 756 Td',
    `(${escapePdf(title)}) Tj`,
    '/F1 10 Tf',
    '0 -22 Td',
    ...lines.slice(0, 42).flatMap((line) => [`(${escapePdf(line.slice(0, 96))}) Tj`, '0 -15 Td']),
    'ET',
  ].join('\n');

  const objs: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(contentLines, 'utf8')} >>\nstream\n${contentLines}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}
