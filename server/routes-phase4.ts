import os from 'node:os';
import { Router } from 'express';
import { z } from 'zod';
import { count, desc, eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  activityLogs,
  agentRuns,
  backgroundJobs,
  conversations,
  emotionEvents,
  feedback,
  feedbackTrainingRecords,
  incidents,
  knowledgeDocuments,
  knowledgeGaps,
  messages,
  resolutionSimulations,
  tickets,
  users,
} from '../src/db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from './auth.ts';
import { generateWithConfiguredLLM } from './llm-provider.ts';
import { indexKnowledgeDocument } from './rag-service.ts';
import {
  ensurePhase4Seeded,
  exportApprovedFeedbackCsv,
  promTelemetry,
  runBackgroundJob,
  sendIncidentBulkNotification,
} from './phase4-services.ts';
import {
  buildSimplePdfBuffer,
  computeCalibrationMetrics,
  detectMultilingualText,
  extractPreservableEntities,
  LANGUAGE_LABELS,
  verifyEntitiesPreserved,
  type SupportedLanguage,
} from '../src/utils/phase4-logic.ts';
import { buildCsvDocument } from '../src/utils/resolveai-logic.ts';

export const phase4Router = Router();

// ==================== PROMETHEUS METRICS ====================
phase4Router.get('/metrics', async (_req, res) => {
  try {
    const [tk, ag, jb, inc, kg] = await Promise.all([
      db.select({ total: count() }).from(tickets),
      db
        .select({
          total: sql<number>`count(*)::int`,
          promptTokens: sql<number>`coalesce(sum(${agentRuns.promptTokens}), 0)::int`,
          completionTokens: sql<number>`coalesce(sum(${agentRuns.completionTokens}), 0)::int`,
          avgLatency: sql<number>`coalesce(avg(${agentRuns.latencyMs}), 0)::float`,
        })
        .from(agentRuns),
      db.select({ failed: sql<number>`count(*) filter (where ${backgroundJobs.status} = 'failed')::int` }).from(backgroundJobs),
      db.select({ openCount: sql<number>`count(*) filter (where ${incidents.status} != 'resolved')::int` }).from(incidents),
      db.select({ pendingCount: sql<number>`count(*) filter (where ${knowledgeGaps.status} = 'pending')::int` }).from(knowledgeGaps),
    ]);

    const mem = process.memoryUsage();
    const avgReqMs = promTelemetry.latencyCount ? promTelemetry.latencySumMs / promTelemetry.latencyCount : 0;

    const lines = [
      '# HELP resolveai_http_requests_total Total HTTP requests served.',
      '# TYPE resolveai_http_requests_total counter',
      `resolveai_http_requests_total ${promTelemetry.totalRequests}`,
      '# HELP resolveai_http_errors_total Total HTTP 4xx/5xx responses.',
      '# TYPE resolveai_http_errors_total counter',
      `resolveai_http_errors_total ${promTelemetry.errorResponses}`,
      '# HELP resolveai_http_latency_avg_ms Average HTTP request latency in milliseconds.',
      '# TYPE resolveai_http_latency_avg_ms gauge',
      `resolveai_http_latency_avg_ms ${avgReqMs.toFixed(2)}`,
      '# HELP resolveai_process_resident_memory_bytes Node.js RSS memory bytes.',
      '# TYPE resolveai_process_resident_memory_bytes gauge',
      `resolveai_process_resident_memory_bytes ${mem.rss}`,
      '# HELP resolveai_tickets_total Total persisted tickets.',
      '# TYPE resolveai_tickets_total gauge',
      `resolveai_tickets_total ${Number(tk[0]?.total ?? 0)}`,
      '# HELP resolveai_agent_runs_total Total autonomous agent executions.',
      '# TYPE resolveai_agent_runs_total gauge',
      `resolveai_agent_runs_total ${ag[0]?.total ?? 0}`,
      '# HELP resolveai_llm_tokens_total Total LLM tokens logged.',
      '# TYPE resolveai_llm_tokens_total counter',
      `resolveai_llm_tokens_total{type="prompt"} ${ag[0]?.promptTokens ?? 0}`,
      `resolveai_llm_tokens_total{type="completion"} ${ag[0]?.completionTokens ?? 0}`,
      '# HELP resolveai_agent_latency_avg_ms Average autonomous agent latency in ms.',
      '# TYPE resolveai_agent_latency_avg_ms gauge',
      `resolveai_agent_latency_avg_ms ${Number(ag[0]?.avgLatency ?? 0).toFixed(2)}`,
      '# HELP resolveai_background_jobs_failed_total Failed background jobs.',
      '# TYPE resolveai_background_jobs_failed_total gauge',
      `resolveai_background_jobs_failed_total ${jb[0]?.failed ?? 0}`,
      '# HELP resolveai_incidents_active Active proactive incidents.',
      '# TYPE resolveai_incidents_active gauge',
      `resolveai_incidents_active ${inc[0]?.openCount ?? 0}`,
      '# HELP resolveai_knowledge_gaps_pending Pending knowledge gaps awaiting review.',
      '# TYPE resolveai_knowledge_gaps_pending gauge',
      `resolveai_knowledge_gaps_pending ${kg[0]?.pendingCount ?? 0}`,
    ];
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(lines.join('\n') + '\n');
  } catch (err) {
    console.error('Metrics error:', err);
    res.status(500).send('# error generating metrics\n');
  }
});

