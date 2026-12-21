import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { and, count, desc, eq, ilike, isNull, ne, or } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';

import { db } from './src/db/index.ts';
import {
  roles,
  users,
  agents,
  conversations,
  messages,
  tickets,
  ticketHistory,
  ticketAssignments,
  feedback,
  attachments,
  notifications,
  customerMemory,
  aiPredictions,
  activityLogs,
  emotionEvents,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  loadAuthenticatedUserById,
  requireAuth,
  requireRole,
  type AuthRequest,
  type UserRoleName,
} from './server/auth.ts';
import { aiServices } from './server/ai-services.ts';
import { ensureSeeded } from './server/seed.ts';
import { wsHub } from './server/ws.ts';
import { adminRouter } from './server/routes-admin.ts';
import { aiRouter } from './server/routes-ai.ts';
import { phase3Router } from './server/routes-phase3.ts';
import { ensurePhase3Seeded } from './server/rag-service.ts';
import { phase4Router } from './server/routes-phase4.ts';
import { ensurePhase4Seeded, promTelemetry } from './server/phase4-services.ts';
import { detectEmotionStub, classifyComplaintStub } from './src/utils/ml-logic.ts';
import {
  canTransitionTicketStatus,
  generateTicketCode,
  getInitials,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  validatePasswordStrength,
} from './src/utils/resolveai-logic.ts';

const app = express();
const PORT = Number(process.env['PORT'] || 3000);
const ALLOW_DEMO_ACCOUNTS = process.env['ALLOW_DEMO_ACCOUNTS'] !== 'false';
const UPLOAD_MAX_BYTES = Number(process.env['UPLOAD_MAX_BYTES'] || 5 * 1024 * 1024);
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.txt', '.csv', '.md']);

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Prometheus request telemetry middleware (skip /metrics self-scrape noise)
app.use((req, res, next) => {
  if (req.path === '/metrics') {
    next();
    return;
  }
  const start = Date.now();
  res.on('finish', () => {
    promTelemetry.recordRequest(res.statusCode, Date.now() - start);
  });
  next();
});

// File upload handler (strict allowlist + size limit + path confinement)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_MAX_BYTES },
});

// ==================== HEALTH ====================
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ResolveAI', phase: 'Phase 4' });
});

// ==================== AUTH ROUTES ====================
const registerSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  phone: z.string().max(40).optional(),
});

app.post('/api/auth/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill in your name, a valid email, and an 8+ character password.' });
    return;
  }
  const pwCheck = validatePasswordStrength(parsed.data.password);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }
  try {
    await ensureSeeded();
    const email = parsed.data.email.toLowerCase().trim();
    const customerRole = await db.select().from(roles).where(eq(roles.name, 'customer')).limit(1);
    const [created] = await db
      .insert(users)
      .values({
        roleId: customerRole[0].id,
        email,
        fullName: parsed.data.fullName.trim(),
        passwordHash: hashPassword(parsed.data.password),
        phone: parsed.data.phone ?? '',
        avatarInitials: getInitials(parsed.data.fullName),
      })
      .returning({ id: users.id });

    const authUser = await loadAuthenticatedUserById(created.id);
    if (!authUser) throw new Error('User load failed');

    await db.insert(activityLogs).values({
      userId: authUser.id,
      action: 'auth.registered',
      entityType: 'user',
      entityId: String(authUser.id),
      details: `New customer registered: ${authUser.email}.`,
    });

    await db.insert(notifications).values({
      userId: authUser.id,
      title: 'Welcome to ResolveAI',
      body: 'Start a conversation or submit a support ticket anytime.',
      type: 'system',
    });

    const token = signSessionToken({ sub: authUser.id, email: authUser.email, role: authUser.role });
    res.status(201).json({ token, user: authUser });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('Register error:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post('/api/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter both email and password.' });
    return;
  }
  try {
    await ensureSeeded();
    const email = parsed.data.email.toLowerCase().trim();
    const found = await db
      .select({ id: users.id, passwordHash: users.passwordHash, isActive: users.isActive })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!found.length || !found[0].isActive || !verifyPassword(parsed.data.password, found[0].passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const authUser = await loadAuthenticatedUserById(found[0].id);
    if (!authUser) {
      res.status(401).json({ error: 'Account is inactive.' });
      return;
    }

    const token = signSessionToken({ sub: authUser.id, email: authUser.email, role: authUser.role });
    res.json({ token, user: authUser });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

app.post('/api/auth/demo-session', async (req, res) => {
  if (!ALLOW_DEMO_ACCOUNTS) {
    res.status(403).json({ error: 'Demo accounts are disabled in this environment.' });
    return;
  }
  const roleSchema = z.object({ role: z.enum(['customer', 'agent', 'admin']) });
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select customer, agent, or admin.' });
    return;
  }
  try {
    await ensureSeeded();
    const demoEmails: Record<UserRoleName, string> = {
      customer: 'maya.patel@shopdemo.local',
      agent: 'jordan.brooks@resolveai.local',
      admin: 'elena.ross@resolveai.local',
    };
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, demoEmails[parsed.data.role]))
      .limit(1);
    if (!rows.length) {
      res.status(404).json({ error: 'Demo account is not available.' });
      return;
    }
    const authUser = await loadAuthenticatedUserById(rows[0].id);
    if (!authUser) {
      res.status(404).json({ error: 'Demo account is inactive.' });
      return;
    }
    const token = signSessionToken({ sub: authUser.id, email: authUser.email, role: authUser.role });
    res.json({ token, user: authUser });
  } catch (err) {
    console.error('Demo session error:', err);
    res.status(500).json({ error: 'Unable to open demo workspace.' });
  }
});

