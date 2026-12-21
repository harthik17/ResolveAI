import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, isNotNull, or } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  aiPredictions,
  conversations,
  emotionEvents,
  feedback,
  messages,
  modelMetrics,
  modelVersions,
  resolutionSimulations,
  tickets,
} from '../src/db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from './auth.ts';
import { ensureSeeded } from './seed.ts';
import {
  classifyComplaintStub,
  detectEmotionStub,
  evaluateCandidateSolutionsStub,
  mapMLPriorityToDb,
  predictPriorityWithRules,
  predictSatisfactionStub,
} from '../src/utils/ml-logic.ts';

export const aiRouter = Router();

const ARTIFACTS_ROOT = path.resolve(process.cwd(), 'models', 'artifacts');

interface ArtifactMeta {
  taskType: string;
  version: string;
  framework: string;
  artifactPath: string;
  loadedAt: string;
  isAvailable: boolean;
  notes: string;
}

const PHASE2_MODEL_SPECS: {
  taskType: string;
  name: string;
  artifactDir: string;
  framework: string;
  notebook: string;
  cpuRamNote: string;
  description: string;
}[] = [
  {
    taskType: 'complaint_classification',
    name: 'Model 1 — Automatic Complaint Classifier (mBERT)',
    artifactDir: 'complaint_classifier',
    framework: 'PyTorch / Hugging Face mBERT',
    notebook: 'notebooks/02_complaint_classification.ipynb',
    cpuRamNote: '~700 MB RAM (FP32 CPU) / ~400 MB (dynamic INT8)',
    description:
      'Classifies complaints into 11 e-commerce categories with confidence scoring and unknown/ambiguous fallback.',
  },
  {
    taskType: 'emotion_detection',
    name: 'Model 2 — Customer Emotion Detector (mBERT)',
    artifactDir: 'emotion_detector',
    framework: 'PyTorch / Hugging Face mBERT',
    notebook: 'notebooks/03_emotion_detection.ipynb',
    cpuRamNote: '~700 MB RAM (FP32 CPU) / ~400 MB (dynamic INT8)',
    description:
      'Detects 7 customer emotions with calibrated probability distributions and tracks shifts across conversations.',
  },
  {
    taskType: 'priority_prediction',
    name: 'Model 3 — Intelligent Priority Predictor (XGBoost)',
    artifactDir: 'priority_predictor',
    framework: 'XGBoost + Sentence Transformers',
    notebook: 'notebooks/04_priority_prediction.ipynb',
    cpuRamNote: '~180 MB RAM (embedding model shared singleton)',
    description:
      'Predicts P1 Critical to P4 Low urgency using embeddings + structured signals with deterministic security rules.',
  },
  {
    taskType: 'resolution_prediction',
    name: 'Model 4 — AI Resolution Simulator (XGBoost)',
    artifactDir: 'resolution_simulator',
    framework: 'XGBoost + Policy Guardrails',
    notebook: 'notebooks/05_resolution_simulator.ipynb',
    cpuRamNote: '~120 MB RAM (tabular + shared MiniLM embeddings)',
    description:
      'Scores candidate resolution actions with calibrated-style resolution vs failure probabilities and policy checks.',
  },
  {
    taskType: 'satisfaction_prediction',
    name: 'Model 5 — Customer Satisfaction Predictor (XGBoost)',
    artifactDir: 'satisfaction_predictor',
    framework: 'XGBoost',
    notebook: 'notebooks/06_satisfaction_prediction.ipynb',
    cpuRamNote: '~80 MB RAM (lightweight tabular XGBoost)',
    description:
      'Forecasts CSAT probability and dissatisfaction risk tiers to alert support agents before final ratings.',
  },
];

// Lazy singleton cache — never hits disk on every inference call
let artifactCache: Map<string, ArtifactMeta> | null = null;
let modelVersionIdCache: Map<string, number> | null = null;

function inspectArtifactsOnce(forceReload = false): Map<string, ArtifactMeta> {
  if (artifactCache && !forceReload) return artifactCache;
  const map = new Map<string, ArtifactMeta>();
  for (const spec of PHASE2_MODEL_SPECS) {
    const dirPath = path.join(ARTIFACTS_ROOT, spec.artifactDir);
    const metaPath = path.join(dirPath, 'metadata.json');
    if (fs.existsSync(metaPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
          version?: string;
          framework?: string;
          notes?: string;
        };
        map.set(spec.taskType, {
          taskType: spec.taskType,
          version: raw.version || '2.0.0',
          framework: raw.framework || spec.framework,
          artifactPath: path.relative(process.cwd(), dirPath),
          loadedAt: new Date().toISOString(),
          isAvailable: true,
          notes: raw.notes || 'Trained artifact metadata detected.',
        });
        continue;
      } catch {
        // Fall through to unavailable status if metadata file is unreadable
      }
    }
    map.set(spec.taskType, {
      taskType: spec.taskType,
      version: '0.2-pretraining',
      framework: spec.framework,
      artifactPath: path.relative(process.cwd(), dirPath),
      loadedAt: new Date().toISOString(),
      isAvailable: false,
      notes: `Awaiting Google Colab training artifact (${spec.notebook}).`,
    });
  }
  artifactCache = map;
  return map;
}

