import { count, desc, eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  agentRuns,
  alertCooldowns,
  backgroundJobs,
  feedback,
  feedbackTrainingRecords,
  incidents,
  knowledgeDocuments,
  knowledgeGaps,
  messages,
  notifications,
  resolutionSimulations,
  tickets,
} from '../src/db/schema.ts';
import {
  clusterComplaints,
  computeCalibrationMetrics,
  isAlertInCooldown,
  sanitizeFeedbackRecord,
  scoreIncidentAnomaly,
  scoreKnowledgeGap,
} from '../src/utils/phase4-logic.ts';
import { buildCsvDocument } from '../src/utils/resolveai-logic.ts';
import { indexKnowledgeDocument } from './rag-service.ts';
import { wsHub } from './ws.ts';

let phase4Seeded = false;

// In-memory request telemetry for Prometheus /metrics exposition
export const promTelemetry = {
  totalRequests: 0,
  errorResponses: 0,
  latencySumMs: 0,
  latencyCount: 0,
  wsActiveConnections: 0,
  recordRequest(statusCode: number, durationMs: number) {
    this.totalRequests += 1;
    if (statusCode >= 400) this.errorResponses += 1;
    this.latencySumMs += durationMs;
    this.latencyCount += 1;
  },
};

export async function ensurePhase4Seeded(): Promise<void> {
  if (phase4Seeded) return;

  const [{ incCount }] = await db.select({ incCount: count() }).from(incidents);
  if (Number(incCount) === 0) {
    await db
      .insert(incidents)
      .values([
        {
          incidentKey: 'demo_refund_delay_cluster',
          title: 'Elevated refund settlement delays after warehouse return scan',
          category: 'Refund',
          severity: 'high',
          status: 'investigating',
          affectedCustomers: 3,
          currentCount: 4,
          baselineAvg: 1.5,
          anomalyScore: 0.56,
          recommendedInvestigation: 'Verify payment processor payout batch lag and bank trace queue.',
          relatedTicketIds: [1],
          notificationDraft:
            'We are aware of a brief delay in refund settlements following warehouse return scans. Affected orders are being processed manually; no action is required from you.',
          isDemoSeed: true,
        },
        {
          incidentKey: 'demo_delivery_delay_hub',
          title: 'DemoShip Ground carrier transit delays exceeding 48 hours',
          category: 'Delivery',
          severity: 'medium',
          status: 'open',
          affectedCustomers: 2,
          currentCount: 3,
          baselineAvg: 1.2,
          anomalyScore: 0.5,
          recommendedInvestigation: 'Review regional carrier hub weather/scan holds for DemoShip Ground.',
          relatedTicketIds: [2],
          notificationDraft:
            'Some DemoShip Ground shipments are experiencing a 24–48 hour transit delay. Tracking will update automatically as parcels clear the hub.',
          isDemoSeed: true,
        },
      ])
      .onConflictDoNothing();
  }

  const [{ gapCount }] = await db.select({ gapCount: count() }).from(knowledgeGaps);
  if (Number(gapCount) === 0) {
    await db
      .insert(knowledgeGaps)
      .values([
        {
          topic: 'International customs duties & import tax refunds',
          exampleQuestions: [
            'Are customs duties refunded when I return an international order?',
            'Who pays import VAT on defective replacements shipped overseas?',
          ],
          frequency: 5,
          affectedCustomers: 4,
          docCoverageScore: 0.15,
          escalationRate: 0.75,
          impactScore: 71.5,
          priority: 'high',
          suggestedTitle: 'International Customs & Import Duty Refund Policy (Draft)',
          suggestedContent:
            '# International Customs & Import Duty Policy (UNVERIFIED DRAFT — Review Before Publishing)\n\n## Standard Returns\nState whether import duties and VAT are refundable by ResolveAI or must be reclaimed directly from local customs authorities.\n\n## Defective Replacements\nClarify whether replacement shipments incur additional duties.',
          status: 'pending',
          isDemoSeed: true,
        },
        {
          topic: 'Express shipping cutoff times by timezone',
          exampleQuestions: [
            'What is the exact same-day dispatch cutoff for IST and PST orders?',
            'Do weekend express orders ship on Saturday?',
          ],
          frequency: 4,
          affectedCustomers: 3,
          docCoverageScore: 0.35,
          escalationRate: 0.5,
          impactScore: 50.8,
          priority: 'medium',
          suggestedTitle: 'Express Dispatch Cutoff Times & Weekend Fulfillment (Draft)',
          suggestedContent:
            '# Express Dispatch Cutoff Times (UNVERIFIED DRAFT — Review Before Publishing)\n\n## Same-Day Cutoff\nSpecify local cutoff times (e.g., 2:00 PM local warehouse time Monday–Friday).\n\n## Weekend Handling\nConfirm Saturday/Sunday carrier pickup schedules.',
          status: 'pending',
          isDemoSeed: true,
        },
      ])
      .onConflictDoNothing();
  }

  const [{ jobCount }] = await db.select({ jobCount: count() }).from(backgroundJobs);
  if (Number(jobCount) === 0) {
    await db.insert(backgroundJobs).values({
      jobType: 'analytics_snapshot',
      status: 'completed',
      attempts: 1,
      payload: { trigger: 'initial_seed' },
      resultSummary: 'Initialized Phase 4 proactive analytics and monitoring baseline.',
      startedAt: new Date(),
      completedAt: new Date(),
    });
  }

  phase4Seeded = true;
}