// ==================== MULTILINGUAL TRANSLATION & LANGUAGE DETECT ====================
phase4Router.post('/api/voice/detect-language', requireAuth, (req, res) => {
  const schema = z.object({ text: z.string().min(1).max(4000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide text to detect language.' });
    return;
  }
  const detected = detectMultilingualText(parsed.data.text);
  res.json({
    ...detected,
    label: LANGUAGE_LABELS[detected.primaryLanguage].label,
    bcp47: LANGUAGE_LABELS[detected.primaryLanguage].bcp47,
    entities: extractPreservableEntities(parsed.data.text),
  });
});

phase4Router.post('/api/voice/translate', requireAuth, async (req, res) => {
  const schema = z.object({
    text: z.string().min(1).max(4000),
    targetLanguage: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide text and a valid target language.' });
    return;
  }
  const entities = extractPreservableEntities(parsed.data.text);
  const targetLabel = LANGUAGE_LABELS[parsed.data.targetLanguage as SupportedLanguage].label;

  const llm = await generateWithConfiguredLLM({
    systemInstruction: [
      `You are a precise e-commerce support translator. Translate the input text into ${targetLabel}.`,
      'Preserve ALL order IDs (e.g. ORD-4821), ticket codes (e.g. RES-2026-1001), currency amounts, dates, and product names EXACTLY unchanged.',
      'Return only the translated text with no commentary.',
    ].join('\n'),
    userPrompt: parsed.data.text,
  });

  if (!llm.text) {
    res.status(503).json({
      error: llm.errorNotice || 'Live translation provider is unavailable.',
      entities,
    });
    return;
  }
  const check = verifyEntitiesPreserved(parsed.data.text, llm.text);
  res.json({
    translatedText: llm.text,
    targetLanguage: parsed.data.targetLanguage,
    provider: llm.provider,
    modelName: llm.modelName,
    entitiesPreserved: check.preserved,
    missingEntities: check.missing,
  });
});

// ==================== PROACTIVE INCIDENTS (ADMIN) ====================
phase4Router.get('/api/phase4/incidents', requireAuth, requireRole('admin', 'agent'), async (_req, res) => {
  try {
    await ensurePhase4Seeded();
    const rows = await db.select().from(incidents).orderBy(desc(incidents.updatedAt));
    res.json({ incidents: rows });
  } catch (err) {
    console.error('Incidents list error:', err);
    res.status(500).json({ error: 'Unable to load incidents.' });
  }
});

phase4Router.post('/api/phase4/incidents/scan', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const job = await runBackgroundJob('incident_scan', { trigger: 'admin_manual' });
    const rows = await db.select().from(incidents).orderBy(desc(incidents.updatedAt));
    res.json({ job, incidents: rows });
  } catch (err) {
    console.error('Incident scan error:', err);
    res.status(500).json({ error: 'Unable to run incident scan.' });
  }
});

phase4Router.patch('/api/phase4/incidents/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.enum(['open', 'investigating', 'mitigated', 'resolved']).optional(),
    severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    notificationDraft: z.string().max(1500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid incident update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(incidents)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(incidents.id, id))
      .returning();
    res.json({ incident: updated });
  } catch (err) {
    console.error('Incident update error:', err);
    res.status(500).json({ error: 'Unable to update incident.' });
  }
});