async function getModelVersionId(taskType: string): Promise<number | null> {
  if (!modelVersionIdCache) {
    const rows = await db
      .select({ id: modelVersions.id, taskType: modelVersions.taskType })
      .from(modelVersions);
    modelVersionIdCache = new Map(rows.map((r) => [r.taskType, r.id]));
  }
  return modelVersionIdCache.get(taskType) ?? null;
}

async function ensureAccessToTicketOrConvo(
  user: NonNullable<AuthRequest['authUser']>,
  ticketId?: number | null,
  conversationId?: number | null,
): Promise<boolean> {
  if (user.role === 'agent' || user.role === 'admin') return true;
  if (ticketId) {
    const [t] = await db
      .select({ customerId: tickets.customerId })
      .from(tickets)
      .where(eq(tickets.id, ticketId))
      .limit(1);
    if (!t || t.customerId !== user.id) return false;
  }
  if (conversationId) {
    const [c] = await db
      .select({ userId: conversations.userId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!c || c.userId !== user.id) return false;
  }
  return true;
}

function defaultCandidatesForCategory(category: string): string[] {
  const map: Record<string, string[]> = {
    Refund: [
      'Verify warehouse return scan and issue manual refund to original payment method',
      'Issue 10% courtesy store credit while refund clears bank ledger',
      'Escalate refund ticket to billing specialist with proof of return',
    ],
    Delivery: [
      'Open carrier trace and send updated delivery ETA within 24 hours',
      'Dispatch replacement shipment via priority courier if scan stays stalled',
      'Offer expedited shipping fee refund plus proactive tracking alerts',
    ],
    Payment: [
      'Check payment gateway ledger and release duplicate pending authorization',
      'Send itemized VAT invoice and confirm settlement transaction ID',
      'Escalate to payment operations team for chargeback verification',
    ],
    Cancellation: [
      'Check fulfillment dispatch status and cancel before carrier handoff',
      'Provide prepaid return label if parcel has already left warehouse',
    ],
    Security: [
      'Lock account immediately, force password reset, enable 2FA, and escalate to fraud team',
      'Verify recent sign-in sessions and revoke unauthorized tokens',
    ],
    Returns: [
      'Generate prepaid RMA return label and verify 30-day eligibility',
      'Arrange direct replacement exchange for damaged or wrong item',
    ],
    Technical: [
      'Capture browser/device logs and escalate reproducible checkout bug to engineering',
      'Clear stale cart session and apply promo code manually for customer',
    ],
    Product: [
      'Verify SKU warranty coverage and dispatch replacement part or unit',
      'Offer partial refund credit or prepaid return exchange',
    ],
    Account: [
      'Send secure password reset link and verify email ownership',
      'Escalate account access lockout to identity verification specialist',
    ],
  };
  return (
    map[category] ?? [
      'Acknowledge issue clearly and provide verified policy guidance',
      'Escalate ticket to a human support specialist for tailored follow-up',
      'Request missing order details so support can investigate promptly',
    ]
  );
}

// Protect all /api/ai/* routes with authentication
aiRouter.use(requireAuth);

// ==================== MODEL REGISTRY & STATUS ====================
aiRouter.get('/models', async (_req, res) => {
  try {
    await ensureSeeded();
    const artifacts = inspectArtifactsOnce();
    const dbModels = await db.select().from(modelVersions).orderBy(modelVersions.id);

    const phase2Models = PHASE2_MODEL_SPECS.map((spec) => {
      const meta = artifacts.get(spec.taskType)!;
      const dbRow = dbModels.find((m) => m.taskType === spec.taskType);
      return {
        id: dbRow?.id ?? null,
        taskType: spec.taskType,
        name: spec.name,
        version: meta.version,
        framework: spec.framework,
        notebook: spec.notebook,
        artifactPath: meta.artifactPath,
        isArtifactBacked: meta.isAvailable,
        sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
        statusLabel: meta.isAvailable ? 'Trained artifact ready' : 'Awaiting Colab training',
        cpuRamNote: spec.cpuRamNote,
        description: spec.description,
        accuracyNote: dbRow?.accuracyNote ?? meta.notes,
        isActive: dbRow?.isActive ?? false,
      };
    });

    const roadmapModels = dbModels
      .filter((m) => !PHASE2_MODEL_SPECS.some((s) => s.taskType === m.taskType))
      .map((m) => ({
        id: m.id,
        taskType: m.taskType,
        name: m.name,
        version: m.version,
        stage: m.stage,
        isActive: m.isActive,
        accuracyNote: m.accuracyNote,
        description: m.description,
      }));

    res.json({
      runtimeNote:
        'Live app runs Node/Express inference with lazy singleton caching. Heavy mBERT/XGBoost GPU training runs in Google Colab notebooks; Python FastAPI mirror lives at backend/app/routers/ai.py.',
      hardwareTarget: 'Intel Core i7 / 16 GB RAM CPU inference (Colab GPU for training)',
      models: phase2Models,
      roadmapModels,
    });
  } catch (err) {
    console.error('AI models list error:', err);
    res.status(500).json({ error: 'Unable to load AI model registry.' });
  }
});

aiRouter.post('/models/reload', requireRole('admin'), (_req, res) => {
  const map = inspectArtifactsOnce(true);
  res.json({
    reloaded: true,
    count: map.size,
    availableArtifacts: Array.from(map.values()).filter((m) => m.isAvailable).length,
  });
});

// ==================== GENUINE METRICS ONLY ====================
aiRouter.get('/metrics', async (_req, res) => {
  try {
    const [metricRows, predStatsRows, simOutcomeRows, totalPredCountRows] = await Promise.all([
      db
        .select({
          id: modelMetrics.id,
          modelVersionId: modelMetrics.modelVersionId,
          modelName: modelVersions.name,
          taskType: modelVersions.taskType,
          splitName: modelMetrics.splitName,
          modelKind: modelMetrics.modelKind,
          metricName: modelMetrics.metricName,
          metricValue: modelMetrics.metricValue,
          notes: modelMetrics.notes,
          isVerifiedArtifact: modelMetrics.isVerifiedArtifact,
          createdAt: modelMetrics.createdAt,
        })
        .from(modelMetrics)
        .innerJoin(modelVersions, eq(modelMetrics.modelVersionId, modelVersions.id))
        .orderBy(desc(modelMetrics.createdAt)),
      db
        .select({
          predictionType: aiPredictions.predictionType,
          sourceMode: aiPredictions.sourceMode,
          total: count(),
        })
        .from(aiPredictions)
        .groupBy(aiPredictions.predictionType, aiPredictions.sourceMode),
      db
        .select({
          total: count(),
        })
        .from(resolutionSimulations)
        .where(isNotNull(resolutionSimulations.actualOutcome)),
      db.select({ total: count() }).from(aiPredictions),
    ]);

    const verifiedMetrics = metricRows.filter((m) => m.isVerifiedArtifact);
    res.json({
      hasVerifiedMetrics: verifiedMetrics.length > 0,
      statusMessage:
        verifiedMetrics.length > 0
          ? 'Showing genuinely measured evaluation metrics recorded from training runs.'
          : 'No verified training metrics recorded yet. Run notebooks/07_model_evaluation.ipynb in Google Colab and upload the exported metrics JSON to populate benchmark scores.',
      metrics: metricRows,
      runtimeStats: {
        totalPredictionsLogged: Number(totalPredCountRows[0]?.total ?? 0),
        labelledOutcomesCollected: Number(simOutcomeRows[0]?.total ?? 0),
        breakdown: predStatsRows.map((r) => ({
          predictionType: r.predictionType,
          sourceMode: r.sourceMode,
          count: Number(r.total),
        })),
      },
    });
  } catch (err) {
    console.error('AI metrics error:', err);
    res.status(500).json({ error: 'Unable to load evaluation metrics.' });
  }
});

// ==================== RECENT PREDICTIONS (ADMIN) ====================
aiRouter.get('/predictions/recent', requireRole('admin'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: aiPredictions.id,
        ticketId: aiPredictions.ticketId,
        ticketCode: tickets.ticketCode,
        conversationId: aiPredictions.conversationId,
        predictionType: aiPredictions.predictionType,
        predictedValue: aiPredictions.predictedValue,
        confidenceScore: aiPredictions.confidenceScore,
        probabilityDistribution: aiPredictions.probabilityDistribution,
        sourceMode: aiPredictions.sourceMode,
        latencyMs: aiPredictions.latencyMs,
        modelVersionStr: aiPredictions.modelVersionStr,
        isDemoPlaceholder: aiPredictions.isDemoPlaceholder,
        explanation: aiPredictions.explanation,
        createdAt: aiPredictions.createdAt,
      })
      .from(aiPredictions)
      .leftJoin(tickets, eq(aiPredictions.ticketId, tickets.id))
      .orderBy(desc(aiPredictions.createdAt))
      .limit(40);

    res.json({ predictions: rows });
  } catch (err) {
    console.error('Recent predictions error:', err);
    res.status(500).json({ error: 'Unable to load prediction history.' });
  }
});