export async function runIncidentScan(): Promise<{ clustersFound: number; createdOrUpdated: number; skippedCooldown: number }> {
  const allTickets = await db.select().from(tickets).orderBy(desc(tickets.createdAt)).limit(200);
  const clusters = clusterComplaints(
    allTickets.map((t) => ({
      id: t.id,
      customerId: t.customerId,
      category: t.category,
      text: `${t.subject} ${t.description}`,
      createdAt: t.createdAt,
    })),
  );

  // Baseline average tickets per category across existing records
  const totalCats = Math.max(1, new Set(allTickets.map((t) => t.category)).size);
  const baselineAvg = Math.max(1, Number((allTickets.length / (totalCats * 2)).toFixed(2)));

  let createdOrUpdated = 0;
  let skippedCooldown = 0;

  for (const cluster of clusters) {
    const anomaly = scoreIncidentAnomaly({
      currentCount: cluster.items.length,
      baselineAvg,
      affectedCustomers: cluster.affectedCustomers,
      category: cluster.category,
    });
    if (!anomaly.isAnomaly) continue;

    const cooldownRows = await db
      .select()
      .from(alertCooldowns)
      .where(eq(alertCooldowns.incidentKey, cluster.clusterKey))
      .limit(1);
    if (cooldownRows.length && isAlertInCooldown(cooldownRows[0].lastAlertedAt, cooldownRows[0].cooldownMinutes)) {
      skippedCooldown += 1;
      continue;
    }

    const existing = await db.select().from(incidents).where(eq(incidents.incidentKey, cluster.clusterKey)).limit(1);
    const title = `Spike in ${cluster.category}: ${cluster.representativeText.slice(0, 72)}`;
    const ticketIds = cluster.items.map((x) => x.id);

    if (existing.length) {
      await db
        .update(incidents)
        .set({
          currentCount: cluster.items.length,
          affectedCustomers: cluster.affectedCustomers,
          baselineAvg,
          anomalyScore: anomaly.anomalyScore,
          severity: anomaly.severity,
          relatedTicketIds: ticketIds,
          updatedAt: new Date(),
        })
        .where(eq(incidents.id, existing[0].id));
    } else {
      await db.insert(incidents).values({
        incidentKey: cluster.clusterKey,
        title,
        category: cluster.category,
        severity: anomaly.severity,
        status: 'open',
        affectedCustomers: cluster.affectedCustomers,
        currentCount: cluster.items.length,
        baselineAvg,
        anomalyScore: anomaly.anomalyScore,
        firstDetectedAt: cluster.firstDetectedAt,
        recommendedInvestigation: `Inspect recent ${cluster.category.toLowerCase()} tickets (${ticketIds.slice(0, 5).map((id) => `#${id}`).join(', ')}) and verify upstream service status.`,
        relatedTicketIds: ticketIds,
        notificationDraft: `Notice regarding ${cluster.category.toLowerCase()} inquiries: our team is actively investigating an elevated volume of reports and will post updates shortly.`,
        isDemoSeed: false,
      });
    }

    if (cooldownRows.length) {
      await db
        .update(alertCooldowns)
        .set({ lastAlertedAt: new Date() })
        .where(eq(alertCooldowns.id, cooldownRows[0].id));
    } else {
      await db.insert(alertCooldowns).values({
        incidentKey: cluster.clusterKey,
        lastAlertedAt: new Date(),
        cooldownMinutes: 60,
      });
    }
    createdOrUpdated += 1;
  }

  wsHub.emitToStaff('analytics:updated', { source: 'incident_scan' });
  return { clustersFound: clusters.length, createdOrUpdated, skippedCooldown };
}