phase4Router.post('/api/phase4/incidents/:id/approve-notify', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid incident ID.' });
    return;
  }
  try {
    const sentCount = await sendIncidentBulkNotification(id, req.authUser!.id);
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'incident.bulk_notify_approved',
      entityType: 'incident',
      entityId: String(id),
      details: `Approved & sent proactive update notification to ${sentCount} affected customer(s).`,
    });
    const [updated] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
    res.json({ incident: updated, sentCount });
  } catch (err) {
    console.error('Bulk notify error:', err);
    res.status(500).json({ error: 'Unable to dispatch proactive notification.' });
  }
});

// ==================== KNOWLEDGE GAP DETECTION (ADMIN) ====================
phase4Router.get('/api/phase4/knowledge-gaps', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    await ensurePhase4Seeded();
    const rows = await db.select().from(knowledgeGaps).orderBy(desc(knowledgeGaps.impactScore));
    res.json({ gaps: rows });
  } catch (err) {
    console.error('Knowledge gaps list error:', err);
    res.status(500).json({ error: 'Unable to load knowledge gaps.' });
  }
});

phase4Router.post('/api/phase4/knowledge-gaps/scan', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const job = await runBackgroundJob('knowledge_gap_scan', { trigger: 'admin_manual' });
    const rows = await db.select().from(knowledgeGaps).orderBy(desc(knowledgeGaps.impactScore));
    res.json({ job, gaps: rows });
  } catch (err) {
    console.error('Gap scan error:', err);
    res.status(500).json({ error: 'Unable to scan knowledge gaps.' });
  }
});

phase4Router.patch('/api/phase4/knowledge-gaps/:id', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    suggestedTitle: z.string().min(3).max(160).optional(),
    suggestedContent: z.string().min(10).max(20000).optional(),
    status: z.enum(['pending', 'approved', 'rejected']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid knowledge gap update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(knowledgeGaps)
      .set({ ...parsed.data, reviewedById: req.authUser!.id, updatedAt: new Date() })
      .where(eq(knowledgeGaps.id, id))
      .returning();
    res.json({ gap: updated });
  } catch (err) {
    console.error('Gap update error:', err);
    res.status(500).json({ error: 'Unable to update knowledge gap.' });
  }
});

phase4Router.post('/api/phase4/knowledge-gaps/:id/publish', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid gap ID.' });
    return;
  }
  try {
    const [gap] = await db.select().from(knowledgeGaps).where(eq(knowledgeGaps.id, id)).limit(1);
    if (!gap) {
      res.status(404).json({ error: 'Knowledge gap not found.' });
      return;
    }
    if (gap.status === 'rejected') {
      res.status(400).json({ error: 'Rejected drafts cannot be published.' });
      return;
    }

    const [createdDoc] = await db
      .insert(knowledgeDocuments)
      .values({
        uploadedById: req.authUser!.id,
        title: gap.suggestedTitle || gap.topic,
        category: 'Policy',
        filename: `verified-gap-${gap.id}.md`,
        contentPreview: gap.suggestedContent.slice(0, 220),
        contentText: gap.suggestedContent,
        fileType: 'md',
        accessScope: 'customer',
        indexingStatus: 'pending',
        isFictionalDemo: false,
        sizeBytes: Buffer.byteLength(gap.suggestedContent, 'utf8'),
        status: 'draft',
        version: '1.0',
      })
      .returning();

    const idxRes = await indexKnowledgeDocument(createdDoc.id);

    const [updatedGap] = await db
      .update(knowledgeGaps)
      .set({
        status: 'published',
        reviewedById: req.authUser!.id,
        publishedDocumentId: createdDoc.id,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeGaps.id, id))
      .returning();

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'knowledge_gap.published',
      entityType: 'knowledge_document',
      entityId: String(createdDoc.id),
      details: `Published admin-verified article "${createdDoc.title}" (${idxRes.chunkCount} chunks).`,
    });

    res.json({ gap: updatedGap, document: createdDoc, indexing: idxRes });
  } catch (err) {
    console.error('Publish gap error:', err);
    res.status(500).json({ error: 'Unable to publish knowledge article.' });
  }
});

