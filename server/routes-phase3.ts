import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  activityLogs,
  agentRuns,
  agentToolCalls,
  attachments,
  conversations,
  customerMemory,
  documentChunks,
  knowledgeDocuments,
  messages,
  ragSettings,
  sandboxOrders,
  users,
} from '../src/db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from './auth.ts';
import {
  ALLOWED_KB_EXTENSIONS,
  ensurePhase3Seeded,
  extractDocumentText,
  getRagSettings,
  hybridRetrieve,
  indexKnowledgeDocument,
  listKnowledgeDocuments,
} from './rag-service.ts';
import { listCustomerMemories, upsertCustomerMemoryEntry } from './memory-service.ts';
import { runAutonomousAgent } from './agent-engine.ts';
import { getProviderAvailability } from './llm-provider.ts';
import { sha256Hex } from '../src/utils/rag-logic.ts';
import { wsHub } from './ws.ts';

export const phase3Router = Router();

const kbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env['UPLOAD_MAX_BYTES'] || 5 * 1024 * 1024) },
});

// Simple sliding-window per-user rate limiter for agent streaming (20 req/min)
const rateWindowMap = new Map<number, number[]>();
function checkAgentRateLimit(userId: number, maxPerMin = 20): boolean {
  const now = Date.now();
  const prev = (rateWindowMap.get(userId) ?? []).filter((ts) => now - ts < 60_000);
  if (prev.length >= maxPerMin) {
    rateWindowMap.set(userId, prev);
    return false;
  }
  prev.push(now);
  rateWindowMap.set(userId, prev);
  return true;
}

// ==================== KNOWLEDGE BASE & HYBRID RAG ====================
phase3Router.get('/rag/documents', requireAuth, async (req: AuthRequest, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const docs = await listKnowledgeDocuments(req.authUser!.role, search);
    res.json({ documents: docs });
  } catch (err) {
    console.error('RAG list docs error:', err);
    res.status(500).json({ error: 'Unable to load knowledge base documents.' });
  }
});

phase3Router.post('/rag/documents/upload', requireAuth, requireRole('admin'), kbUpload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a PDF, DOCX, TXT, CSV, JSON, or Markdown file.' });
    return;
  }
  const safeName = path.basename(req.file.originalname).slice(0, 180);
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_KB_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: 'Supported formats: PDF, DOCX, TXT, CSV, JSON, MD.' });
    return;
  }
  try {
    const { text, fileType } = await extractDocumentText(req.file.buffer, safeName);
    if (!text.trim()) {
      res.status(400).json({ error: 'No readable text could be extracted from the uploaded file.' });
      return;
    }

    const contentHash = sha256Hex(text.trim());
    const dup = await db
      .select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title })
      .from(knowledgeDocuments)
      .where(eq(knowledgeDocuments.contentHash, contentHash))
      .limit(1);
    if (dup.length > 0) {
      res.status(409).json({ error: `Duplicate document detected (matches "${dup[0].title}").` });
      return;
    }

    const title = String(req.body.title || safeName.replace(/\.[^.]+$/, '')).trim().slice(0, 160);
    const category = String(req.body.category || 'Policy').trim().slice(0, 60);
    const accessScopeRaw = String(req.body.accessScope || 'customer');
    const accessScope = ['public', 'customer', 'agent', 'admin'].includes(accessScopeRaw) ? accessScopeRaw : 'customer';
    const version = String(req.body.version || '1.0').trim().slice(0, 20);
    const isFictionalDemo = req.body.isFictionalDemo === 'true' || req.body.isFictionalDemo === true;

    const [created] = await db
      .insert(knowledgeDocuments)
      .values({
        uploadedById: req.authUser!.id,
        title,
        category,
        filename: safeName,
        contentPreview: text.trim().slice(0, 240),
        contentText: text.trim(),
        fileType,
        accessScope,
        indexingStatus: 'pending',
        contentHash,
        isFictionalDemo,
        sizeBytes: req.file.size,
        status: 'draft',
        version,
      })
      .returning();

    const idxResult = await indexKnowledgeDocument(created.id);
    const [refreshed] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, created.id)).limit(1);

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'rag.document_uploaded',
      entityType: 'knowledge_document',
      entityId: String(created.id),
      details: `Uploaded & indexed "${title}" (${fileType}, ${idxResult.chunkCount} chunks, scope: ${accessScope}).`,
    });

    res.status(201).json({ document: refreshed, indexing: idxResult });
  } catch (err) {
    console.error('RAG upload error:', err);
    res.status(500).json({ error: 'Unable to process and index document.' });
  }
});