// ==================== TICKET & CONVERSATION ML HISTORY ====================
aiRouter.get('/tickets/:id/history', requireRole('agent', 'admin'), async (req, res) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId)) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  try {
    const [ticketRow] = await db
      .select({ id: tickets.id, conversationId: tickets.conversationId })
      .from(tickets)
      .where(eq(tickets.id, ticketId))
      .limit(1);
    if (!ticketRow) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    const [predictions, emotions, simulations] = await Promise.all([
      db
        .select()
        .from(aiPredictions)
        .where(eq(aiPredictions.ticketId, ticketId))
        .orderBy(desc(aiPredictions.createdAt))
        .limit(30),
      db
        .select()
        .from(emotionEvents)
        .where(
          ticketRow.conversationId
            ? or(eq(emotionEvents.ticketId, ticketId), eq(emotionEvents.conversationId, ticketRow.conversationId))
            : eq(emotionEvents.ticketId, ticketId),
        )
        .orderBy(emotionEvents.createdAt)
        .limit(40),
      db
        .select()
        .from(resolutionSimulations)
        .where(eq(resolutionSimulations.ticketId, ticketId))
        .orderBy(desc(resolutionSimulations.createdAt))
        .limit(30),
    ]);

    res.json({ predictions, emotions, simulations });
  } catch (err) {
    console.error('Ticket ML history error:', err);
    res.status(500).json({ error: 'Unable to load ticket ML history.' });
  }
});