export async function runKnowledgeGapScan(): Promise<{ gapsDetected: number }> {
  const lowRuns = await db.select().from(agentRuns).orderBy(desc(agentRuns.createdAt)).limit(100);
  const weakRuns = lowRuns.filter((r) => r.confidenceScore < 0.72 || r.routingDecision === 'escalate');

  const grouped = new Map<string, typeof weakRuns>();
  for (const r of weakRuns) {
    const key = r.category || 'General';
    const arr = grouped.get(key) ?? [];
    arr.push(r);
    grouped.set(key, arr);
  }

  let gapsDetected = 0;
  for (const [category, runs] of grouped.entries()) {
    const affectedCustomers = new Set(runs.map((r) => r.userId)).size;
    const avgConf = runs.reduce((s, r) => s + r.confidenceScore, 0) / runs.length;
    const escRate = runs.filter((r) => r.routingDecision === 'escalate').length / runs.length;
    const scored = scoreKnowledgeGap({
      frequency: runs.length,
      affectedCustomers,
      docCoverageScore: Math.max(0.05, Math.min(0.95, avgConf)),
      escalationRate: escRate,
    });
    const topic = `${category} — recurring low-confidence escalations`;
    const examples = Array.from(new Set(runs.map((r) => r.escalationReason || `${r.intent} inquiry`))).slice(0, 4);

    const existing = await db.select().from(knowledgeGaps).where(eq(knowledgeGaps.topic, topic)).limit(1);
    if (existing.length) {
      await db
        .update(knowledgeGaps)
        .set({
          frequency: runs.length,
          affectedCustomers,
          docCoverageScore: Number(avgConf.toFixed(2)),
          escalationRate: Number(escRate.toFixed(2)),
          impactScore: scored.impactScore,
          priority: scored.priority,
          exampleQuestions: examples,
          updatedAt: new Date(),
        })
        .where(eq(knowledgeGaps.id, existing[0].id));
    } else {
      await db.insert(knowledgeGaps).values({
        topic,
        exampleQuestions: examples,
        frequency: runs.length,
        affectedCustomers,
        docCoverageScore: Number(avgConf.toFixed(2)),
        escalationRate: Number(escRate.toFixed(2)),
        impactScore: scored.impactScore,
        priority: scored.priority,
        suggestedTitle: `${category} Escalation & Self-Service Policy (Draft)`,
        suggestedContent: `# ${category} Policy Draft (UNVERIFIED)\n\nAuto-suggested from ${runs.length} low-confidence or escalated agent runs. Please review, add authoritative company terms, and approve before publishing.`,
        status: 'pending',
        isDemoSeed: false,
      });
    }
    gapsDetected += 1;
  }

  return { gapsDetected };
}