phase3Router.patch('/rag/documents/:id', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const docId = Number(req.params.id);
  const schema = z.object({
    title: z.string().min(2).max(160).optional(),
    category: z.string().min(2).max(60).optional(),
    version: z.string().min(1).max(20).optional(),
    accessScope: z.enum(['public', 'customer', 'agent', 'admin']).optional(),
    status: z.enum(['indexed', 'indexed_placeholder', 'draft', 'archived']).optional(),
    contentText: z.string().min(10).max(100000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(docId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid document update.' });
    return;
  }
  try {
    const [existing] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, docId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    await db
      .update(knowledgeDocuments)
      .set({
        ...parsed.data,
        contentPreview: parsed.data.contentText ? parsed.data.contentText.slice(0, 240) : existing.contentPreview,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocuments.id, docId));

    // Reindex if content or accessScope changed
    if (parsed.data.contentText || parsed.data.accessScope) {
      await indexKnowledgeDocument(docId);
    }

    const [updated] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, docId)).limit(1);
    res.json({ document: updated });
  } catch (err) {
    console.error('RAG update doc error:', err);
    res.status(500).json({ error: 'Unable to update knowledge document.' });
  }
});

phase3Router.post('/rag/documents/:id/reindex', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId)) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }
  try {
    const idxResult = await indexKnowledgeDocument(docId);
    const [doc] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, docId)).limit(1);
    res.json({ document: doc, indexing: idxResult });
  } catch (err) {
    console.error('RAG reindex error:', err);
    res.status(500).json({ error: 'Unable to reindex document.' });
  }
});

phase3Router.delete('/rag/documents/:id', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId)) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }
  try {
    await db.delete(documentChunks).where(eq(documentChunks.documentId, docId));
    await db.delete(knowledgeDocuments).where(eq(knowledgeDocuments.id, docId));
    res.json({ ok: true });
  } catch (err) {
    console.error('RAG delete doc error:', err);
    res.status(500).json({ error: 'Unable to delete document.' });
  }
});

phase3Router.post('/rag/search', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    query: z.string().min(2).max(500),
    topK: z.number().int().min(1).max(12).optional(),
    category: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a search query (2+ characters).' });
    return;
  }
  try {
    await ensurePhase3Seeded();
    const result = await hybridRetrieve({
      query: parsed.data.query,
      userRole: req.authUser!.role,
      topK: parsed.data.topK ?? 5,
      category: parsed.data.category,
    });
    res.json(result);
  } catch (err) {
    console.error('RAG search error:', err);
    res.status(500).json({ error: 'Unable to run hybrid search.' });
  }
});

phase3Router.get('/rag/settings', requireAuth, async (_req, res) => {
  try {
    const settings = await getRagSettings();
    res.json({ settings, providers: getProviderAvailability() });
  } catch (err) {
    console.error('RAG settings get error:', err);
    res.status(500).json({ error: 'Unable to load RAG settings.' });
  }
});