aiRouter.get('/conversations/:id/emotions', async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
  if (!Number.isInteger(convoId)) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, null, convoId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const events = await db
      .select()
      .from(emotionEvents)
      .where(eq(emotionEvents.conversationId, convoId))
      .orderBy(emotionEvents.createdAt);
    res.json({ emotions: events });
  } catch (err) {
    console.error('Conversation emotions error:', err);
    res.status(500).json({ error: 'Unable to load conversation emotion timeline.' });
  }
});

// ==================== MODEL 1: COMPLAINT CLASSIFICATION ====================
const classifySchema = z.object({
  text: z.string().min(3).max(5000),
  ticketId: z.number().int().optional(),
  conversationId: z.number().int().optional(),
});

aiRouter.post('/classify', async (req: AuthRequest, res) => {
  const parsed = classifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide at least 3 characters of complaint text.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, parsed.data.conversationId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const t0 = performance.now();
    const meta = inspectArtifactsOnce().get('complaint_classification')!;
    const result = classifyComplaintStub(parsed.data.text);
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const modelVersionId = await getModelVersionId('complaint_classification');

    const dist: Record<string, number> = {};
    for (const c of result.topCandidates) dist[c.category] = c.probability;

    await db.insert(aiPredictions).values({
      ticketId: parsed.data.ticketId ?? null,
      conversationId: parsed.data.conversationId ?? null,
      modelVersionId,
      predictionType: 'complaint_classification',
      predictedValue: result.category,
      confidenceScore: result.confidence,
      probabilityDistribution: dist,
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      latencyMs,
      modelVersionStr: meta.version,
      isDemoPlaceholder: !meta.isAvailable,
      explanation: result.isAmbiguous
        ? 'Top probability below 0.35 ambiguity threshold — routed to Others for manual review (pre-training fallback).'
        : 'Classified across 11 e-commerce categories using Phase 2 pre-training fallback (train mBERT in Colab).',
    });

    res.json({
      ...result,
      isArtifactBacked: meta.isAvailable,
      modelVersion: meta.version,
      latencyMs,
    });
  } catch (err) {
    console.error('AI classify error:', err);
    res.status(500).json({ error: 'Complaint classification failed.' });
  }
});

// ==================== MODEL 2: EMOTION DETECTION ====================
const emotionSchema = z.object({
  text: z.string().min(2).max(5000),
  ticketId: z.number().int().optional(),
  conversationId: z.number().int().optional(),
  messageId: z.number().int().optional(),
});

aiRouter.post('/emotion', async (req: AuthRequest, res) => {
  const parsed = emotionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide text for emotion detection.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, parsed.data.conversationId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const t0 = performance.now();
    const meta = inspectArtifactsOnce().get('emotion_detection')!;
    const result = detectEmotionStub(parsed.data.text);
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const modelVersionId = await getModelVersionId('emotion_detection');

    await db.insert(aiPredictions).values({
      ticketId: parsed.data.ticketId ?? null,
      conversationId: parsed.data.conversationId ?? null,
      modelVersionId,
      predictionType: 'emotion_detection',
      predictedValue: result.emotion,
      confidenceScore: result.confidence,
      probabilityDistribution: result.distribution,
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      latencyMs,
      modelVersionStr: meta.version,
      isDemoPlaceholder: !meta.isAvailable,
      explanation: '7-class emotion probability distribution (pre-training fallback; awaiting mBERT Colab artifact).',
    });

    if (parsed.data.ticketId || parsed.data.conversationId) {
      await db.insert(emotionEvents).values({
        ticketId: parsed.data.ticketId ?? null,
        conversationId: parsed.data.conversationId ?? null,
        messageId: parsed.data.messageId ?? null,
        emotion: result.emotion,
        confidence: result.confidence,
        distribution: result.distribution,
        modelVersion: meta.version,
        isArtifactBacked: meta.isAvailable,
      });
    }

    res.json({
      ...result,
      isArtifactBacked: meta.isAvailable,
      modelVersion: meta.version,
      latencyMs,
    });
  } catch (err) {
    console.error('AI emotion error:', err);
    res.status(500).json({ error: 'Emotion detection failed.' });
  }
});

