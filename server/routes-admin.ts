import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, ilike, isNotNull, isNull, or } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  roles,
  users,
  agents,
  conversations,
  tickets,
  feedback,
  knowledgeDocuments,
  activityLogs,
  modelVersions,
  notifications,
} from '../src/db/schema.ts';
import { hashPassword, requireAuth, requireRole, type AuthRequest } from './auth.ts';
import { buildCsvDocument, getInitials } from '../src/utils/resolveai-logic.ts';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('admin'));

// Global Admin Analytics
adminRouter.get('/analytics', async (_req, res) => {
  try {
    const [allUsers, allRoles, allAgents, allConvos, allTickets, allFeedback] = await Promise.all([
      db.select({ id: users.id, roleId: users.roleId, isActive: users.isActive }).from(users),
      db.select({ id: roles.id, name: roles.name }).from(roles),
      db
        .select({
          id: agents.id,
          userId: agents.userId,
          fullName: users.fullName,
          department: agents.department,
          availabilityStatus: agents.availabilityStatus,
          avgRating: agents.avgRating,
          resolvedCount: agents.resolvedCount,
          avgResponseMinutes: agents.avgResponseMinutes,
        })
        .from(agents)
        .innerJoin(users, eq(agents.userId, users.id)),
      db.select({ id: conversations.id, status: conversations.status }).from(conversations),
      db.select().from(tickets).orderBy(desc(tickets.createdAt)),
      db.select({ rating: feedback.rating, isResolved: feedback.isResolved }).from(feedback),
    ]);

    const roleNameById = new Map(allRoles.map((r) => [r.id, r.name]));
    const totalCustomers = allUsers.filter((u) => roleNameById.get(u.roleId) === 'customer').length;
    const totalAgents = allAgents.length;
    const activeConversations = allConvos.filter((c) => c.status !== 'closed').length;
    const totalComplaints = allTickets.length;
    const resolvedTickets = allTickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length;
    const escalatedTickets = allTickets.filter((t) => t.status === 'escalated').length;
    const pendingTickets = allTickets.filter((t) => ['open', 'in_progress', 'waiting_customer'].includes(t.status)).length;
    const unassignedTickets = allTickets.filter((t) => !t.assignedAgentId && t.status !== 'closed').length;

    // Average response & resolution times (calculated from real timestamp deltas)
    const responseDeltas: number[] = [];
    const resolutionDeltas: number[] = [];
    for (const t of allTickets) {
      if (t.firstResponseAt) {
        const mins = (t.firstResponseAt.getTime() - t.createdAt.getTime()) / 60000;
        if (mins >= 0) responseDeltas.push(mins);
      }
      if (t.resolvedAt) {
        const hrs = (t.resolvedAt.getTime() - t.createdAt.getTime()) / 3600000;
        if (hrs >= 0) resolutionDeltas.push(hrs);
      }
    }
    const avgResponseMinutes = responseDeltas.length
      ? Number((responseDeltas.reduce((a, b) => a + b, 0) / responseDeltas.length).toFixed(1))
      : 0;
    const avgResolutionHours = resolutionDeltas.length
      ? Number((resolutionDeltas.reduce((a, b) => a + b, 0) / resolutionDeltas.length).toFixed(1))
      : 0;
    const avgCsat = allFeedback.length
      ? Number((allFeedback.reduce((a, b) => a + b.rating, 0) / allFeedback.length).toFixed(2))
      : 0;

    // Category distribution
    const categoryCounts = new Map<string, number>();
    const priorityCounts = new Map<string, number>();
    const statusCounts = new Map<string, number>();
    const trendByDay = new Map<string, { date: string; created: number; resolved: number }>();

    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      trendByDay.set(key, {
        date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        created: 0,
        resolved: 0,
      });
    }

    for (const t of allTickets) {
      categoryCounts.set(t.category, (categoryCounts.get(t.category) ?? 0) + 1);
      priorityCounts.set(t.priority, (priorityCounts.get(t.priority) ?? 0) + 1);
      statusCounts.set(t.status, (statusCounts.get(t.status) ?? 0) + 1);

      const cKey = t.createdAt.toISOString().slice(0, 10);
      if (trendByDay.has(cKey)) trendByDay.get(cKey)!.created += 1;
      if (t.resolvedAt) {
        const rKey = t.resolvedAt.toISOString().slice(0, 10);
        if (trendByDay.has(rKey)) trendByDay.get(rKey)!.resolved += 1;
      }
    }

    const agentPerformance = allAgents.map((a) => {
      const assigned = allTickets.filter((t) => t.assignedAgentId === a.id);
      const resolvedNow = assigned.filter((t) => t.status === 'resolved' || t.status === 'closed').length;
      return {
        agentId: a.id,
        fullName: a.fullName,
        department: a.department,
        status: a.availabilityStatus,
        activeTickets: assigned.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length,
        resolvedTickets: a.resolvedCount + resolvedNow,
        avgRating: a.avgRating,
        avgResponseMinutes: a.avgResponseMinutes,
      };
    });

    res.json({
      kpis: {
        totalCustomers,
        totalAgents,
        activeConversations,
        totalComplaints,
        resolvedTickets,
        pendingTickets,
        escalatedTickets,
        unassignedTickets,
        avgResponseMinutes,
        avgResolutionHours,
        avgCsat,
        feedbackCount: allFeedback.length,
      },
      categoryDistribution: Array.from(categoryCounts.entries())
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value),
      priorityDistribution: ['critical', 'high', 'medium', 'low'].map((name) => ({
        name,
        value: priorityCounts.get(name) ?? 0,
      })),
      statusDistribution: Array.from(statusCounts.entries()).map(([name, value]) => ({ name, value })),
      ticketTrends: Array.from(trendByDay.values()),
      agentPerformance,
    });
  } catch (err) {
    console.error('Admin analytics error:', err);
    res.status(500).json({ error: 'Unable to load analytics.' });
  }
});