phase3Router.patch('/rag/settings', requireAuth, requireRole('admin'), async (req: AuthRequest, res) => {
  const schema = z.object({
    chunkSizeTokens: z.number().int().min(100).max(2000).optional(),
    chunkOverlapTokens: z.number().int().min(0).max(400).optional(),
    highConfidenceThreshold: z.number().min(0.5).max(0.99).optional(),
    clarifyThreshold: z.number().min(0.2).max(0.9).optional(),
    llmProvider: z.enum(['gemini', 'openai_compatible', 'ollama']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid RAG settings values.' });
    return;
  }
  try {
    const current = await getRagSettings();
    const high = parsed.data.highConfidenceThreshold ?? current.highConfidenceThreshold;
    const clarify = parsed.data.clarifyThreshold ?? current.clarifyThreshold;
    if (clarify >= high) {
      res.status(400).json({ error: 'Clarification threshold must be lower than the high-confidence answer threshold.' });
      return;
    }
    const [updated] = await db
      .update(ragSettings)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(ragSettings.id, current.id))
      .returning();
    res.json({ settings: updated, providers: getProviderAvailability() });
  } catch (err) {
    console.error('RAG settings update error:', err);
    res.status(500).json({ error: 'Unable to save RAG settings.' });
  }
});

// ==================== CUSTOMER MEMORY (STRICTLY ISOLATED) ====================
phase3Router.get('/memory', requireAuth, async (req: AuthRequest, res) => {
  try {
    const memories = await listCustomerMemories(req.authUser!.id);
    res.json({ memories });
  } catch (err) {
    console.error('Memory list error:', err);
    res.status(500).json({ error: 'Unable to load AI memory.' });
  }
});

phase3Router.delete('/memory/:id', requireAuth, async (req: AuthRequest, res) => {
  const memId = Number(req.params.id);
  if (!Number.isInteger(memId)) {
    res.status(400).json({ error: 'Invalid memory ID.' });
    return;
  }
  try {
    await db
      .delete(customerMemory)
      .where(and(eq(customerMemory.id, memId), eq(customerMemory.customerId, req.authUser!.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('Memory delete error:', err);
    res.status(500).json({ error: 'Unable to delete memory item.' });
  }
});

phase3Router.delete('/memory', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db.delete(customerMemory).where(eq(customerMemory.customerId, req.authUser!.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('Memory clear error:', err);
    res.status(500).json({ error: 'Unable to clear AI memory.' });
  }
});

phase3Router.patch('/memory/retention', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ retentionDays: z.number().int().min(7).max(730) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Retention must be between 7 and 730 days.' });
    return;
  }
  try {
    const newExpiry = new Date(Date.now() + parsed.data.retentionDays * 86400 * 1000);
    await db
      .update(customerMemory)
      .set({ retentionDays: parsed.data.retentionDays, expiresAt: newExpiry, updatedAt: new Date() })
      .where(eq(customerMemory.customerId, req.authUser!.id));
    await upsertCustomerMemoryEntry({
      customerId: req.authUser!.id,
      memoryKey: 'memory_retention_days',
      memoryValue: String(parsed.data.retentionDays),
      memoryType: 'long_term',
      source: 'customer_preference',
      retentionDays: parsed.data.retentionDays,
    });
    res.json({ ok: true, retentionDays: parsed.data.retentionDays });
  } catch (err) {
    console.error('Memory retention update error:', err);
    res.status(500).json({ error: 'Unable to update memory retention.' });
  }
});

// ==================== SANDBOX COMMERCE ORDERS ====================
phase3Router.get('/sandbox/orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensurePhase3Seeded();
    const isStaff = req.authUser!.role === 'agent' || req.authUser!.role === 'admin';
    const rows = isStaff
      ? await db.select().from(sandboxOrders).orderBy(desc(sandboxOrders.createdAt))
      : await db
          .select()
          .from(sandboxOrders)
          .where(eq(sandboxOrders.customerId, req.authUser!.id))
          .orderBy(desc(sandboxOrders.createdAt));
    res.json({ orders: rows, isSandboxDemo: true });
  } catch (err) {
    console.error('Sandbox orders error:', err);
    res.status(500).json({ error: 'Unable to load sandbox orders.' });
  }
});