// ==================== MODEL 3: PRIORITY PREDICTION ====================
const prioritySchema = z.object({
  text: z.string().min(3).max(5000),
  category: z.string().min(2).max(60).optional(),
  emotion: z.string().min(2).max(40).optional(),
  financialImpactUsd: z.number().min(0).max(1000000).optional(),
  waitingHours: z.number().min(0).max(5000).optional(),
  previousComplaints: z.number().int().min(0).max(1000).optional(),
  unresolvedTickets: z.number().int().min(0).max(1000).optional(),
  repeatedAttempts: z.number().int().min(0).max(100).optional(),
  ticketId: z.number().int().optional(),
});

aiRouter.post('/priority', async (req: AuthRequest, res) => {
  const parsed = prioritySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid priority prediction payload.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, null);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const t0 = performance.now();
    const meta = inspectArtifactsOnce().get('priority_prediction')!;
    const category = parsed.data.category ?? classifyComplaintStub(parsed.data.text).category;
    const emotion = parsed.data.emotion ?? detectEmotionStub(parsed.data.text).emotion;
    const result = predictPriorityWithRules({
      text: parsed.data.text,
      category,
      emotion,
      financialImpactUsd: parsed.data.financialImpactUsd,
      waitingHours: parsed.data.waitingHours,
      previousComplaints: parsed.data.previousComplaints,
      unresolvedTickets: parsed.data.unresolvedTickets,
      repeatedAttempts: parsed.data.repeatedAttempts,
    });
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const modelVersionId = await getModelVersionId('priority_prediction');

    await db.insert(aiPredictions).values({
      ticketId: parsed.data.ticketId ?? null,
      modelVersionId,
      predictionType: 'priority_prediction',
      predictedValue: result.priority,
      confidenceScore: result.confidence,
      probabilityDistribution: {},
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      latencyMs,
      modelVersionStr: meta.version,
      isDemoPlaceholder: !meta.isAvailable,
      explanation: result.ruleReason || result.factors.join('; '),
    });

    res.json({
      ...result,
      dbPriority: mapMLPriorityToDb(result.priority),
      isArtifactBacked: meta.isAvailable,
      modelVersion: meta.version,
      latencyMs,
    });
  } catch (err) {
    console.error('AI priority error:', err);
    res.status(500).json({ error: 'Priority prediction failed.' });
  }
});

// ==================== MODEL 4: RESOLUTION SIMULATOR ====================
const resolutionSchema = z.object({
  complaintText: z.string().min(3).max(5000),
  category: z.string().min(2).max(60).optional(),
  emotion: z.string().min(2).max(40).optional(),
  attemptedSolutions: z.string().max(2000).optional(),
  failedAttempts: z.number().int().min(0).max(20).optional(),
  candidates: z.array(z.string().min(3).max(500)).min(1).max(8),
  ticketId: z.number().int().optional(),
});

aiRouter.post('/resolution', async (req: AuthRequest, res) => {
  const parsed = resolutionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide complaint text and at least one candidate solution.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, null);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const t0 = performance.now();
    const meta = inspectArtifactsOnce().get('resolution_prediction')!;
    const category = parsed.data.category ?? classifyComplaintStub(parsed.data.complaintText).category;
    const emotion = parsed.data.emotion ?? detectEmotionStub(parsed.data.complaintText).emotion;
    const sim = evaluateCandidateSolutionsStub({
      complaintText: parsed.data.complaintText,
      category,
      emotion,
      attemptedSolutions: parsed.data.attemptedSolutions,
      failedAttempts: parsed.data.failedAttempts,
      candidates: parsed.data.candidates,
    });
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const modelVersionId = await getModelVersionId('resolution_prediction');

    const persistedIds: number[] = [];
    if (parsed.data.ticketId) {
      for (const ev of sim.evaluations) {
        const [inserted] = await db
          .insert(resolutionSimulations)
          .values({
            ticketId: parsed.data.ticketId,
            proposedSolution: ev.solution,
            resolutionProbability: ev.resolutionProbability,
            failureProbability: ev.failureProbability,
            policyAllowed: ev.policyAllowed,
            policyNote: ev.policyNote,
            topFactors: ev.topFactors,
            recommendedRank: ev.rank,
            modelVersion: meta.version,
            isArtifactBacked: meta.isAvailable,
          })
          .returning({ id: resolutionSimulations.id });
        persistedIds.push(inserted.id);
      }
    }

    const best = sim.evaluations.find((e) => e.policyAllowed);
    await db.insert(aiPredictions).values({
      ticketId: parsed.data.ticketId ?? null,
      modelVersionId,
      predictionType: 'resolution_prediction',
      predictedValue: best ? best.solution.slice(0, 120) : 'Escalation required (policy guardrail)',
      confidenceScore: best ? best.resolutionProbability : 0,
      probabilityDistribution: best
        ? { resolve: best.resolutionProbability, fail: best.failureProbability }
        : { resolve: 0, fail: 1 },
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      latencyMs,
      modelVersionStr: meta.version,
      isDemoPlaceholder: !meta.isAvailable,
      explanation: sim.dataReadinessNotice,
    });

    res.json({
      evaluations: sim.evaluations.map((ev, idx) => ({
        ...ev,
        id: persistedIds[idx] ?? null,
      })),
      recommendedNextAction: sim.recommendedNextAction,
      dataReadinessNotice: sim.dataReadinessNotice,
      isArtifactBacked: meta.isAvailable,
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      modelVersion: meta.version,
      latencyMs,
    });
  } catch (err) {
    console.error('AI resolution simulator error:', err);
    res.status(500).json({ error: 'Resolution simulation failed.' });
  }
});