app.post('/api/auth/google', async (req, res) => {
  const schema = z.object({ idToken: z.string().min(10) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing Google sign-in token.' });
    return;
  }
  try {
    await ensureSeeded();
    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken);
    const email = (decoded.email ?? '').toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Google account must provide an email address.' });
      return;
    }
    const displayName = decoded.name || email.split('@')[0];
    const ownerEmail = 'harthikreddy14@gmail.com';
    const targetRoleName: UserRoleName = email === ownerEmail ? 'admin' : 'customer';
    const roleRows = await db.select().from(roles).where(eq(roles.name, targetRoleName)).limit(1);
    const existing = await db.select({ id: users.id }).from(users).where(or(eq(users.uid, decoded.uid), eq(users.email, email))).limit(1);

    let userId: number;
    if (existing.length) {
      userId = existing[0].id;
      await db
        .update(users)
        .set({ uid: decoded.uid, updatedAt: new Date() })
        .where(eq(users.id, userId));
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          email,
          fullName: displayName,
          roleId: roleRows[0].id,
          avatarInitials: getInitials(displayName),
        })
        .returning({ id: users.id });
      userId = inserted.id;
    }

    const authUser = await loadAuthenticatedUserById(userId);
    if (!authUser) throw new Error('Unable to load user');
    const token = signSessionToken({ sub: authUser.id, email: authUser.email, role: authUser.role });
    res.json({ token, user: authUser });
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(401).json({ error: 'Google sign-in verification failed.' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const schema = z.object({ email: z.string().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  try {
    await ensureSeeded();
    const email = parsed.data.email.toLowerCase().trim();
    const found = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    let previewResetToken: string | undefined;
    if (found.length) {
      const resetToken = crypto.randomBytes(18).toString('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await db
        .update(users)
        .set({ resetToken, resetTokenExpiresAt: expiresAt, updatedAt: new Date() })
        .where(eq(users.id, found[0].id));
      // Surface token in preview response only when email transport is unconfigured
      if (ALLOW_DEMO_ACCOUNTS) previewResetToken = resetToken;
    }
    res.json({
      message: 'If an account matches that email, a reset link/token has been generated.',
      previewResetToken,
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Unable to initiate password reset.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  const schema = z.object({
    token: z.string().min(8),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid reset token and 8+ character password are required.' });
    return;
  }
  const pwCheck = validatePasswordStrength(parsed.data.newPassword);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }
  try {
    const found = await db
      .select({ id: users.id, resetTokenExpiresAt: users.resetTokenExpiresAt })
      .from(users)
      .where(eq(users.resetToken, parsed.data.token.trim()))
      .limit(1);
    if (!found.length || !found[0].resetTokenExpiresAt || found[0].resetTokenExpiresAt < new Date()) {
      res.status(400).json({ error: 'Reset token is invalid or has expired.' });
      return;
    }
    await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.newPassword),
        resetToken: null,
        resetTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, found[0].id));
    res.json({ message: 'Password updated. You may now sign in.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Unable to reset password.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(120).optional(),
    phone: z.string().max(40).optional(),
    language: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']).optional(),
    theme: z.enum(['light', 'dark']).optional(),
    notificationsEnabled: z.boolean().optional(),
    emailDigest: z.boolean().optional(),
    privacyShareHistory: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile settings.' });
    return;
  }
  try {
    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date(), ...parsed.data };
    if (parsed.data.fullName) {
      updates.fullName = parsed.data.fullName.trim();
      updates.avatarInitials = getInitials(parsed.data.fullName);
    }
    await db.update(users).set(updates).where(eq(users.id, req.authUser!.id));
    const updated = await loadAuthenticatedUserById(req.authUser!.id);
    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Unable to save profile settings.' });
  }
});

app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid new password.' });
    return;
  }
  const pwCheck = validatePasswordStrength(parsed.data.newPassword);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }
  try {
    const row = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, req.authUser!.id))
      .limit(1);
    if (row[0]?.passwordHash && !verifyPassword(parsed.data.currentPassword ?? '', row[0].passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    await db
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword), updatedAt: new Date() })
      .where(eq(users.id, req.authUser!.id));
    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Unable to update password.' });
  }
});

// ==================== CUSTOMER DASHBOARD ====================
app.get('/api/dashboard/customer', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const [myTickets, myConvos, myNotifications] = await Promise.all([
      db
        .select()
        .from(tickets)
        .where(eq(tickets.customerId, userId))
        .orderBy(desc(tickets.updatedAt)),
      db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, userId))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(5),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(6),
    ]);

    const totalComplaints = myTickets.length;
    const pendingComplaints = myTickets.filter((t) =>
      ['open', 'in_progress', 'waiting_customer', 'escalated'].includes(t.status),
    ).length;
    const resolvedComplaints = myTickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length;

    res.json({
      stats: { totalComplaints, pendingComplaints, resolvedComplaints, unreadNotifications: myNotifications.filter((n) => !n.isRead).length },
      recentTickets: myTickets.slice(0, 5),
      recentConversations: myConvos,
      notifications: myNotifications,
    });
  } catch (err) {
    console.error('Customer dashboard error:', err);
    res.status(500).json({ error: 'Unable to load dashboard summary.' });
  }
});

// ==================== CONVERSATIONS & MESSAGES ====================
app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const rows = await db
      .select({
        id: conversations.id,
        userId: conversations.userId,
        customerName: users.fullName,
        assignedAgentId: conversations.assignedAgentId,
        title: conversations.title,
        language: conversations.language,
        status: conversations.status,
        channel: conversations.channel,
        lastMessageAt: conversations.lastMessageAt,
        createdAt: conversations.createdAt,
      })
      .from(conversations)
      .innerJoin(users, eq(conversations.userId, users.id))
      .where(
        and(
          user.role === 'customer' ? eq(conversations.userId, user.id) : undefined,
          search ? ilike(conversations.title, `%${search}%`) : undefined,
        ),
      )
      .orderBy(desc(conversations.lastMessageAt));

    res.json({ conversations: rows });
  } catch (err) {
    console.error('List conversations error:', err);
    res.status(500).json({ error: 'Unable to load conversations.' });
  }
});