// ==================== AUTONOMOUS AGENT STREAMING CHAT (SSE) ====================
phase3Router.post('/agent-chat/stream', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    conversationId: z.number().int().positive(),
    content: z.string().min(1).max(4000),
    language: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']).optional(),
    attachmentIds: z.array(z.number().int()).optional(),
    skipCustomerInsert: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid conversation ID and message.' });
    return;
  }
  if (!checkAgentRateLimit(req.authUser!.id)) {
    res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment before sending more messages.' });
    return;
  }

  const [convo] = await db.select().from(conversations).where(eq(conversations.id, parsed.data.conversationId)).limit(1);
  if (!convo) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (req.authUser!.role === 'customer' && convo.userId !== req.authUser!.id) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  // Switch to SSE stream headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const lang = parsed.data.language || convo.language || 'en';
    let userMsgRow = null;

    if (!parsed.data.skipCustomerInsert) {
      const [inserted] = await db
        .insert(messages)
        .values({
          conversationId: convo.id,
          senderId: req.authUser!.id,
          senderRole: req.authUser!.role === 'customer' ? 'customer' : 'agent',
          content: parsed.data.content.trim(),
          language: lang,
          isDemoResponse: false,
        })
        .returning();
      userMsgRow = { ...inserted, senderName: req.authUser!.fullName };

      if (parsed.data.attachmentIds?.length) {
        for (const attId of parsed.data.attachmentIds) {
          await db
            .update(attachments)
            .set({ messageId: inserted.id, updatedAt: new Date() })
            .where(and(eq(attachments.id, attId), eq(attachments.uploadedById, req.authUser!.id)));
        }
      }

      const shouldRetitle = convo.title === 'New support conversation' || convo.title === 'New conversation';
      const newTitle = shouldRetitle ? parsed.data.content.trim().slice(0, 56) : convo.title;
      await db
        .update(conversations)
        .set({ title: newTitle, language: lang, lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(conversations.id, convo.id));

      wsHub.emitToConversation(convo.id, 'message:created', userMsgRow);
      sendEvent('user_message', { message: userMsgRow, conversationTitle: newTitle });
    }

    // If conversation is already handed to human agent, skip AI auto-reply
    if (convo.channel === 'human_agent' && !parsed.data.skipCustomerInsert) {
      wsHub.emitToStaff('conversation:updated', { id: convo.id, lastMessageAt: new Date().toISOString() });
      sendEvent('done', { humanMode: true });
      res.end();
      return;
    }

    const result = await runAutonomousAgent({
      conversationId: convo.id,
      userId: req.authUser!.id,
      userRole: req.authUser!.role,
      userName: req.authUser!.fullName,
      rawMessage: parsed.data.content.trim(),
      language: lang,
      callbacks: {
        onStatus: (step, label) => sendEvent('status', { step, label }),
        onToken: (delta) => sendEvent('token', { delta }),
        onCitations: (citations) => sendEvent('citations', { citations }),
        onTicketCreated: (ticket) => sendEvent('ticket_created', { ticket }),
      },
    });

    const [aiMsg] = await db
      .insert(messages)
      .values({
        conversationId: convo.id,
        senderId: null,
        senderRole: 'ai_demo',
        content: result.replyText,
        language: lang,
        isDemoResponse: !result.isLiveModel,
        metadata: {
          agentRunId: result.agentRunId,
          provider: result.provider,
          modelName: result.modelName,
          isLiveModel: result.isLiveModel,
          errorNotice: result.errorNotice,
          category: result.category,
          emotion: result.emotion,
          priority: result.priority,
          confidenceScore: result.confidenceScore,
          routingDecision: result.routingDecision,
          escalationReason: result.escalationReason,
          citations: result.citations,
          followUpSuggestions: result.followUpSuggestions,
          candidateSolutions: result.candidateSolutions,
          safetyFlags: result.safetyFlags,
          createdTicket: result.createdTicket,
          sandboxOrderFound: result.sandboxOrderFound,
        },
      })
      .returning();

    const aiPayload = {
      ...aiMsg,
      senderName: result.isLiveModel ? `ResolveAI (${result.modelName})` : 'ResolveAI (Grounded Evidence)',
    };
    wsHub.emitToConversation(convo.id, 'message:created', aiPayload);

    sendEvent('agent_meta', {
      aiMessage: aiPayload,
      agentRunId: result.agentRunId,
      confidenceScore: result.confidenceScore,
      routingDecision: result.routingDecision,
      escalationReason: result.escalationReason,
      citations: result.citations,
      followUpSuggestions: result.followUpSuggestions,
      candidateSolutions: result.candidateSolutions,
      safetyFlags: result.safetyFlags,
      stepsTrace: result.stepsTrace,
      createdTicket: result.createdTicket,
      conversationSummary: result.conversationSummary,
      provider: result.provider,
      modelName: result.modelName,
      isLiveModel: result.isLiveModel,
      latencyMs: result.latencyMs,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
    });
    sendEvent('done', { ok: true });
    res.end();
  } catch (err) {
    console.error('Agent stream error:', err);
    sendEvent('error', { error: 'Autonomous agent encountered an error. Please try again.' });
    res.end();
  }
});