// User / Customer management
adminRouter.get('/users', async (req, res) => {
  try {
    const roleFilter = typeof req.query.role === 'string' ? req.query.role : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        roleId: users.roleId,
        role: roles.name,
        avatarInitials: users.avatarInitials,
        language: users.language,
        isActive: users.isActive,
        isDemoAccount: users.isDemoAccount,
        createdAt: users.createdAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(
        and(
          roleFilter && roleFilter !== 'all' ? eq(roles.name, roleFilter) : undefined,
          search
            ? or(ilike(users.fullName, `%${search}%`), ilike(users.email, `%${search}%`))
            : undefined,
        ),
      )
      .orderBy(desc(users.createdAt));

    const ticketCounts = await db
      .select({ customerId: tickets.customerId, total: count() })
      .from(tickets)
      .groupBy(tickets.customerId);
    const countMap = new Map(ticketCounts.map((t) => [t.customerId, Number(t.total)]));

    res.json({
      users: rows.map((r) => ({ ...r, ticketCount: countMap.get(r.id) ?? 0 })),
    });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Unable to load users.' });
  }
});

const createUserSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  role: z.enum(['customer', 'agent', 'admin']),
  password: z.string().min(8).optional(),
  phone: z.string().max(40).optional(),
  department: z.string().max(80).optional(),
});

adminRouter.post('/users', async (req: AuthRequest, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user details provided.' });
    return;
  }
  try {
    const email = parsed.data.email.toLowerCase().trim();
    const roleRows = await db.select().from(roles).where(eq(roles.name, parsed.data.role)).limit(1);
    if (!roleRows.length) {
      res.status(400).json({ error: 'Selected role does not exist.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        fullName: parsed.data.fullName.trim(),
        email,
        roleId: roleRows[0].id,
        phone: parsed.data.phone ?? '',
        passwordHash: parsed.data.password ? hashPassword(parsed.data.password) : null,
        avatarInitials: getInitials(parsed.data.fullName),
      })
      .returning({ id: users.id, email: users.email, fullName: users.fullName });

    if (parsed.data.role === 'agent') {
      await db.insert(agents).values({
        userId: created.id,
        department: parsed.data.department ?? 'General Support',
        availabilityStatus: 'online',
      });
    }

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'user.created',
      entityType: 'user',
      entityId: String(created.id),
      details: `Created ${parsed.data.role} account for ${created.email}.`,
    });

    res.status(201).json({ user: created });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Unable to create user.' });
  }
});

const patchUserSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  role: z.enum(['customer', 'agent', 'admin']).optional(),
  isActive: z.boolean().optional(),
  phone: z.string().max(40).optional(),
});

adminRouter.patch('/users/:id', async (req: AuthRequest, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId)) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const parsed = patchUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload.' });
    return;
  }
  try {
    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.fullName) {
      updates.fullName = parsed.data.fullName.trim();
      updates.avatarInitials = getInitials(parsed.data.fullName);
    }
    if (typeof parsed.data.isActive === 'boolean') updates.isActive = parsed.data.isActive;
    if (typeof parsed.data.phone === 'string') updates.phone = parsed.data.phone;

    if (parsed.data.role) {
      const roleRow = await db.select().from(roles).where(eq(roles.name, parsed.data.role)).limit(1);
      if (roleRow.length) {
        updates.roleId = roleRow[0].id;
        if (parsed.data.role === 'agent') {
          await db
            .insert(agents)
            .values({ userId: targetId, department: 'General Support', availabilityStatus: 'online' })
            .onConflictDoNothing();
        }
      }
    }

    await db.update(users).set(updates).where(eq(users.id, targetId));
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'user.updated',
      entityType: 'user',
      entityId: String(targetId),
      details: `Updated user #${targetId} settings (${Object.keys(parsed.data).join(', ')}).`,
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Patch user error:', err);
    res.status(500).json({ error: 'Unable to update user.' });
  }
});

// Agents management
adminRouter.get('/agents', async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: agents.id,
        userId: agents.userId,
        fullName: users.fullName,
        email: users.email,
        avatarInitials: users.avatarInitials,
        department: agents.department,
        availabilityStatus: agents.availabilityStatus,
        maxConcurrentTickets: agents.maxConcurrentTickets,
        specialties: agents.specialties,
        avgRating: agents.avgRating,
        resolvedCount: agents.resolvedCount,
        avgResponseMinutes: agents.avgResponseMinutes,
      })
      .from(agents)
      .innerJoin(users, eq(agents.userId, users.id))
      .orderBy(users.fullName);

    const activeTicketCounts = await db
      .select({ agentId: tickets.assignedAgentId, total: count() })
      .from(tickets)
      .where(and(isNotNull(tickets.assignedAgentId), or(eq(tickets.status, 'open'), eq(tickets.status, 'in_progress'), eq(tickets.status, 'escalated'))))
      .groupBy(tickets.assignedAgentId);
    const activeMap = new Map(activeTicketCounts.map((r) => [r.agentId, Number(r.total)]));

    res.json({
      agents: rows.map((a) => ({ ...a, activeTickets: activeMap.get(a.id) ?? 0 })),
    });
  } catch (err) {
    console.error('Admin agents error:', err);
    res.status(500).json({ error: 'Unable to load agents.' });
  }
});