app.post('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    title: z.string().min(1).max(140).optional(),
    language: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  try {
    const [created] = await db
      .insert(conversations)
      .values({
        userId: req.authUser!.id,
        title: parsed.success && parsed.data.title ? parsed.data.title.trim() : 'New support conversation',
        language: (parsed.success && parsed.data.language) || req.authUser!.language || 'en',
        status: 'active',
        channel: 'ai_demo',
      })
      .returning();
    res.status(201).json({ conversation: created });
  } catch (err) {
    console.error('Create conversation error:', err);
    res.status(500).json({ error: 'Unable to create conversation.' });
  }
});

app.patch('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
  const schema = z.object({
    title: z.string().min(1).max(140).optional(),
    language: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']).optional(),
    status: z.enum(['active', 'escalated', 'closed']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(convoId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid conversation update.' });
    return;
  }
  try {
    const [existing] = await db.select().from(conversations).where(eq(conversations.id, convoId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (req.authUser!.role === 'customer' && existing.userId !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const [updated] = await db
      .update(conversations)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(conversations.id, convoId))
      .returning();
    wsHub.emitToConversation(convoId, 'conversation:updated', updated);
    res.json({ conversation: updated });
  } catch (err) {
    console.error('Update conversation error:', err);
    res.status(500).json({ error: 'Unable to update conversation.' });
  }
});

app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
  if (!Number.isInteger(convoId)) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const [existing] = await db.select().from(conversations).where(eq(conversations.id, convoId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (req.authUser!.role === 'customer' && existing.userId !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    await db.delete(conversations).where(eq(conversations.id, convoId));
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete conversation error:', err);
    res.status(500).json({ error: 'Unable to delete conversation.' });
  }
});

app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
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
    const rows = await db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        senderName: users.fullName,
        senderRole: messages.senderRole,
        content: messages.content,
        language: messages.language,
        isDemoResponse: messages.isDemoResponse,
        reaction: messages.reaction,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(eq(messages.conversationId, convoId))
      .orderBy(messages.createdAt);

    res.json({ conversation: convo, messages: rows });
  } catch (err) {
    console.error('List messages error:', err);
    res.status(500).json({ error: 'Unable to load messages.' });
  }
});

app.post('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
  const schema = z.object({
    content: z.string().min(1).max(4000),
    language: z.enum(['en', 'te', 'hi', 'ta', 'es', 'fr', 'de']).optional(),
    attachmentIds: z.array(z.number().int()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(convoId) || !parsed.success) {
    res.status(400).json({ error: 'Please enter a message before sending.' });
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

    const senderRole = req.authUser!.role === 'customer' ? 'customer' : 'agent';
    const lang = parsed.data.language ?? convo.language;

    const [createdMsg] = await db
      .insert(messages)
      .values({
        conversationId: convoId,
        senderId: req.authUser!.id,
        senderRole,
        content: parsed.data.content.trim(),
        language: lang,
        isDemoResponse: false,
      })
      .returning();

    if (parsed.data.attachmentIds?.length) {
      for (const attId of parsed.data.attachmentIds) {
        await db
          .update(attachments)
          .set({ messageId: createdMsg.id, updatedAt: new Date() })
          .where(and(eq(attachments.id, attId), eq(attachments.uploadedById, req.authUser!.id)));
      }
    }

    // Auto-title new conversations from first message
    const shouldRetitle = convo.title === 'New support conversation' || convo.title === 'New conversation';
    const newTitle = shouldRetitle ? parsed.data.content.trim().slice(0, 56) : convo.title;

    await db
      .update(conversations)
      .set({ title: newTitle, language: lang, lastMessageAt: new Date(), updatedAt: new Date() })
      .where(eq(conversations.id, convoId));

    const msgPayload = { ...createdMsg, senderName: req.authUser!.fullName };
    wsHub.emitToConversation(convoId, 'message:created', msgPayload);

    let aiReplyPayload = null;
    // Generate clearly labeled Phase 1 Demo Response when customer chats in ai_demo mode
    if (senderRole === 'customer' && convo.channel === 'ai_demo') {
      const demo = await aiServices.llm.generateDemoReply(parsed.data.content, lang);
      const [aiMsg] = await db
        .insert(messages)
        .values({
          conversationId: convoId,
          senderId: null,
          senderRole: 'ai_demo',
          content: demo.reply,
          language: lang,
          isDemoResponse: true,
          metadata: {
            category: demo.category,
            emotion: demo.emotion,
            priority: demo.priority,
            sources: demo.sources,
            phaseNote: demo.phaseNote,
          },
        })
        .returning();

      const mlCls = classifyComplaintStub(parsed.data.content);
      const mlEmo = detectEmotionStub(parsed.data.content);

      await db.insert(aiPredictions).values({
        conversationId: convoId,
        predictionType: 'complaint_classification',
        predictedValue: mlCls.category,
        confidenceScore: mlCls.confidence,
        probabilityDistribution: Object.fromEntries(mlCls.topCandidates.map((c) => [c.category, c.probability])),
        sourceMode: 'pre_training_stub',
        modelVersionStr: '0.2-pretraining',
        isDemoPlaceholder: true,
        explanation: 'Phase 2 pre-training fallback (train mBERT in Google Colab for calibrated inference).',
      });

      await db.insert(emotionEvents).values({
        conversationId: convoId,
        messageId: createdMsg.id,
        emotion: mlEmo.emotion,
        confidence: mlEmo.confidence,
        distribution: mlEmo.distribution,
        modelVersion: '0.2-pretraining',
        isArtifactBacked: false,
      });

      aiReplyPayload = { ...aiMsg, senderName: 'ResolveAI (Phase 2 Pre-Training)' };
      wsHub.emitToConversation(convoId, 'message:created', aiReplyPayload);
    } else if (senderRole === 'agent' && convo.userId !== req.authUser!.id) {
      await db.insert(notifications).values({
        userId: convo.userId,
        title: `New message from ${req.authUser!.fullName}`,
        body: parsed.data.content.trim().slice(0, 100),
        type: 'chat',
      });
      wsHub.emitToUser(convo.userId, 'notification:created', {
        title: `New message from ${req.authUser!.fullName}`,
      });
    } else if (senderRole === 'customer') {
      wsHub.emitToStaff('conversation:updated', { id: convoId, lastMessageAt: new Date().toISOString() });
    }

    res.status(201).json({ message: msgPayload, aiReply: aiReplyPayload, conversationTitle: newTitle });
  } catch (err) {
    console.error('Send message error:', err);
    res.status(500).json({ error: 'Unable to send message.' });
  }
});

app.patch('/api/messages/:id/reaction', requireAuth, async (req: AuthRequest, res) => {
  const msgId = Number(req.params.id);
  const schema = z.object({ reaction: z.enum(['like', 'dislike']).nullable() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(msgId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid reaction.' });
    return;
  }
  try {
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const [convo] = await db.select().from(conversations).where(eq(conversations.id, msg.conversationId)).limit(1);
    if (req.authUser!.role === 'customer' && convo?.userId !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    await db.update(messages).set({ reaction: parsed.data.reaction, updatedAt: new Date() }).where(eq(messages.id, msgId));
    res.json({ ok: true, reaction: parsed.data.reaction });
  } catch (err) {
    console.error('Reaction error:', err);
    res.status(500).json({ error: 'Unable to record feedback.' });
  }
});

app.post('/api/conversations/:id/escalate', requireAuth, async (req: AuthRequest, res) => {
  const convoId = Number(req.params.id);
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

    const onlineAgents = await db
      .select({ id: agents.id, userId: agents.userId, fullName: users.fullName })
      .from(agents)
      .innerJoin(users, eq(agents.userId, users.id))
      .where(eq(agents.availabilityStatus, 'online'))
      .limit(1);
    const chosen = onlineAgents[0] ?? null;

    const [updated] = await db
      .update(conversations)
      .set({
        channel: 'human_agent',
        status: 'escalated',
        assignedAgentId: chosen?.id ?? convo.assignedAgentId,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, convoId))
      .returning();

    const sysText = chosen
      ? `Conversation transferred to human support agent ${chosen.fullName}. Live messaging is now active.`
      : 'Conversation queued for the next available human support agent.';

    const [sysMsg] = await db
      .insert(messages)
      .values({
        conversationId: convoId,
        senderRole: 'system',
        content: sysText,
        isDemoResponse: false,
      })
      .returning();

    if (chosen) {
      await db.insert(notifications).values({
        userId: chosen.userId,
        title: 'Live chat escalation',
        body: `${req.authUser!.fullName} requested a human agent on "${convo.title}".`,
        type: 'chat',
      });
      wsHub.emitToUser(chosen.userId, 'notification:created', { title: 'Live chat escalation' });
    }
    wsHub.emitToConversation(convoId, 'message:created', { ...sysMsg, senderName: 'System' });
    wsHub.emitToConversation(convoId, 'conversation:updated', updated);
    wsHub.emitToStaff('conversation:updated', updated);

    res.json({ conversation: updated, systemMessage: { ...sysMsg, senderName: 'System' } });
  } catch (err) {
    console.error('Escalate error:', err);
    res.status(500).json({ error: 'Unable to connect to a human agent right now.' });
  }
});

// ==================== TICKETS ====================
app.get('/api/tickets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const scope = typeof req.query.scope === 'string' ? req.query.scope : '';

    const rows = await db
      .select({
        id: tickets.id,
        ticketCode: tickets.ticketCode,
        customerId: tickets.customerId,
        customerName: users.fullName,
        customerEmail: users.email,
        conversationId: tickets.conversationId,
        assignedAgentId: tickets.assignedAgentId,
        category: tickets.category,
        subject: tickets.subject,
        description: tickets.description,
        orderNumber: tickets.orderNumber,
        priority: tickets.priority,
        status: tickets.status,
        customerEmotion: tickets.customerEmotion,
        attemptedSolutions: tickets.attemptedSolutions,
        resolutionSummary: tickets.resolutionSummary,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
        resolvedAt: tickets.resolvedAt,
      })
      .from(tickets)
      .innerJoin(users, eq(tickets.customerId, users.id))
      .where(
        and(
          user.role === 'customer' ? eq(tickets.customerId, user.id) : undefined,
          scope === 'mine' && user.agentId ? eq(tickets.assignedAgentId, user.agentId) : undefined,
          scope === 'unassigned' ? isNull(tickets.assignedAgentId) : undefined,
          scope === 'critical' ? eq(tickets.priority, 'critical') : undefined,
          status && status !== 'all' ? eq(tickets.status, status) : undefined,
          category && category !== 'all' ? eq(tickets.category, category) : undefined,
          priority && priority !== 'all' ? eq(tickets.priority, priority) : undefined,
          search
            ? or(
                ilike(tickets.ticketCode, `%${search}%`),
                ilike(tickets.subject, `%${search}%`),
                ilike(tickets.orderNumber, `%${search}%`),
                ilike(users.fullName, `%${search}%`),
              )
            : undefined,
        ),
      )
      .orderBy(desc(tickets.updatedAt));

    const agentRows = await db
      .select({ id: agents.id, fullName: users.fullName })
      .from(agents)
      .innerJoin(users, eq(agents.userId, users.id));
    const agentMap = new Map(agentRows.map((a) => [a.id, a.fullName]));

    res.json({
      tickets: rows.map((t) => ({
        ...t,
        assignedAgentName: t.assignedAgentId ? agentMap.get(t.assignedAgentId) ?? 'Assigned' : null,
      })),
    });
  } catch (err) {
    console.error('List tickets error:', err);
    res.status(500).json({ error: 'Unable to load tickets.' });
  }
});

const createTicketSchema = z.object({
  category: z.enum(TICKET_CATEGORIES),
  subject: z.string().min(4).max(180),
  description: z.string().min(10).max(5000),
  orderNumber: z.string().max(60).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  conversationId: z.number().int().optional(),
  attachmentIds: z.array(z.number().int()).optional(),
});

app.post('/api/tickets', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a category, subject, and description (at least 10 characters).' });
    return;
  }
  try {
    const [{ total }] = await db.select({ total: count() }).from(tickets);
    const ticketCode = generateTicketCode(1001 + Number(total) + Math.floor(Math.random() * 5));
    const cls = aiServices.classifier.classify(`${parsed.data.subject} ${parsed.data.description}`);
    const emo = aiServices.emotion.detect(`${parsed.data.subject} ${parsed.data.description}`);
    const pri = aiServices.priority.predict(`${parsed.data.subject} ${parsed.data.description}`);

    const [created] = await db
      .insert(tickets)
      .values({
        ticketCode,
        customerId: req.authUser!.id,
        conversationId: parsed.data.conversationId ?? null,
        category: parsed.data.category,
        subject: parsed.data.subject.trim(),
        description: parsed.data.description.trim(),
        orderNumber: (parsed.data.orderNumber ?? '').trim(),
        priority: parsed.data.priority ?? pri.priority,
        status: 'open',
        customerEmotion: emo.emotion,
      })
      .returning();

    if (parsed.data.attachmentIds?.length) {
      for (const attId of parsed.data.attachmentIds) {
        await db
          .update(attachments)
          .set({ ticketId: created.id, updatedAt: new Date() })
          .where(and(eq(attachments.id, attId), eq(attachments.uploadedById, req.authUser!.id)));
      }
    }

    await db.insert(ticketHistory).values({
      ticketId: created.id,
      actorId: req.authUser!.id,
      eventType: 'created',
      newValue: 'open',
      note: `Ticket ${created.ticketCode} created by ${req.authUser!.fullName}.`,
      isInternal: false,
    });

    const mlCls = classifyComplaintStub(`${parsed.data.subject} ${parsed.data.description}`);
    const mlEmo = detectEmotionStub(`${parsed.data.subject} ${parsed.data.description}`);

    await db.insert(aiPredictions).values([
      {
        ticketId: created.id,
        predictionType: 'complaint_classification',
        predictedValue: mlCls.category,
        confidenceScore: mlCls.confidence,
        probabilityDistribution: Object.fromEntries(mlCls.topCandidates.map((c) => [c.category, c.probability])),
        sourceMode: 'pre_training_stub',
        modelVersionStr: '0.2-pretraining',
        isDemoPlaceholder: true,
        explanation: 'Phase 2 pre-training fallback (train mBERT in Google Colab).',
      },
      {
        ticketId: created.id,
        predictionType: 'emotion_detection',
        predictedValue: mlEmo.emotion,
        confidenceScore: mlEmo.confidence,
        probabilityDistribution: mlEmo.distribution,
        sourceMode: 'pre_training_stub',
        modelVersionStr: '0.2-pretraining',
        isDemoPlaceholder: true,
        explanation: '7-class emotion detection pre-training fallback.',
      },
    ]);

    await db.insert(emotionEvents).values({
      ticketId: created.id,
      conversationId: parsed.data.conversationId ?? null,
      emotion: mlEmo.emotion,
      confidence: mlEmo.confidence,
      distribution: mlEmo.distribution,
      modelVersion: '0.2-pretraining',
      isArtifactBacked: false,
    });

    await db.insert(notifications).values({
      userId: req.authUser!.id,
      title: `Ticket ${created.ticketCode} created`,
      body: `We received your ${created.category.toLowerCase()} request: "${created.subject}".`,
      type: 'ticket',
      relatedTicketId: created.id,
    });

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'ticket.created',
      entityType: 'ticket',
      entityId: created.ticketCode,
      details: `Created ticket ${created.ticketCode} (${created.category}, ${created.priority}).`,
    });

    wsHub.emitToStaff('ticket:created', created);
    res.status(201).json({ ticket: created });
  } catch (err) {
    console.error('Create ticket error:', err);
    res.status(500).json({ error: 'Unable to create ticket.' });
  }
});