// ==================== CONTINUOUS FEEDBACK LEARNING ====================
phase4Router.get('/api/phase4/feedback-dataset', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const rows = await db.select().from(feedbackTrainingRecords).orderBy(desc(feedbackTrainingRecords.createdAt)).limit(100);
    const verifiedCount = rows.filter((r) => r.verifiedForTraining).length;
    res.json({ records: rows, total: rows.length, verifiedCount });
  } catch (err) {
    console.error('Feedback dataset error:', err);
    res.status(500).json({ error: 'Unable to load feedback dataset.' });
  }
});

phase4Router.post('/api/phase4/feedback-dataset/sync', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const job = await runBackgroundJob('feedback_sync', { trigger: 'admin_manual' });
    const rows = await db.select().from(feedbackTrainingRecords).orderBy(desc(feedbackTrainingRecords.createdAt)).limit(100);
    res.json({ job, records: rows });
  } catch (err) {
    console.error('Feedback sync error:', err);
    res.status(500).json({ error: 'Unable to sync feedback dataset.' });
  }
});

phase4Router.patch('/api/phase4/feedback-dataset/:id/verify', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ verifiedForTraining: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid verification update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(feedbackTrainingRecords)
      .set({
        verifiedForTraining: parsed.data.verifiedForTraining,
        verifiedById: req.authUser!.id,
      })
      .where(eq(feedbackTrainingRecords.id, id))
      .returning();
    res.json({ record: updated });
  } catch (err) {
    console.error('Feedback verify error:', err);
    res.status(500).json({ error: 'Unable to update verification flag.' });
  }
});

phase4Router.get('/api/phase4/feedback-dataset/export', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const csv = await exportApprovedFeedbackCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="resolveai-verified-feedback-v1.csv"');
    res.send(csv);
  } catch (err) {
    console.error('Feedback export error:', err);
    res.status(500).json({ error: 'Unable to export verified dataset.' });
  }
});