export async function syncFeedbackTrainingDataset(): Promise<{ added: number; skippedQuality: number; duplicates: number }> {
  const [fbRows, tkRows, msgRows, simRows] = await Promise.all([
    db.select().from(feedback).orderBy(desc(feedback.createdAt)).limit(200),
    db.select().from(tickets).orderBy(desc(tickets.updatedAt)).limit(200),
    db.select().from(messages).orderBy(desc(messages.createdAt)).limit(200),
    db.select().from(resolutionSimulations).orderBy(desc(resolutionSimulations.createdAt)).limit(200),
  ]);

  let added = 0;
  let skippedQuality = 0;
  let duplicates = 0;

  const tryInsert = async (rec: {
    sourceType: string;
    sourceRefId: number;
    rawText: string;
    category: string;
    emotion: string;
    rating?: number | null;
    isResolved?: boolean | null;
    agentCorrection?: string;
    resolutionMinutes?: number | null;
  }) => {
    const clean = sanitizeFeedbackRecord(rec.rawText);
    if (!clean.qualityPassed) {
      skippedQuality += 1;
      return;
    }
    try {
      await db.insert(feedbackTrainingRecords).values({
        dedupHash: clean.dedupHash,
        sourceType: rec.sourceType,
        sourceRefId: rec.sourceRefId,
        textMasked: clean.maskedText,
        category: rec.category,
        emotion: rec.emotion,
        rating: rec.rating ?? null,
        isResolved: rec.isResolved ?? null,
        agentCorrection: rec.agentCorrection ?? '',
        resolutionMinutes: rec.resolutionMinutes ?? null,
        qualityPassed: true,
        verifiedForTraining: false,
        datasetVersion: 'v1.0-phase4',
      });
      added += 1;
    } catch {
      duplicates += 1;
    }
  };

  for (const f of fbRows) {
    if (!f.comment) continue;
    await tryInsert({
      sourceType: 'ticket_feedback',
      sourceRefId: f.id,
      rawText: f.comment,
      category: 'Feedback',
      emotion: f.rating <= 2 ? 'frustrated' : f.rating >= 4 ? 'satisfied' : 'neutral',
      rating: f.rating,
      isResolved: f.isResolved,
    });
  }
  for (const t of tkRows) {
    if (t.status !== 'resolved' && t.status !== 'closed') continue;
    const mins = t.resolvedAt ? Math.max(0, (t.resolvedAt.getTime() - t.createdAt.getTime()) / 60000) : null;
    await tryInsert({
      sourceType: 'resolution_outcome',
      sourceRefId: t.id,
      rawText: `${t.subject}: ${t.description}`,
      category: t.category,
      emotion: t.customerEmotion,
      isResolved: true,
      agentCorrection: t.resolutionSummary || '',
      resolutionMinutes: mins ? Number(mins.toFixed(1)) : null,
    });
  }
  for (const m of msgRows) {
    if (m.reaction !== 'like' && m.reaction !== 'dislike') continue;
    await tryInsert({
      sourceType: 'message_reaction',
      sourceRefId: m.id,
      rawText: m.content,
      category: 'Chat',
      emotion: m.reaction === 'like' ? 'satisfied' : 'frustrated',
      isResolved: m.reaction === 'like',
    });
  }
  for (const s of simRows) {
    if (s.actualOutcome === null) continue;
    await tryInsert({
      sourceType: 'agent_correction',
      sourceRefId: s.id,
      rawText: s.proposedSolution,
      category: 'ResolutionSim',
      emotion: s.actualOutcome ? 'satisfied' : 'frustrated',
      isResolved: s.actualOutcome,
    });
  }

  return { added, skippedQuality, duplicates };
}