app.get('/api/tickets/:id', requireAuth, async (req: AuthRequest, res) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId)) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  try {
    const rows = await db
      .select({
        id: tickets.id,
        ticketCode: tickets.ticketCode,
        customerId: tickets.customerId,
        customerName: users.fullName,
        customerEmail: users.email,
        customerPhone: users.phone,
        customerLanguage: users.language,
        conversationId: tickets.conversationId,
        assignedAgentId: tickets.assignedAgentId,
        category: tickets.category,
        subject: tickets.subject,
        description: tickets.description,
        orderNumber: tickets.orderNumber,
        priority: tickets.priority,
        status: tickets.status,
        customerEmotion: tickets.customerEmotion,
        attemptedSolutions: tickets.attemptedSolutions,
        resolutionSummary: tickets.resolutionSummary,
        firstResponseAt: tickets.firstResponseAt,
        resolvedAt: tickets.resolvedAt,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .innerJoin(users, eq(tickets.customerId, users.id))
      .where(eq(tickets.id, ticketId))
      .limit(1);

    if (!rows.length) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const ticket = rows[0];
    if (req.authUser!.role === 'customer' && ticket.customerId !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const isStaff = req.authUser!.role === 'agent' || req.authUser!.role === 'admin';
    const [historyRows, attRows, predRows, memories] = await Promise.all([
      db
        .select({
          id: ticketHistory.id,
          eventType: ticketHistory.eventType,
          oldValue: ticketHistory.oldValue,
          newValue: ticketHistory.newValue,
          note: ticketHistory.note,
          isInternal: ticketHistory.isInternal,
          createdAt: ticketHistory.createdAt,
          actorName: users.fullName,
        })
        .from(ticketHistory)
        .leftJoin(users, eq(ticketHistory.actorId, users.id))
        .where(
          and(
            eq(ticketHistory.ticketId, ticketId),
            isStaff ? undefined : eq(ticketHistory.isInternal, false),
          ),
        )
        .orderBy(desc(ticketHistory.createdAt)),
      db.select().from(attachments).where(eq(attachments.ticketId, ticketId)),
      isStaff ? db.select().from(aiPredictions).where(eq(aiPredictions.ticketId, ticketId)) : Promise.resolve([]),
      isStaff ? db.select().from(customerMemory).where(eq(customerMemory.customerId, ticket.customerId)) : Promise.resolve([]),
    ]);

    const resPred = aiServices.resolution.predict(ticket.category, ticket.priority);
    const satPred = aiServices.satisfaction.predict(ticket.customerEmotion);
    const ragSnippets = await aiServices.rag.retrieve(`${ticket.category} ${ticket.subject}`, 2);

    res.json({
      ticket,
      history: historyRows,
      attachments: attRows,
      aiRecommendation: isStaff
        ? {
            isDemoPlaceholder: true,
            estimatedResolutionHours: resPred.estimatedHours,
            suggestedAction: resPred.suggestedResolution,
            satisfactionForecast: satPred.predictedScore,
            satisfactionRisk: satPred.riskLevel,
            relatedDocs: ragSnippets,
            predictions: predRows,
          }
        : null,
      customerMemory: memories,
    });
  } catch (err) {
    console.error('Get ticket detail error:', err);
    res.status(500).json({ error: 'Unable to load ticket details.' });
  }
});

app.patch('/api/tickets/:id', requireAuth, async (req: AuthRequest, res) => {
  const ticketId = Number(req.params.id);
  const schema = z.object({
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    attemptedSolutions: z.string().max(2000).optional(),
    resolutionSummary: z.string().max(2000).optional(),
    note: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid ticket update.' });
    return;
  }
  try {
    const [existing] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'customer' && existing.customerId !== user.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (parsed.data.status && !canTransitionTicketStatus(existing.status as typeof TICKET_STATUSES[number], parsed.data.status, user.role)) {
      res.status(403).json({ error: 'You cannot change the ticket to that status.' });
      return;
    }

    const updates: Partial<typeof tickets.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.status) {
      updates.status = parsed.data.status;
      if (parsed.data.status === 'resolved' && !existing.resolvedAt) updates.resolvedAt = new Date();
      if (parsed.data.status === 'open') updates.resolvedAt = null;
    }
    if (parsed.data.priority && user.role !== 'customer') updates.priority = parsed.data.priority;
    if (typeof parsed.data.attemptedSolutions === 'string' && user.role !== 'customer') {
      updates.attemptedSolutions = parsed.data.attemptedSolutions;
    }
    if (typeof parsed.data.resolutionSummary === 'string' && user.role !== 'customer') {
      updates.resolutionSummary = parsed.data.resolutionSummary;
    }
    if (user.role !== 'customer' && !existing.firstResponseAt) updates.firstResponseAt = new Date();

    const [updated] = await db.update(tickets).set(updates).where(eq(tickets.id, ticketId)).returning();

    if (parsed.data.status && parsed.data.status !== existing.status) {
      await db.insert(ticketHistory).values({
        ticketId,
        actorId: user.id,
        eventType: parsed.data.status === 'open' ? 'reopened' : parsed.data.status === 'resolved' ? 'resolved' : parsed.data.status === 'closed' ? 'closed' : 'status_change',
        oldValue: existing.status,
        newValue: parsed.data.status,
        note: parsed.data.note || `Status changed from ${existing.status.replace('_', ' ')} to ${parsed.data.status.replace('_', ' ')}.`,
        isInternal: false,
      });

      if (user.id !== existing.customerId) {
        await db.insert(notifications).values({
          userId: existing.customerId,
          title: `${existing.ticketCode} updated to ${parsed.data.status.replace('_', ' ')}`,
          body: parsed.data.resolutionSummary || parsed.data.note || `Your ticket status was updated by ${user.fullName}.`,
          type: 'ticket',
          relatedTicketId: ticketId,
        });
        wsHub.emitToUser(existing.customerId, 'notification:created', { ticketCode: existing.ticketCode });
      }
    }

    if (parsed.data.priority && parsed.data.priority !== existing.priority && user.role !== 'customer') {
      await db.insert(ticketHistory).values({
        ticketId,
        actorId: user.id,
        eventType: 'priority_change',
        oldValue: existing.priority,
        newValue: parsed.data.priority,
        note: `Priority changed from ${existing.priority} to ${parsed.data.priority}.`,
        isInternal: false,
      });
    }

    wsHub.emitToStaff('ticket:updated', updated);
    wsHub.emitToUser(existing.customerId, 'ticket:updated', updated);
    res.json({ ticket: updated });
  } catch (err) {
    console.error('Update ticket error:', err);
    res.status(500).json({ error: 'Unable to update ticket.' });
  }
});

app.post('/api/tickets/:id/notes', requireAuth, requireRole('agent', 'admin'), async (req: AuthRequest, res) => {
  const ticketId = Number(req.params.id);
  const schema = z.object({ note: z.string().min(2).max(2000), isInternal: z.boolean().optional() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Please enter a valid note.' });
    return;
  }
  try {
    const [entry] = await db
      .insert(ticketHistory)
      .values({
        ticketId,
        actorId: req.authUser!.id,
        eventType: parsed.data.isInternal === false ? 'status_change' : 'internal_note',
        note: parsed.data.note.trim(),
        isInternal: parsed.data.isInternal !== false,
      })
      .returning();
    res.status(201).json({ entry: { ...entry, actorName: req.authUser!.fullName } });
  } catch (err) {
    console.error('Add note error:', err);
    res.status(500).json({ error: 'Unable to add note.' });
  }
});

app.post('/api/tickets/:id/assign', requireAuth, requireRole('agent', 'admin'), async (req: AuthRequest, res) => {
  const ticketId = Number(req.params.id);
  const schema = z.object({ agentId: z.number().int(), reason: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid assignment request.' });
    return;
  }
  try {
    const [targetAgent] = await db
      .select({ id: agents.id, userId: agents.userId, fullName: users.fullName })
      .from(agents)
      .innerJoin(users, eq(agents.userId, users.id))
      .where(eq(agents.id, parsed.data.agentId))
      .limit(1);
    if (!targetAgent) {
      res.status(404).json({ error: 'Target agent not found.' });
      return;
    }

    await db
      .update(ticketAssignments)
      .set({ isActive: false, unassignedAt: new Date() })
      .where(and(eq(ticketAssignments.ticketId, ticketId), eq(ticketAssignments.isActive, true)));

    await db.insert(ticketAssignments).values({
      ticketId,
      agentId: targetAgent.id,
      assignedById: req.authUser!.id,
      reason: parsed.data.reason ?? 'Assigned from support workbench',
      isActive: true,
    });

    const [updated] = await db
      .update(tickets)
      .set({ assignedAgentId: targetAgent.id, status: 'in_progress', updatedAt: new Date() })
      .where(eq(tickets.id, ticketId))
      .returning();

    await db.insert(ticketHistory).values({
      ticketId,
      actorId: req.authUser!.id,
      eventType: 'assigned',
      newValue: targetAgent.fullName,
      note: `Assigned to ${targetAgent.fullName}${parsed.data.reason ? ` — ${parsed.data.reason}` : ''}.`,
      isInternal: false,
    });

    await db.insert(notifications).values({
      userId: targetAgent.userId,
      title: `Ticket ${updated.ticketCode} assigned`,
      body: updated.subject,
      type: 'ticket',
      relatedTicketId: ticketId,
    });

    wsHub.emitToStaff('ticket:updated', updated);
    res.json({ ticket: updated });
  } catch (err) {
    console.error('Assign ticket error:', err);
    res.status(500).json({ error: 'Unable to assign ticket.' });
  }
});

// ==================== AGENT WORKBENCH ====================
app.get('/api/agent/dashboard', requireAuth, requireRole('agent', 'admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const allAgents = await db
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
      .innerJoin(users, eq(agents.userId, users.id));

    const myAgent = allAgents.find((a) => a.userId === user.id) ?? allAgents[0] ?? null;
    const allTickets = await db.select().from(tickets);

    const assignedCount = myAgent ? allTickets.filter((t) => t.assignedAgentId === myAgent.id && t.status !== 'closed').length : 0;
    const unassignedCount = allTickets.filter((t) => !t.assignedAgentId && t.status !== 'closed').length;
    const criticalCount = allTickets.filter((t) => t.priority === 'critical' && t.status !== 'resolved' && t.status !== 'closed').length;
    const resolvedByMe = myAgent ? allTickets.filter((t) => t.assignedAgentId === myAgent.id && (t.status === 'resolved' || t.status === 'closed')).length : 0;

    res.json({
      agent: myAgent,
      teamAgents: allAgents,
      stats: {
        assignedCount,
        unassignedCount,
        criticalCount,
        resolvedCount: (myAgent?.resolvedCount ?? 0) + resolvedByMe,
        avgRating: myAgent?.avgRating ?? 0,
        avgResponseMinutes: myAgent?.avgResponseMinutes ?? 0,
      },
    });
  } catch (err) {
    console.error('Agent dashboard error:', err);
    res.status(500).json({ error: 'Unable to load agent workbench.' });
  }
});

app.patch('/api/agent/availability', requireAuth, requireRole('agent', 'admin'), async (req: AuthRequest, res) => {
  const schema = z.object({ status: z.enum(['online', 'busy', 'away', 'offline']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid availability status.' });
    return;
  }
  try {
    if (!req.authUser!.agentId) {
      res.status(400).json({ error: 'No agent profile linked to this account.' });
      return;
    }
    await db
      .update(agents)
      .set({ availabilityStatus: parsed.data.status, updatedAt: new Date() })
      .where(eq(agents.id, req.authUser!.agentId));
    wsHub.emitToStaff('agent:status_changed', { agentId: req.authUser!.agentId, status: parsed.data.status });
    res.json({ status: parsed.data.status });
  } catch (err) {
    console.error('Agent availability error:', err);
    res.status(500).json({ error: 'Unable to update availability.' });
  }
});

app.get('/api/agent/customers/:id', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  const customerId = Number(req.params.id);
  if (!Number.isInteger(customerId)) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  try {
    const [customer] = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        language: users.language,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, customerId))
      .limit(1);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const [pastTickets, pastConvos, memories] = await Promise.all([
      db.select().from(tickets).where(eq(tickets.customerId, customerId)).orderBy(desc(tickets.createdAt)).limit(10),
      db.select().from(conversations).where(eq(conversations.userId, customerId)).orderBy(desc(conversations.lastMessageAt)).limit(5),
      db.select().from(customerMemory).where(eq(customerMemory.customerId, customerId)),
    ]);
    res.json({ customer, pastTickets, pastConversations: pastConvos, memories });
  } catch (err) {
    console.error('Customer profile error:', err);
    res.status(500).json({ error: 'Unable to load customer profile.' });
  }
});

// ==================== FEEDBACK ====================
app.get('/api/feedback', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        id: feedback.id,
        ticketId: feedback.ticketId,
        ticketCode: tickets.ticketCode,
        ticketSubject: tickets.subject,
        rating: feedback.rating,
        comment: feedback.comment,
        isResolved: feedback.isResolved,
        createdAt: feedback.createdAt,
        customerName: users.fullName,
      })
      .from(feedback)
      .innerJoin(users, eq(feedback.customerId, users.id))
      .leftJoin(tickets, eq(feedback.ticketId, tickets.id))
      .where(req.authUser!.role === 'customer' ? eq(feedback.customerId, req.authUser!.id) : undefined)
      .orderBy(desc(feedback.createdAt));

    res.json({ feedback: rows });
  } catch (err) {
    console.error('List feedback error:', err);
    res.status(500).json({ error: 'Unable to load feedback.' });
  }
});