// ==================== REAL-TIME ANALYTICS + PDF/CSV ====================
async function computePhase4Analytics(categoryFilter?: string) {
  await ensurePhase4Seeded();
  const [allUsers, allTickets, allConvos, allFeedback, allRuns, allEmo, allSims, allInc, allGaps, allJobs] = await Promise.all([
    db.select({ id: users.id, createdAt: users.createdAt }).from(users),
    db.select().from(tickets).orderBy(desc(tickets.createdAt)),
    db.select({ id: conversations.id, userId: conversations.userId, status: conversations.status }).from(conversations),
    db.select().from(feedback),
    db.select().from(agentRuns).orderBy(desc(agentRuns.createdAt)).limit(200),
    db.select({ emotion: emotionEvents.emotion }).from(emotionEvents),
    db.select().from(resolutionSimulations),
    db.select().from(incidents),
    db.select().from(knowledgeGaps),
    db.select().from(backgroundJobs).orderBy(desc(backgroundJobs.createdAt)).limit(20),
  ]);

  const filteredTickets =
    categoryFilter && categoryFilter !== 'all'
      ? allTickets.filter((t) => t.category.toLowerCase() === categoryFilter.toLowerCase())
      : allTickets;

  const ticketsByCustomer = new Map<number, number>();
  for (const t of filteredTickets) {
    ticketsByCustomer.set(t.customerId, (ticketsByCustomer.get(t.customerId) ?? 0) + 1);
  }
  const returningCustomers = Array.from(ticketsByCustomer.values()).filter((n) => n >= 2).length;
  const activeCustomers = ticketsByCustomer.size;
  const repeatComplaintRate = activeCustomers ? Number(((returningCustomers / activeCustomers) * 100).toFixed(1)) : 0;

  const avgCsat = allFeedback.length
    ? Number((allFeedback.reduce((s, f) => s + f.rating, 0) / allFeedback.length).toFixed(2))
    : 0;

  const resolvedTickets = filteredTickets.filter((t) => t.status === 'resolved' || t.status === 'closed');
  const firstContactResolved = resolvedTickets.filter((t) => t.status === 'resolved').length;
  const fcrRate = resolvedTickets.length ? Number(((firstContactResolved / resolvedTickets.length) * 100).toFixed(1)) : 0;

  const aiResolutionRate = allRuns.length
    ? Number(((allRuns.filter((r) => r.routingDecision === 'answer').length / allRuns.length) * 100).toFixed(1))
    : 0;
  const humanEscalationRate = allRuns.length
    ? Number(((allRuns.filter((r) => r.routingDecision === 'escalate').length / allRuns.length) * 100).toFixed(1))
    : 0;

  const avgAgentLatencyMs = allRuns.length
    ? Number((allRuns.reduce((s, r) => s + r.latencyMs, 0) / allRuns.length).toFixed(1))
    : 0;
  const promptTokens = allRuns.reduce((s, r) => s + r.promptTokens, 0);
  const completionTokens = allRuns.reduce((s, r) => s + r.completionTokens, 0);

  // Confidence histogram buckets
  const confBuckets = [
    { bucket: '0–40%', count: allRuns.filter((r) => r.confidenceScore < 0.4).length },
    { bucket: '40–60%', count: allRuns.filter((r) => r.confidenceScore >= 0.4 && r.confidenceScore < 0.6).length },
    { bucket: '60–85%', count: allRuns.filter((r) => r.confidenceScore >= 0.6 && r.confidenceScore < 0.85).length },
    { bucket: '85–100%', count: allRuns.filter((r) => r.confidenceScore >= 0.85).length },
  ];

  const emoCounts = new Map<string, number>();
  for (const e of allEmo) emoCounts.set(e.emotion, (emoCounts.get(e.emotion) ?? 0) + 1);

  const labelledSims = allSims
    .filter((s) => s.actualOutcome !== null)
    .map((s) => ({ predicted: s.resolutionProbability, actual: Boolean(s.actualOutcome) }));
  const calibration = computeCalibrationMetrics(labelledSims);

  // Category x Priority heatmap matrix
  const categories = Array.from(new Set(filteredTickets.map((t) => t.category)));
  const heatmap = categories.map((cat) => {
    const sub = filteredTickets.filter((t) => t.category === cat);
    return {
      category: cat,
      low: sub.filter((t) => t.priority === 'low').length,
      medium: sub.filter((t) => t.priority === 'medium').length,
      high: sub.filter((t) => t.priority === 'high').length,
      critical: sub.filter((t) => t.priority === 'critical').length,
    };
  });

  const mem = process.memoryUsage();
  return {
    customer: {
      totalCustomers: allUsers.length,
      activeCustomers,
      returningCustomers,
      repeatComplaintRate,
      avgCsat,
      emotionDistribution: Array.from(emoCounts.entries()).map(([name, value]) => ({ name, value })),
    },
    tickets: {
      total: filteredTickets.length,
      open: filteredTickets.filter((t) => t.status === 'open').length,
      pending: filteredTickets.filter((t) => ['open', 'in_progress', 'waiting_customer'].includes(t.status)).length,
      resolved: resolvedTickets.length,
      escalated: filteredTickets.filter((t) => t.status === 'escalated').length,
      critical: filteredTickets.filter((t) => t.priority === 'critical').length,
      fcrRate,
    },
    ai: {
      totalRuns: allRuns.length,
      aiResolutionRate,
      humanEscalationRate,
      avgAgentLatencyMs,
      promptTokens,
      completionTokens,
      confidenceHistogram: confBuckets,
      calibration,
    },
    proactive: {
      activeIncidents: allInc.filter((i) => i.status !== 'resolved').length,
      criticalIncidents: allInc.filter((i) => i.severity === 'critical' && i.status !== 'resolved').length,
      pendingKnowledgeGaps: allGaps.filter((g) => g.status === 'pending').length,
      failedJobs: allJobs.filter((j) => j.status === 'failed').length,
    },
    heatmap,
    system: {
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
      cpuCores: os.cpus().length,
      totalRequests: promTelemetry.totalRequests,
      errorRate: promTelemetry.totalRequests
        ? Number(((promTelemetry.errorResponses / promTelemetry.totalRequests) * 100).toFixed(2))
        : 0,
      activeConversations: allConvos.filter((c) => c.status !== 'closed').length,
    },
    recentJobs: allJobs,
  };
}