adminRouter.patch('/agents/:id', async (req: AuthRequest, res) => {
  const agentId = Number(req.params.id);
  const schema = z.object({
    department: z.string().min(2).max(80).optional(),
    availabilityStatus: z.enum(['online', 'busy', 'away', 'offline']).optional(),
    maxConcurrentTickets: z.number().int().min(1).max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(agentId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid agent update request.' });
    return;
  }
  try {
    await db
      .update(agents)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(agents.id, agentId));
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'agent.updated',
      entityType: 'agent',
      entityId: String(agentId),
      details: `Updated agent #${agentId} configuration.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Patch agent error:', err);
    res.status(500).json({ error: 'Unable to update agent.' });
  }
});

// Roles management
adminRouter.get('/roles', async (_req, res) => {
  try {
    const roleRows = await db.select().from(roles).orderBy(roles.id);
    const userCounts = await db
      .select({ roleId: users.roleId, total: count() })
      .from(users)
      .groupBy(users.roleId);
    const map = new Map(userCounts.map((c) => [c.roleId, Number(c.total)]));
    res.json({
      roles: roleRows.map((r) => ({ ...r, userCount: map.get(r.id) ?? 0 })),
    });
  } catch (err) {
    console.error('List roles error:', err);
    res.status(500).json({ error: 'Unable to load roles.' });
  }
});

adminRouter.patch('/roles/:id', async (req: AuthRequest, res) => {
  const roleId = Number(req.params.id);
  const schema = z.object({
    description: z.string().min(4).max(300).optional(),
    permissions: z.array(z.string().min(1).max(60)).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(roleId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid role update.' });
    return;
  }
  try {
    await db.update(roles).set({ ...parsed.data, updatedAt: new Date() }).where(eq(roles.id, roleId));
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'role.updated',
      entityType: 'role',
      entityId: String(roleId),
      details: `Updated permissions or description for role #${roleId}.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Patch role error:', err);
    res.status(500).json({ error: 'Unable to update role.' });
  }
});

// Knowledge Base management
adminRouter.get('/knowledge', async (_req, res) => {
  try {
    const docs = await db
      .select({
        id: knowledgeDocuments.id,
        title: knowledgeDocuments.title,
        category: knowledgeDocuments.category,
        filename: knowledgeDocuments.filename,
        contentPreview: knowledgeDocuments.contentPreview,
        sizeBytes: knowledgeDocuments.sizeBytes,
        status: knowledgeDocuments.status,
        version: knowledgeDocuments.version,
        createdAt: knowledgeDocuments.createdAt,
        updatedAt: knowledgeDocuments.updatedAt,
        uploaderName: users.fullName,
      })
      .from(knowledgeDocuments)
      .leftJoin(users, eq(knowledgeDocuments.uploadedById, users.id))
      .orderBy(desc(knowledgeDocuments.updatedAt));
    res.json({ documents: docs });
  } catch (err) {
    console.error('List knowledge docs error:', err);
    res.status(500).json({ error: 'Unable to load knowledge base documents.' });
  }
});

const knowledgeSchema = z.object({
  title: z.string().min(2).max(160),
  category: z.string().min(2).max(60),
  filename: z.string().min(1).max(160).optional(),
  contentText: z.string().min(10).max(50000),
  version: z.string().max(20).optional(),
  status: z.enum(['indexed_placeholder', 'draft', 'archived']).optional(),
});

adminRouter.post('/knowledge', async (req: AuthRequest, res) => {
  const parsed = knowledgeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid title, category, and document text.' });
    return;
  }
  try {
    const preview = parsed.data.contentText.replace(/\s+/g, ' ').trim().slice(0, 180);
    const filename = (parsed.data.filename || `${parsed.data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`).slice(0, 120);
    const [doc] = await db
      .insert(knowledgeDocuments)
      .values({
        uploadedById: req.authUser!.id,
        title: parsed.data.title.trim(),
        category: parsed.data.category.trim(),
        filename,
        contentPreview: preview,
        contentText: parsed.data.contentText,
        sizeBytes: Buffer.byteLength(parsed.data.contentText, 'utf8'),
        status: parsed.data.status ?? 'indexed_placeholder',
        version: parsed.data.version ?? '1.0',
      })
      .returning();

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'knowledge.created',
      entityType: 'knowledge_document',
      entityId: String(doc.id),
      details: `Added "${doc.title}" (${doc.category}) to knowledge base.`,
    });

    res.status(201).json({ document: doc });
  } catch (err) {
    console.error('Create knowledge doc error:', err);
    res.status(500).json({ error: 'Unable to save document.' });
  }
});