app.post('/api/feedback', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    ticketId: z.number().int().nullable().optional(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).optional(),
    isResolved: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a star rating from 1 to 5.' });
    return;
  }
  try {
    const [created] = await db
      .insert(feedback)
      .values({
        ticketId: parsed.data.ticketId ?? null,
        customerId: req.authUser!.id,
        rating: parsed.data.rating,
        comment: (parsed.data.comment ?? '').trim(),
        isResolved: parsed.data.isResolved,
      })
      .returning();

    await db.insert(activityLogs).values({
      userId: req.authUser!.id,
      action: 'feedback.submitted',
      entityType: 'feedback',
      entityId: String(created.id),
      details: `Submitted ${created.rating}/5 rating (resolved: ${created.isResolved}).`,
    });

    res.status(201).json({ feedback: created });
  } catch (err) {
    console.error('Submit feedback error:', err);
    res.status(500).json({ error: 'Unable to submit feedback.' });
  }
});

// ==================== NOTIFICATIONS ====================
app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.authUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    res.json({ notifications: rows });
  } catch (err) {
    console.error('Notifications error:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  const notifId = Number(req.params.id);
  if (!Number.isInteger(notifId)) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  await db
    .update(notifications)
    .set({ isRead: true, updatedAt: new Date() })
    .where(and(eq(notifications.id, notifId), eq(notifications.userId, req.authUser!.id)));
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  await db
    .update(notifications)
    .set({ isRead: true, updatedAt: new Date() })
    .where(and(eq(notifications.userId, req.authUser!.id), eq(notifications.isRead, false)));
  res.json({ ok: true });
});