phase4Router.get('/api/phase4/analytics', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const data = await computePhase4Analytics(category);
    res.json(data);
  } catch (err) {
    console.error('Phase 4 analytics error:', err);
    res.status(500).json({ error: 'Unable to compute Phase 4 analytics.' });
  }
});

phase4Router.get('/api/phase4/analytics/report.pdf', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const a = await computePhase4Analytics();
    const lines = [
      `Generated: ${new Date().toISOString()}`,
      `Customers: ${a.customer.totalCustomers} total | ${a.customer.activeCustomers} active | CSAT: ${a.customer.avgCsat}/5 | Repeat Rate: ${a.customer.repeatComplaintRate}%`,
      `Tickets: ${a.tickets.total} total | ${a.tickets.resolved} resolved | ${a.tickets.escalated} escalated | ${a.tickets.critical} critical`,
      `First-Contact Resolution Rate: ${a.tickets.fcrRate}%`,
      `AI Agent Runs: ${a.ai.totalRuns} | Answer Rate: ${a.ai.aiResolutionRate}% | Escalation Rate: ${a.ai.humanEscalationRate}%`,
      `LLM Tokens: ${a.ai.promptTokens} prompt / ${a.ai.completionTokens} completion | Avg Latency: ${a.ai.avgAgentLatencyMs} ms`,
      `Simulator Calibration: ${a.ai.calibration.driftStatus} (n=${a.ai.calibration.sampleCount}, Brier=${a.ai.calibration.brierScore ?? 'N/A'})`,
      `Proactive Incidents (active): ${a.proactive.activeIncidents} | Pending Knowledge Gaps: ${a.proactive.pendingKnowledgeGaps}`,
      `System RSS Memory: ${a.system.rssMb} MB | Uptime: ${a.system.uptimeSeconds}s | Error Rate: ${a.system.errorRate}%`,
      'Note: Fictional demonstration policies and sandbox commerce records are included in metrics.',
    ];
    const pdfBuf = buildSimplePdfBuffer('ResolveAI Phase 4 Executive Analytics Report', lines);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="resolveai-phase4-report.pdf"');
    res.send(pdfBuf);
  } catch (err) {
    console.error('PDF export error:', err);
    res.status(500).json({ error: 'Unable to generate PDF report.' });
  }
});

phase4Router.get('/api/phase4/analytics/report.csv', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const a = await computePhase4Analytics();
    const csv = buildCsvDocument(
      ['metric', 'value'],
      [
        ['total_customers', a.customer.totalCustomers],
        ['active_customers', a.customer.activeCustomers],
        ['avg_csat', a.customer.avgCsat],
        ['repeat_complaint_rate_pct', a.customer.repeatComplaintRate],
        ['total_tickets', a.tickets.total],
        ['resolved_tickets', a.tickets.resolved],
        ['escalated_tickets', a.tickets.escalated],
        ['critical_tickets', a.tickets.critical],
        ['ai_runs', a.ai.totalRuns],
        ['ai_resolution_rate_pct', a.ai.aiResolutionRate],
        ['human_escalation_rate_pct', a.ai.humanEscalationRate],
        ['prompt_tokens', a.ai.promptTokens],
        ['completion_tokens', a.ai.completionTokens],
        ['active_incidents', a.proactive.activeIncidents],
        ['pending_knowledge_gaps', a.proactive.pendingKnowledgeGaps],
      ],
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="resolveai-phase4-analytics.csv"');
    res.send(csv);
  } catch (err) {
    console.error('CSV export error:', err);
    res.status(500).json({ error: 'Unable to export analytics CSV.' });
  }
});

// ==================== BACKGROUND JOBS QUEUE ====================
phase4Router.get('/api/phase4/jobs', requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    await ensurePhase4Seeded();
    const rows = await db.select().from(backgroundJobs).orderBy(desc(backgroundJobs.createdAt)).limit(30);
    res.json({ jobs: rows });
  } catch (err) {
    console.error('Jobs list error:', err);
    res.status(500).json({ error: 'Unable to load background jobs.' });
  }
});