adminRouter.delete('/knowledge/:id', async (req: AuthRequest, res) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId)) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }
  try {
    await db.delete(knowledgeDocuments).where(eq(knowledgeDocuments.id, docId));
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'knowledge.deleted',
      entityType: 'knowledge_document',
      entityId: String(docId),
      details: `Deleted knowledge base document #${docId}.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete knowledge doc error:', err);
    res.status(500).json({ error: 'Unable to delete document.' });
  }
});

// Activity Logs
adminRouter.get('/logs', async (_req, res) => {
  try {
    const logs = await db
      .select({
        id: activityLogs.id,
        action: activityLogs.action,
        entityType: activityLogs.entityType,
        entityId: activityLogs.entityId,
        details: activityLogs.details,
        createdAt: activityLogs.createdAt,
        actorName: users.fullName,
        actorEmail: users.email,
      })
      .from(activityLogs)
      .leftJoin(users, eq(activityLogs.userId, users.id))
      .orderBy(desc(activityLogs.createdAt))
      .limit(100);
    res.json({ logs });
  } catch (err) {
    console.error('Activity logs error:', err);
    res.status(500).json({ error: 'Unable to load activity logs.' });
  }
});

// AI Model Versions registry
adminRouter.get('/models', async (_req, res) => {
  try {
    const models = await db.select().from(modelVersions).orderBy(modelVersions.id);
    res.json({ models });
  } catch (err) {
    console.error('List models error:', err);
    res.status(500).json({ error: 'Unable to load AI model registry.' });
  }
});

adminRouter.patch('/models/:id', async (req: AuthRequest, res) => {
  const modelId = Number(req.params.id);
  const schema = z.object({
    isActive: z.boolean().optional(),
    accuracyNote: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(modelId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid model update.' });
    return;
  }
  try {
    await db
      .update(modelVersions)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(modelVersions.id, modelId));
    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'model.updated',
      entityType: 'model_version',
      entityId: String(modelId),
      details: `Updated model registry entry #${modelId}.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Patch model error:', err);
    res.status(500).json({ error: 'Unable to update model version.' });
  }
});

// CSV Report Export
adminRouter.get('/reports/export', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        ticketCode: tickets.ticketCode,
        subject: tickets.subject,
        category: tickets.category,
        priority: tickets.priority,
        status: tickets.status,
        emotion: tickets.customerEmotion,
        orderNumber: tickets.orderNumber,
        customerName: users.fullName,
        customerEmail: users.email,
        createdAt: tickets.createdAt,
        resolvedAt: tickets.resolvedAt,
      })
      .from(tickets)
      .innerJoin(users, eq(tickets.customerId, users.id))
      .orderBy(desc(tickets.createdAt));

    const csv = buildCsvDocument(
      [
        'Ticket ID',
        'Subject',
        'Category',
        'Priority',
        'Status',
        'Emotion (Demo Label)',
        'Order Number',
        'Customer Name',
        'Customer Email',
        'Created At',
        'Resolved At',
      ],
      rows.map((r) => [
        r.ticketCode,
        r.subject,
        r.category,
        r.priority,
        r.status,
        r.emotion,
        r.orderNumber ?? '',
        r.customerName,
        r.customerEmail,
        r.createdAt.toISOString(),
        r.resolvedAt ? r.resolvedAt.toISOString() : '',
      ]),
    );

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'report.exported',
      entityType: 'ticket_report',
      entityId: 'csv',
      details: `Exported ${rows.length} ticket rows to CSV.`,
    });

    await db.insert(notifications).values({
      userId: req.authUser!.id,
      title: 'CSV report exported',
      body: `Exported ${rows.length} support tickets.`,
      type: 'system',
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="resolveai-tickets-report.csv"');
    res.send(csv);
  } catch (err) {
    console.error('Export CSV error:', err);
    res.status(500).json({ error: 'Unable to export report.' });
  }
});

// Keep unassigned filter helper referenced safely
export const _unused = isNull;
