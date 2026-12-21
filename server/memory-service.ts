import { and, desc, eq, isNull, or, gt } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { customerMemory, tickets, feedback } from '../src/db/schema.ts';
import { computeLocalEmbedding, cosineSimilarity, maskSensitivePII } from '../src/utils/rag-logic.ts';

export type MemoryType = 'short_term' | 'long_term' | 'semantic';

export interface CustomerMemoryContext {
  shortTerm: Array<{ id: number; key: string; value: string; updatedAt: Date }>;
  longTerm: Array<{ id: number; key: string; value: string; updatedAt: Date }>;
  semanticMatches: Array<{ id: number; key: string; value: string; score: number }>;
  failedSolutions: string[];
  unresolvedTicketCodes: string[];
  recentFeedbackAvg: number | null;
}

/**
 * Strictly customer-scoped memory retrieval across 3 tiers (short_term, long_term, semantic).
 * Zero cross-customer leakage: every query is constrained by authenticated customerId.
 */
export async function retrieveCustomerMemoryContext(
  customerId: number,
  queryText: string,
): Promise<CustomerMemoryContext> {
  const now = new Date();
  const [memRows, myTickets, myFeedback] = await Promise.all([
    db
      .select()
      .from(customerMemory)
      .where(
        and(
          eq(customerMemory.customerId, customerId),
          or(isNull(customerMemory.expiresAt), gt(customerMemory.expiresAt, now)),
        ),
      )
      .orderBy(desc(customerMemory.updatedAt))
      .limit(60),
    db
      .select({
        ticketCode: tickets.ticketCode,
        status: tickets.status,
        attemptedSolutions: tickets.attemptedSolutions,
        category: tickets.category,
      })
      .from(tickets)
      .where(eq(tickets.customerId, customerId))
      .orderBy(desc(tickets.updatedAt))
      .limit(20),
    db
      .select({ rating: feedback.rating, isResolved: feedback.isResolved })
      .from(feedback)
      .where(eq(feedback.customerId, customerId))
      .orderBy(desc(feedback.createdAt))
      .limit(10),
  ]);

  const shortTerm = memRows
    .filter((m) => m.memoryType === 'short_term')
    .slice(0, 6)
    .map((m) => ({ id: m.id, key: m.memoryKey, value: m.memoryValue, updatedAt: m.updatedAt }));

  const longTerm = memRows
    .filter((m) => m.memoryType === 'long_term')
    .slice(0, 12)
    .map((m) => ({ id: m.id, key: m.memoryKey, value: m.memoryValue, updatedAt: m.updatedAt }));

  const qVec = computeLocalEmbedding(queryText);
  const semanticMatches = memRows
    .map((m) => {
      const vec =
        Array.isArray(m.embeddingVector) && m.embeddingVector.length === 128
          ? m.embeddingVector
          : computeLocalEmbedding(`${m.memoryKey} ${m.memoryValue}`);
      return {
        id: m.id,
        key: m.memoryKey,
        value: m.memoryValue,
        score: Number(cosineSimilarity(qVec, vec).toFixed(3)),
      };
    })
    .filter((m) => m.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const failedSolutions: string[] = [];
  for (const m of memRows) {
    if (m.memoryKey.toLowerCase().includes('failed_solution')) {
      failedSolutions.push(m.memoryValue);
    }
  }
  for (const t of myTickets) {
    if (t.attemptedSolutions && t.attemptedSolutions.trim()) {
      failedSolutions.push(t.attemptedSolutions.trim());
    }
  }

  const unresolvedTicketCodes = myTickets
    .filter((t) => ['open', 'in_progress', 'waiting_customer', 'escalated'].includes(t.status))
    .map((t) => t.ticketCode);

  const recentFeedbackAvg = myFeedback.length
    ? Number((myFeedback.reduce((s, f) => s + f.rating, 0) / myFeedback.length).toFixed(2))
    : null;

  return {
    shortTerm,
    longTerm,
    semanticMatches,
    failedSolutions: Array.from(new Set(failedSolutions)).slice(0, 6),
    unresolvedTicketCodes,
    recentFeedbackAvg,
  };
}

export async function upsertCustomerMemoryEntry(params: {
  customerId: number;
  memoryKey: string;
  memoryValue: string;
  memoryType: MemoryType;
  source: string;
  retentionDays?: number;
  confidence?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const safeVal = maskSensitivePII(params.memoryValue).masked.slice(0, 500);
  const retentionDays = params.retentionDays ?? (params.memoryType === 'short_term' ? 7 : 180);
  const expiresAt = new Date(Date.now() + retentionDays * 86400 * 1000);
  const embeddingVector = computeLocalEmbedding(`${params.memoryKey} ${safeVal}`);

  const existing = await db
    .select({ id: customerMemory.id })
    .from(customerMemory)
    .where(and(eq(customerMemory.customerId, params.customerId), eq(customerMemory.memoryKey, params.memoryKey)))
    .limit(1);

  if (existing.length) {
    await db
      .update(customerMemory)
      .set({
        memoryValue: safeVal,
        memoryType: params.memoryType,
        source: params.source,
        retentionDays,
        expiresAt,
        confidence: params.confidence ?? 0.9,
        embeddingVector,
        metadata: params.metadata ?? {},
        updatedAt: new Date(),
      })
      .where(eq(customerMemory.id, existing[0].id));
  } else {
    await db.insert(customerMemory).values({
      customerId: params.customerId,
      memoryKey: params.memoryKey.slice(0, 100),
      memoryValue: safeVal,
      memoryType: params.memoryType,
      source: params.source,
      retentionDays,
      expiresAt,
      confidence: params.confidence ?? 0.9,
      embeddingVector,
      metadata: params.metadata ?? {},
    });
  }
}

export async function listCustomerMemories(customerId: number) {
  const now = new Date();
  return db
    .select({
      id: customerMemory.id,
      memoryKey: customerMemory.memoryKey,
      memoryValue: customerMemory.memoryValue,
      memoryType: customerMemory.memoryType,
      source: customerMemory.source,
      confidence: customerMemory.confidence,
      retentionDays: customerMemory.retentionDays,
      expiresAt: customerMemory.expiresAt,
      updatedAt: customerMemory.updatedAt,
    })
    .from(customerMemory)
    .where(
      and(
        eq(customerMemory.customerId, customerId),
        or(isNull(customerMemory.expiresAt), gt(customerMemory.expiresAt, now)),
      ),
    )
    .orderBy(desc(customerMemory.updatedAt));
}