// ==================== REAL OUTCOME FEEDBACK LOOP ====================
aiRouter.post('/simulations/:id/outcome', requireRole('agent', 'admin'), async (req, res) => {
  const simId = Number(req.params.id);
  const schema = z.object({ actualOutcome: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(simId) || !parsed.success) {
    res.status(400).json({ error: 'Valid simulation ID and boolean actualOutcome required.' });
    return;
  }
  try {
    const [updated] = await db
      .update(resolutionSimulations)
      .set({ actualOutcome: parsed.data.actualOutcome })
      .where(eq(resolutionSimulations.id, simId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Simulation record not found.' });
      return;
    }
    res.json({ simulation: updated });
  } catch (err) {
    console.error('Record simulation outcome error:', err);
    res.status(500).json({ error: 'Unable to record actual outcome.' });
  }
});

// ==================== MODEL 5: SATISFACTION PREDICTION ====================
const satisfactionSchema = z.object({
  emotion: z.string().min(2).max(40),
  responseTimeMinutes: z.number().min(0).max(50000).optional(),
  waitingHours: z.number().min(0).max(10000).optional(),
  messageCount: z.number().int().min(0).max(5000).optional(),
  resolutionProbability: z.number().min(0).max(1).optional(),
  escalated: z.boolean().optional(),
  priorRatingAvg: z.number().min(0).max(5).optional(),
  ticketId: z.number().int().optional(),
});

aiRouter.post('/satisfaction', async (req: AuthRequest, res) => {
  const parsed = satisfactionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid satisfaction prediction payload.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, null);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const t0 = performance.now();
    const meta = inspectArtifactsOnce().get('satisfaction_prediction')!;
    const result = predictSatisfactionStub(parsed.data);
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const modelVersionId = await getModelVersionId('satisfaction_prediction');

    await db.insert(aiPredictions).values({
      ticketId: parsed.data.ticketId ?? null,
      modelVersionId,
      predictionType: 'satisfaction_prediction',
      predictedValue: result.predictedCategory,
      confidenceScore: result.satisfactionProbability,
      probabilityDistribution: {
        satisfied: result.satisfactionProbability,
        dissatisfied: Number((1 - result.satisfactionProbability).toFixed(3)),
      },
      sourceMode: meta.isAvailable ? 'trained_artifact' : 'pre_training_stub',
      latencyMs,
      modelVersionStr: meta.version,
      isDemoPlaceholder: !meta.isAvailable,
      explanation: result.alertMessage || result.factors.join('; '),
    });

    res.json({
      ...result,
      isArtifactBacked: meta.isAvailable,
      modelVersion: meta.version,
      latencyMs,
    });
  } catch (err) {
    console.error('AI satisfaction error:', err);
    res.status(500).json({ error: 'Satisfaction prediction failed.' });
  }
});

// ==================== UNIFIED 5-MODEL ANALYSIS ====================
const analyzeSchema = z.object({
  text: z.string().min(3).max(5000).optional(),
  ticketId: z.number().int().optional(),
  conversationId: z.number().int().optional(),
  candidates: z.array(z.string().min(3).max(500)).max(8).optional(),
  financialImpactUsd: z.number().min(0).max(1000000).optional(),
  applyToTicket: z.boolean().optional(),
});