phase3Router.get('/agent-chat/:conversationId/summary', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.conversationId);
  if (!Number.isInteger(convoId)) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const [convo] = await db.select().from(conversations).where(eq(conversations.id, convoId)).limit(1);
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (req.authUser!.role === 'customer' && convo.userId !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const lastRun = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.conversationId, convoId))
      .orderBy(desc(agentRuns.createdAt))
      .limit(1);
    res.json({
      conversationId: convoId,
      title: convo.title,
      summary: convo.summary || 'No autonomous agent summary yet.',
      status: convo.status,
      channel: convo.channel,
      latestRun: lastRun[0] ?? null,
    });
  } catch (err) {
    console.error('Summary error:', err);
    res.status(500).json({ error: 'Unable to load conversation summary.' });
  }
});

// ==================== AGENT RUNS & SAFETY AUDIT (STAFF/ADMIN) ====================
phase3Router.get('/agent-runs', requireAuth, requireRole('admin', 'agent'), async (_req, res) => {
  try {
    const runs = await db
      .select({
        id: agentRuns.id,
        conversationId: agentRuns.conversationId,
        ticketId: agentRuns.ticketId,
        userId: agentRuns.userId,
        userName: users.fullName,
        provider: agentRuns.provider,
        modelName: agentRuns.modelName,
        intent: agentRuns.intent,
        category: agentRuns.category,
        emotion: agentRuns.emotion,
        priority: agentRuns.priority,
        confidenceScore: agentRuns.confidenceScore,
        routingDecision: agentRuns.routingDecision,
        escalationReason: agentRuns.escalationReason,
        safetyFlags: agentRuns.safetyFlags,
        citations: agentRuns.citations,
        stepsTrace: agentRuns.stepsTrace,
        promptTokens: agentRuns.promptTokens,
        completionTokens: agentRuns.completionTokens,
        latencyMs: agentRuns.latencyMs,
        createdAt: agentRuns.createdAt,
      })
      .from(agentRuns)
      .innerJoin(users, eq(agentRuns.userId, users.id))
      .orderBy(desc(agentRuns.createdAt))
      .limit(50);

    const toolRows = await db.select().from(agentToolCalls).orderBy(desc(agentToolCalls.createdAt)).limit(150);
    const toolsByRun = new Map<number, typeof toolRows>();
    for (const tc of toolRows) {
      const arr = toolsByRun.get(tc.agentRunId) ?? [];
      arr.push(tc);
      toolsByRun.set(tc.agentRunId, arr);
    }

    const totals = await db
      .select({
        totalRuns: sql<number>`count(*)::int`,
        promptTokens: sql<number>`coalesce(sum(${agentRuns.promptTokens}), 0)::int`,
        completionTokens: sql<number>`coalesce(sum(${agentRuns.completionTokens}), 0)::int`,
        escalatedCount: sql<number>`count(*) filter (where ${agentRuns.routingDecision} = 'escalate')::int`,
      })
      .from(agentRuns);

    res.json({
      runs: runs.map((r) => ({ ...r, toolCalls: toolsByRun.get(r.id) ?? [] })),
      totals: totals[0] ?? { totalRuns: 0, promptTokens: 0, completionTokens: 0, escalatedCount: 0 },
      providers: getProviderAvailability(),
    });
  } catch (err) {
    console.error('Agent runs error:', err);
    res.status(500).json({ error: 'Unable to load autonomous agent runs.' });
  }
});

// Handover metadata for Agent Portal tickets
phase3Router.get('/tickets/:id/agent-handover', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId)) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  try {
    const runs = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.ticketId, ticketId))
      .orderBy(desc(agentRuns.createdAt))
      .limit(1);
    res.json({ handoverRun: runs[0] ?? null });
  } catch (err) {
    console.error('Handover error:', err);
    res.status(500).json({ error: 'Unable to load agent handover details.' });
  }
});