phase4Router.post('/api/phase4/jobs/enqueue', requireAuth, requireRole('admin'), async (req, res) => {
  const schema = z.object({
    jobType: z.enum(['incident_scan', 'knowledge_gap_scan', 'feedback_sync', 'document_reindex', 'model_eval']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid background job type.' });
    return;
  }
  try {
    const job = await runBackgroundJob(parsed.data.jobType, { trigger: 'admin_queue' });
    res.status(201).json({ job });
  } catch (err) {
    console.error('Enqueue job error:', err);
    res.status(500).json({ error: 'Unable to run background job.' });
  }
});

// ==================== ADVANCED CUSTOMER MEMORY TIMELINE ====================
phase4Router.get('/api/phase4/memory/timeline/:customerId', requireAuth, async (req: AuthRequest, res) => {
  const customerId = Number(req.params.customerId);
  if (!Number.isInteger(customerId)) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  if (req.authUser!.role === 'customer' && req.authUser!.id !== customerId) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  try {
    const [myTickets, myConvos, myFeedback, mySims] = await Promise.all([
      db
        .select({
          id: tickets.id,
          ticketCode: tickets.ticketCode,
          subject: tickets.subject,
          category: tickets.category,
          status: tickets.status,
          resolutionSummary: tickets.resolutionSummary,
          attemptedSolutions: tickets.attemptedSolutions,
          createdAt: tickets.createdAt,
        })
        .from(tickets)
        .where(eq(tickets.customerId, customerId))
        .orderBy(desc(tickets.createdAt))
        .limit(20),
      db
        .select({
          id: conversations.id,
          title: conversations.title,
          summary: conversations.summary,
          language: conversations.language,
          lastMessageAt: conversations.lastMessageAt,
        })
        .from(conversations)
        .where(eq(conversations.userId, customerId))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(10),
      db
        .select({ rating: feedback.rating, comment: feedback.comment, isResolved: feedback.isResolved, createdAt: feedback.createdAt })
        .from(feedback)
        .where(eq(feedback.customerId, customerId))
        .orderBy(desc(feedback.createdAt))
        .limit(10),
      db.select().from(resolutionSimulations).orderBy(desc(resolutionSimulations.createdAt)).limit(100),
    ]);

    const myTicketIds = new Set(myTickets.map((t) => t.id));
    const failedSolutions = mySims
      .filter((s) => s.ticketId && myTicketIds.has(s.ticketId) && s.actualOutcome === false)
      .map((s) => s.proposedSolution);
    const successfulSolutions = mySims
      .filter((s) => s.ticketId && myTicketIds.has(s.ticketId) && s.actualOutcome === true)
      .map((s) => s.proposedSolution);

    const catCounts = new Map<string, number>();
    for (const t of myTickets) catCounts.set(t.category, (catCounts.get(t.category) ?? 0) + 1);
    const repeatedCategories = Array.from(catCounts.entries())
      .filter(([, n]) => n >= 2)
      .map(([category, count]) => ({ category, count }));

    res.json({
      customerId,
      unresolvedCount: myTickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length,
      repeatedCategories,
      successfulSolutions,
      failedSolutions,
      recentTickets: myTickets,
      recentConversations: myConvos,
      recentFeedback: myFeedback,
    });
  } catch (err) {
    console.error('Memory timeline error:', err);
    res.status(500).json({ error: 'Unable to load customer memory timeline.' });
  }
});

// ==================== CALIBRATION & DRIFT SUMMARY (AGENT + ADMIN) ====================
phase4Router.get('/api/phase4/simulator/calibration', requireAuth, requireRole('agent', 'admin'), async (_req, res) => {
  try {
    const sims = await db.select().from(resolutionSimulations).orderBy(desc(resolutionSimulations.createdAt)).limit(200);
    const pairs = sims
      .filter((s) => s.actualOutcome !== null)
      .map((s) => ({ predicted: s.resolutionProbability, actual: Boolean(s.actualOutcome) }));
    res.json({
      calibration: computeCalibrationMetrics(pairs),
      totalSimulations: sims.length,
      labelledOutcomes: pairs.length,
    });
  } catch (err) {
    console.error('Calibration error:', err);
    res.status(500).json({ error: 'Unable to load calibration metrics.' });
  }
});