aiRouter.post('/analyze', async (req: AuthRequest, res) => {
  const parsed = analyzeSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.text && !parsed.data.ticketId)) {
    res.status(400).json({ error: 'Provide either complaint text or a ticketId.' });
    return;
  }
  try {
    const allowed = await ensureAccessToTicketOrConvo(req.authUser!, parsed.data.ticketId, parsed.data.conversationId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    let text = parsed.data.text ?? '';
    let ticketRow: typeof tickets.$inferSelect | null = null;
    let convoId = parsed.data.conversationId ?? null;
    let waitingHours = 0;
    let responseTimeMinutes = 0;
    let messageCount = 0;
    let priorRatingAvg = 0;
    let unresolvedTickets = 0;

    if (parsed.data.ticketId) {
      const [found] = await db
        .select()
        .from(tickets)
        .where(eq(tickets.id, parsed.data.ticketId))
        .limit(1);
      if (!found) {
        res.status(404).json({ error: 'Ticket not found.' });
        return;
      }
      ticketRow = found;
      if (!text) text = `${found.subject}. ${found.description}`;
      convoId = convoId ?? found.conversationId;
      waitingHours = Math.max(0, Number(((Date.now() - found.createdAt.getTime()) / 3600000).toFixed(1)));
      if (found.firstResponseAt) {
        responseTimeMinutes = Math.max(
          0,
          Number(((found.firstResponseAt.getTime() - found.createdAt.getTime()) / 60000).toFixed(1)),
        );
      }

      const [custRatings, custOpenCount, msgCountRows] = await Promise.all([
        db.select({ rating: feedback.rating }).from(feedback).where(eq(feedback.customerId, found.customerId)),
        db
          .select({ total: count() })
          .from(tickets)
          .where(
            and(
              eq(tickets.customerId, found.customerId),
              or(eq(tickets.status, 'open'), eq(tickets.status, 'in_progress'), eq(tickets.status, 'escalated')),
            ),
          ),
        convoId
          ? db.select({ total: count() }).from(messages).where(eq(messages.conversationId, convoId))
          : Promise.resolve([{ total: 0 }]),
      ]);
      if (custRatings.length) {
        priorRatingAvg = custRatings.reduce((a, b) => a + b.rating, 0) / custRatings.length;
      }
      unresolvedTickets = Number(custOpenCount[0]?.total ?? 0);
      messageCount = Number(msgCountRows[0]?.total ?? 0);
    }

    const t0 = performance.now();
    const artifacts = inspectArtifactsOnce();
    const classification = classifyComplaintStub(text);
    const emotion = detectEmotionStub(text);
    const priority = predictPriorityWithRules({
      text,
      category: classification.category,
      emotion: emotion.emotion,
      financialImpactUsd: parsed.data.financialImpactUsd,
      waitingHours,
      unresolvedTickets,
      repeatedAttempts: messageCount >= 4 ? 2 : 0,
    });
    const candidateList =
      parsed.data.candidates?.length
        ? parsed.data.candidates
        : defaultCandidatesForCategory(classification.category);
    const resolution = evaluateCandidateSolutionsStub({
      complaintText: text,
      category: classification.category,
      emotion: emotion.emotion,
      attemptedSolutions: ticketRow?.attemptedSolutions ?? '',
      failedAttempts: ticketRow?.attemptedSolutions ? 1 : 0,
      candidates: candidateList,
    });
    const bestRes = resolution.evaluations.find((e) => e.policyAllowed);
    const satisfaction = predictSatisfactionStub({
      emotion: emotion.emotion,
      waitingHours,
      responseTimeMinutes,
      messageCount,
      resolutionProbability: bestRes?.resolutionProbability,
      escalated: ticketRow?.status === 'escalated',
      priorRatingAvg,
    });
    const latencyMs = Number((performance.now() - t0).toFixed(2));

    // Persist emotion event + predictions + simulations
    const ticketIdVal = ticketRow?.id ?? null;
    if (ticketIdVal || convoId) {
      await db.insert(emotionEvents).values({
        ticketId: ticketIdVal,
        conversationId: convoId,
        emotion: emotion.emotion,
        confidence: emotion.confidence,
        distribution: emotion.distribution,
        modelVersion: artifacts.get('emotion_detection')!.version,
        isArtifactBacked: artifacts.get('emotion_detection')!.isAvailable,
      });
    }

    const persistedSims: (typeof resolution.evaluations[number] & { id: number | null })[] = [];
    if (ticketIdVal) {
      for (const ev of resolution.evaluations) {
        const [inserted] = await db
          .insert(resolutionSimulations)
          .values({
            ticketId: ticketIdVal,
            proposedSolution: ev.solution,
            resolutionProbability: ev.resolutionProbability,
            failureProbability: ev.failureProbability,
            policyAllowed: ev.policyAllowed,
            policyNote: ev.policyNote,
            topFactors: ev.topFactors,
            recommendedRank: ev.rank,
            modelVersion: artifacts.get('resolution_prediction')!.version,
            isArtifactBacked: artifacts.get('resolution_prediction')!.isAvailable,
          })
          .returning({ id: resolutionSimulations.id });
        persistedSims.push({ ...ev, id: inserted.id });
      }
    } else {
      for (const ev of resolution.evaluations) persistedSims.push({ ...ev, id: null });
    }

    const isStaff = req.authUser!.role === 'agent' || req.authUser!.role === 'admin';
    if (ticketRow && isStaff && parsed.data.applyToTicket) {
      await db
        .update(tickets)
        .set({
          customerEmotion: emotion.emotion,
          ...(priority.ruleOverrideApplied ? { priority: mapMLPriorityToDb(priority.priority) } : {}),
          updatedAt: new Date(),
        })
        .where(eq(tickets.id, ticketRow.id));
    }

    const [clsId, emoId, priId, resId, satId] = await Promise.all([
      getModelVersionId('complaint_classification'),
      getModelVersionId('emotion_detection'),
      getModelVersionId('priority_prediction'),
      getModelVersionId('resolution_prediction'),
      getModelVersionId('satisfaction_prediction'),
    ]);

    await db.insert(aiPredictions).values([
      {
        ticketId: ticketIdVal,
        conversationId: convoId,
        modelVersionId: clsId,
        predictionType: 'complaint_classification',
        predictedValue: classification.category,
        confidenceScore: classification.confidence,
        probabilityDistribution: Object.fromEntries(classification.topCandidates.map((c) => [c.category, c.probability])),
        sourceMode: 'pre_training_stub',
        latencyMs,
        modelVersionStr: artifacts.get('complaint_classification')!.version,
        isDemoPlaceholder: true,
        explanation: classification.isAmbiguous
          ? 'Ambiguous signal (< 0.35 top probability) mapped to Others.'
          : '11-class Phase 2 pre-training fallback (train mBERT in Colab).',
      },
      {
        ticketId: ticketIdVal,
        conversationId: convoId,
        modelVersionId: emoId,
        predictionType: 'emotion_detection',
        predictedValue: emotion.emotion,
        confidenceScore: emotion.confidence,
        probabilityDistribution: emotion.distribution,
        sourceMode: 'pre_training_stub',
        latencyMs,
        modelVersionStr: artifacts.get('emotion_detection')!.version,
        isDemoPlaceholder: true,
        explanation: '7-class emotion detection (pre-training fallback).',
      },
      {
        ticketId: ticketIdVal,
        conversationId: convoId,
        modelVersionId: priId,
        predictionType: 'priority_prediction',
        predictedValue: priority.priority,
        confidenceScore: priority.confidence,
        probabilityDistribution: {},
        sourceMode: 'pre_training_stub',
        latencyMs,
        modelVersionStr: artifacts.get('priority_prediction')!.version,
        isDemoPlaceholder: true,
        explanation: priority.ruleReason || priority.factors.join('; '),
      },
      {
        ticketId: ticketIdVal,
        conversationId: convoId,
        modelVersionId: resId,
        predictionType: 'resolution_prediction',
        predictedValue: bestRes ? bestRes.solution.slice(0, 120) : 'Escalate to senior agent',
        confidenceScore: bestRes?.resolutionProbability ?? 0,
        probabilityDistribution: bestRes
          ? { resolve: bestRes.resolutionProbability, fail: bestRes.failureProbability }
          : { resolve: 0, fail: 1 },
        sourceMode: 'pre_training_stub',
        latencyMs,
        modelVersionStr: artifacts.get('resolution_prediction')!.version,
        isDemoPlaceholder: true,
        explanation: resolution.dataReadinessNotice,
      },
      {
        ticketId: ticketIdVal,
        conversationId: convoId,
        modelVersionId: satId,
        predictionType: 'satisfaction_prediction',
        predictedValue: satisfaction.predictedCategory,
        confidenceScore: satisfaction.satisfactionProbability,
        probabilityDistribution: {
          satisfied: satisfaction.satisfactionProbability,
          dissatisfied: Number((1 - satisfaction.satisfactionProbability).toFixed(3)),
        },
        sourceMode: 'pre_training_stub',
        latencyMs,
        modelVersionStr: artifacts.get('satisfaction_prediction')!.version,
        isDemoPlaceholder: true,
        explanation: satisfaction.alertMessage || satisfaction.factors.join('; '),
      },
    ]);

    const emotionTimeline =
      ticketIdVal || convoId
        ? await db
            .select()
            .from(emotionEvents)
            .where(
              ticketIdVal && convoId
                ? or(eq(emotionEvents.ticketId, ticketIdVal), eq(emotionEvents.conversationId, convoId))
                : ticketIdVal
                  ? eq(emotionEvents.ticketId, ticketIdVal)
                  : eq(emotionEvents.conversationId, convoId!),
            )
            .orderBy(emotionEvents.createdAt)
            .limit(40)
        : [];

    res.json({
      sourceMode: 'pre_training_stub',
      isArtifactBacked: false,
      latencyMs,
      classification,
      emotion,
      priority: { ...priority, dbPriority: mapMLPriorityToDb(priority.priority) },
      resolution: {
        evaluations: persistedSims,
        recommendedNextAction: resolution.recommendedNextAction,
        dataReadinessNotice: resolution.dataReadinessNotice,
      },
      satisfaction,
      emotionTimeline,
    });
  } catch (err) {
    console.error('AI analyze error:', err);
    res.status(500).json({ error: 'Unified ML analysis failed.' });
  }
});