// ==================== FILE UPLOADS ====================
app.post('/api/uploads', requireAuth, upload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded.' });
    return;
  }
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: 'Allowed file types: PNG, JPG, WEBP, PDF, TXT, CSV, MD.' });
    return;
  }
  try {
    const storageKey = `${crypto.randomUUID()}${ext}`;
    const resolvedPath = path.resolve(UPLOADS_DIR, storageKey);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid storage path.' });
      return;
    }
    fs.writeFileSync(resolvedPath, req.file.buffer);

    const ticketId = req.body.ticketId ? Number(req.body.ticketId) : null;
    const [record] = await db
      .insert(attachments)
      .values({
        uploadedById: req.authUser!.id,
        ticketId: Number.isInteger(ticketId) ? ticketId : null,
        originalFilename: path.basename(req.file.originalname).slice(0, 180),
        mimeType: req.file.mimetype || 'application/octet-stream',
        sizeBytes: req.file.size,
        storageKey,
      })
      .returning();

    res.status(201).json({ attachment: record });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Unable to upload file.' });
  }
});

app.get('/api/uploads/:id/download', requireAuth, async (req: AuthRequest, res) => {
  const attId = Number(req.params.id);
  if (!Number.isInteger(attId)) {
    res.status(400).json({ error: 'Invalid attachment ID.' });
    return;
  }
  try {
    const [att] = await db.select().from(attachments).where(eq(attachments.id, attId)).limit(1);
    if (!att) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (req.authUser!.role === 'customer' && att.uploadedById !== req.authUser!.id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, path.basename(att.storageKey));
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File missing on disk.' });
      return;
    }
    res.download(resolved, att.originalFilename);
  } catch (err) {
    console.error('Download error:', err);
    res.status(500).json({ error: 'Unable to download file.' });
  }
});

// Mount Phase 2 AI inference, Phase 3 RAG/Agent, Phase 4 Voice/Proactive/Analytics/Metrics, and Admin routers
app.use('/api/ai', aiRouter);
app.use('/api/admin', adminRouter);
app.use('/api', phase3Router);
app.use(phase4Router);

// API 404 fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Avoid unused import warning
void ne;

// ==================== SERVER BOOT ====================
async function startServer() {
  const httpServer = http.createServer(app);
  wsHub.attach(httpServer);

  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ResolveAI server listening on http://0.0.0.0:${PORT}`);
    ensurePhase3Seeded().catch((err) => console.warn('Phase 3 seed deferred:', err?.message || err));
    ensurePhase4Seeded().catch((err) => console.warn('Phase 4 seed deferred:', err?.message || err));
  });
}

startServer().catch((err) => {
  console.error('Failed to start ResolveAI server:', err);
  process.exit(1);
});