export async function runBackgroundJob(jobType: string, payload: Record<string, unknown> = {}) {
  const [job] = await db
    .insert(backgroundJobs)
    .values({
      jobType,
      status: 'running',
      attempts: 1,
      payload,
      startedAt: new Date(),
    })
    .returning();

  try {
    let summary = '';
    if (jobType === 'incident_scan') {
      const r = await runIncidentScan();
      summary = `Scanned ${r.clustersFound} clusters; updated ${r.createdOrUpdated}, cooldown-skipped ${r.skippedCooldown}.`;
    } else if (jobType === 'knowledge_gap_scan') {
      const r = await runKnowledgeGapScan();
      summary = `Detected/updated ${r.gapsDetected} knowledge gap candidates.`;
    } else if (jobType === 'feedback_sync') {
      const r = await syncFeedbackTrainingDataset();
      summary = `Synced ${r.added} new records (${r.duplicates} duplicates, ${r.skippedQuality} low-quality filtered).`;
    } else if (jobType === 'document_reindex') {
      const docs = await db.select({ id: knowledgeDocuments.id }).from(knowledgeDocuments);
      for (const d of docs) await indexKnowledgeDocument(d.id);
      summary = `Reindexed ${docs.length} knowledge base documents.`;
    } else if (jobType === 'model_eval') {
      const sims = await db.select().from(resolutionSimulations);
      const labelled = sims
        .filter((s) => s.actualOutcome !== null)
        .map((s) => ({ predicted: s.resolutionProbability, actual: Boolean(s.actualOutcome) }));
      const cal = computeCalibrationMetrics(labelled);
      summary = `Calibration check on ${cal.sampleCount} outcomes: status=${cal.driftStatus}, brier=${cal.brierScore ?? 'N/A'}.`;
    } else {
      summary = `Completed job ${jobType}.`;
    }

    const [done] = await db
      .update(backgroundJobs)
      .set({ status: 'completed', resultSummary: summary, completedAt: new Date() })
      .where(eq(backgroundJobs.id, job.id))
      .returning();
    return done;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Job execution failed.';
    const [failed] = await db
      .update(backgroundJobs)
      .set({ status: 'failed', errorMessage: msg, completedAt: new Date() })
      .where(eq(backgroundJobs.id, job.id))
      .returning();
    return failed;
  }
}

export async function exportApprovedFeedbackCsv(): Promise<string> {
  const rows = await db
    .select()
    .from(feedbackTrainingRecords)
    .where(eq(feedbackTrainingRecords.verifiedForTraining, true))
    .orderBy(desc(feedbackTrainingRecords.createdAt));

  return buildCsvDocument(
    ['id', 'dataset_version', 'source_type', 'category', 'emotion', 'rating', 'is_resolved', 'text_masked', 'agent_correction'],
    rows.map((r) => [
      r.id,
      r.datasetVersion,
      r.sourceType,
      r.category,
      r.emotion,
      r.rating ?? '',
      r.isResolved ?? '',
      r.textMasked,
      r.agentCorrection ?? '',
    ]),
  );
}

export async function sendIncidentBulkNotification(incidentId: number, adminUserId: number): Promise<number> {
  const [inc] = await db.select().from(incidents).where(eq(incidents.id, incidentId)).limit(1);
  if (!inc) throw new Error('Incident not found');
  if (inc.notificationSentAt) return 0;

  const targetCustomerIds = new Set<number>();
  if (inc.relatedTicketIds?.length) {
    const allTk = await db.select({ id: tickets.id, customerId: tickets.customerId }).from(tickets);
    for (const t of allTk) {
      if (inc.relatedTicketIds.includes(t.id)) targetCustomerIds.add(t.customerId);
    }
  }

  for (const cid of targetCustomerIds) {
    await db.insert(notifications).values({
      userId: cid,
      title: `Service Update: ${inc.category}`,
      body: inc.notificationDraft || `We are investigating an issue affecting ${inc.category.toLowerCase()} orders.`,
      type: 'system',
    });
    wsHub.emitToUser(cid, 'notification:created', { title: `Service Update: ${inc.category}` });
  }

  await db
    .update(incidents)
    .set({
      notificationApprovedById: adminUserId,
      notificationSentAt: new Date(),
      status: inc.status === 'open' ? 'investigating' : inc.status,
      updatedAt: new Date(),
    })
    .where(eq(incidents.id, incidentId));

  return targetCustomerIds.size;
}
