import { eq, count } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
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
  notifications,
  knowledgeDocuments,
  customerMemory,
  modelVersions,
  aiPredictions,
  activityLogs,
} from '../src/db/schema.ts';
import { hashPassword } from './auth.ts';

let seedPromise: Promise<void> | null = null;

function daysAgo(days: number, hourOffset = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(d.getHours() - hourOffset);
  return d;
}

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const existingRoles = await db.select({ total: count() }).from(roles);
  if ((existingRoles[0]?.total ?? 0) > 0) {
    return;
  }

  // Optional local CLI password supplied via env var; never hardcoded in source.
  const localSeedPw = process.env['DEMO_SEED_PASSWORD'];
  const optionalHash = localSeedPw ? hashPassword(localSeedPw) : null;

  // 1. Roles
  const roleRows = await db
    .insert(roles)
    .values([
      {
        name: 'customer',
        displayName: 'Customer',
        description: 'Can manage personal conversations, support tickets, attachments, and feedback.',
        permissions: [
          'conversations:own',
          'tickets:create',
          'tickets:own',
          'feedback:create',
          'notifications:own',
          'profile:own',
        ],
      },
      {
        name: 'agent',
        displayName: 'Human Support Agent',
        description: 'Can manage assigned/unassigned queues, live chat handoffs, internal notes, and resolutions.',
        permissions: [
          'tickets:queue',
          'tickets:assign',
          'tickets:resolve',
          'tickets:notes',
          'conversations:respond',
          'customers:view',
          'analytics:agent',
        ],
      },
      {
        name: 'admin',
        displayName: 'Administrator',
        description: 'Full platform governance across users, roles, knowledge base, analytics, logs, and AI model registry.',
        permissions: [
          'admin:all',
          'users:manage',
          'agents:manage',
          'roles:manage',
          'knowledge:manage',
          'models:manage',
          'analytics:global',
          'reports:export',
          'logs:view',
        ],
      },
    ])
    .onConflictDoNothing()
    .returning();

  const allRoles = roleRows.length ? roleRows : await db.select().from(roles);
  const roleIdByName = new Map(allRoles.map((r) => [r.name, r.id]));
  const customerRoleId = roleIdByName.get('customer')!;
  const agentRoleId = roleIdByName.get('agent')!;
  const adminRoleId = roleIdByName.get('admin')!;

  // 2. Users (Demo accounts + realistic e-commerce customers & agents)
  const insertedUsers = await db
    .insert(users)
    .values([
      {
        roleId: customerRoleId,
        email: 'maya.patel@shopdemo.local',
        fullName: 'Maya Patel',
        passwordHash: optionalHash,
        phone: '+1 (415) 555-0142',
        language: 'en',
        theme: 'light',
        avatarInitials: 'MP',
        isDemoAccount: true,
      },
      {
        roleId: customerRoleId,
        email: 'liam.chen@shopdemo.local',
        fullName: 'Liam Chen',
        passwordHash: optionalHash,
        phone: '+1 (206) 555-0188',
        language: 'en',
        avatarInitials: 'LC',
        isDemoAccount: false,
      },
      {
        roleId: customerRoleId,
        email: 'sofia.garcia@shopdemo.local',
        fullName: 'Sofia Garcia',
        passwordHash: optionalHash,
        phone: '+1 (305) 555-0123',
        language: 'es',
        avatarInitials: 'SG',
        isDemoAccount: false,
      },
      {
        roleId: customerRoleId,
        email: 'noah.kim@shopdemo.local',
        fullName: 'Noah Kim',
        passwordHash: optionalHash,
        phone: '+1 (646) 555-0194',
        language: 'en',
        avatarInitials: 'NK',
        isDemoAccount: false,
      },
      {
        roleId: customerRoleId,
        email: 'amelie.dubois@shopdemo.local',
        fullName: 'Amelie Dubois',
        passwordHash: optionalHash,
        phone: '+33 1 55 50 01 12',
        language: 'fr',
        avatarInitials: 'AD',
        isDemoAccount: false,
      },
      {
        roleId: agentRoleId,
        email: 'jordan.brooks@resolveai.local',
        fullName: 'Jordan Brooks',
        passwordHash: optionalHash,
        phone: '+1 (415) 555-0101',
        language: 'en',
        avatarInitials: 'JB',
        isDemoAccount: true,
      },
      {
        roleId: agentRoleId,
        email: 'priya.nair@resolveai.local',
        fullName: 'Priya Nair',
        passwordHash: optionalHash,
        phone: '+1 (415) 555-0102',
        language: 'en',
        avatarInitials: 'PN',
        isDemoAccount: false,
      },
      {
        roleId: agentRoleId,
        email: 'carlos.mendez@resolveai.local',
        fullName: 'Carlos Mendez',
        passwordHash: optionalHash,
        phone: '+1 (415) 555-0103',
        language: 'es',
        avatarInitials: 'CM',
        isDemoAccount: false,
      },
      {
        roleId: adminRoleId,
        email: 'elena.ross@resolveai.local',
        fullName: 'Elena Ross',
        passwordHash: optionalHash,
        phone: '+1 (415) 555-0199',
        language: 'en',
        avatarInitials: 'ER',
        isDemoAccount: true,
      },
    ])
    .onConflictDoNothing()
    .returning();

  const userList = insertedUsers.length ? insertedUsers : await db.select().from(users);
  const byEmail = new Map(userList.map((u) => [u.email, u]));
  const maya = byEmail.get('maya.patel@shopdemo.local')!;
  const liam = byEmail.get('liam.chen@shopdemo.local')!;
  const sofia = byEmail.get('sofia.garcia@shopdemo.local')!;
  const noah = byEmail.get('noah.kim@shopdemo.local')!;
  const amelie = byEmail.get('amelie.dubois@shopdemo.local')!;
  const jordanUser = byEmail.get('jordan.brooks@resolveai.local')!;
  const priyaUser = byEmail.get('priya.nair@resolveai.local')!;
  const carlosUser = byEmail.get('carlos.mendez@resolveai.local')!;
  const elenaAdmin = byEmail.get('elena.ross@resolveai.local')!;

  // 3. Agents
  const insertedAgents = await db
    .insert(agents)
    .values([
      {
        userId: jordanUser.id,
        department: 'Escalations & Refunds',
        availabilityStatus: 'online',
        maxConcurrentTickets: 14,
        specialties: ['Refund', 'Payment', 'Complaint'],
        avgRating: 4.8,
        resolvedCount: 42,
        avgResponseMinutes: 11.4,
      },
      {
        userId: priyaUser.id,
        department: 'Logistics & Delivery',
        availabilityStatus: 'online',
        maxConcurrentTickets: 12,
        specialties: ['Delivery', 'Cancellation'],
        avgRating: 4.9,
        resolvedCount: 51,
        avgResponseMinutes: 8.6,
      },
      {
        userId: carlosUser.id,
        department: 'Technical & Product Support',
        availabilityStatus: 'busy',
        maxConcurrentTickets: 10,
        specialties: ['Technical Issue', 'Product Inquiry'],
        avgRating: 4.6,
        resolvedCount: 34,
        avgResponseMinutes: 14.2,
      },
    ])
    .onConflictDoNothing()
    .returning();

  const agentList = insertedAgents.length ? insertedAgents : await db.select().from(agents);
  const agentJordan = agentList.find((a) => a.userId === jordanUser.id)!;
  const agentPriya = agentList.find((a) => a.userId === priyaUser.id)!;
  const agentCarlos = agentList.find((a) => a.userId === carlosUser.id)!;

  // 4. Knowledge Base Documents
  await db.insert(knowledgeDocuments).values([
    {
      uploadedById: elenaAdmin.id,
      title: '30-Day Refund & Return Policy',
      category: 'Refund',
      filename: 'refund-policy-v2.md',
      contentPreview: 'Eligible items may be returned within 30 calendar days of delivery in original condition. Refunds settle within 5–7 business days.',
      contentText: 'Items returned within 30 days of delivery qualify for a full refund to the original payment method. Opened electronics require diagnostic inspection. Damaged arrivals receive prepaid return labels and priority replacement.',
      sizeBytes: 4280,
      status: 'indexed_placeholder',
      version: '2.1',
      createdAt: daysAgo(18),
      updatedAt: daysAgo(4),
    },
    {
      uploadedById: elenaAdmin.id,
      title: 'Express & Standard Shipping Guide',
      category: 'Delivery',
      filename: 'shipping-sla-guide.md',
      contentPreview: 'Standard delivery takes 3–5 business days. Express orders placed before 2 PM ship same day with carrier tracking scans.',
      contentText: 'If carrier tracking has not updated for 72 hours, support agents may open a carrier trace and offer either a courtesy credit or expedited reshipment.',
      sizeBytes: 3820,
      status: 'indexed_placeholder',
      version: '1.4',
      createdAt: daysAgo(22),
      updatedAt: daysAgo(6),
    },
    {
      uploadedById: elenaAdmin.id,
      title: 'Duplicate Charge & Payment Verification',
      category: 'Payment',
      filename: 'payment-dispute-playbook.md',
      contentPreview: 'Pending pre-authorizations usually drop off within 3 business days. Duplicate settled captures require immediate reversal.',
      contentText: 'Verify transaction IDs in the billing ledger before issuing a manual reversal. Escalate suspected fraud or repeated card declines to Escalations & Refunds.',
      sizeBytes: 5110,
      status: 'indexed_placeholder',
      version: '1.8',
      createdAt: daysAgo(15),
      updatedAt: daysAgo(2),
    },
    {
      uploadedById: elenaAdmin.id,
      title: 'Order Cancellation Window Rules',
      category: 'Cancellation',
      filename: 'order-cancellation-rules.md',
      contentPreview: 'Orders can be cancelled before warehouse fulfillment begins, typically within 60 minutes of checkout confirmation.',
      contentText: 'Once handed to the carrier, cancellations convert into return-to-sender requests or standard returns after delivery.',
      sizeBytes: 2490,
      status: 'indexed_placeholder',
      version: '1.2',
      createdAt: daysAgo(10),
      updatedAt: daysAgo(10),
    },
    {
      uploadedById: elenaAdmin.id,
      title: 'Checkout & Account Troubleshooting',
      category: 'Technical Issue',
      filename: 'technical-troubleshooting.md',
      contentPreview: 'Steps to resolve 3DS verification loops, coupon code conflicts, and session timeouts during checkout.',
      contentText: 'Ask customers to clear stale site storage, disable conflicting extensions, or test on an incognito browser session while engineering inspects failed request IDs.',
      sizeBytes: 3190,
      status: 'draft',
      version: '0.9',
      createdAt: daysAgo(5),
      updatedAt: daysAgo(1),
    },
  ]);

  // 5. Model Versions (All 10 modular AI interfaces planned across Phases 1–4)
  const insertedModels = await db
    .insert(modelVersions)
    .values([
      {
        name: 'Complaint Classifier',
        taskType: 'complaint_classification',
        version: '0.1-stub',
        stage: 'phase_1_placeholder',
        accuracyNote: 'Keyword demo stub — transformer fine-tuning scheduled for Phase 2',
        isActive: true,
        description: 'Categorizes incoming tickets across Refund, Delivery, Payment, Cancellation, Product, Technical, and Complaint.',
      },
      {
        name: 'Emotion Detector',
        taskType: 'emotion_detection',
        version: '0.1-stub',
        stage: 'phase_1_placeholder',
        accuracyNote: 'Rule-based demo label — sentiment model planned for Phase 2',
        isActive: true,
        description: 'Flags calm, neutral, frustrated, angry, or satisfied customer tone for triage.',
      },
      {
        name: 'Priority Predictor',
        taskType: 'priority_prediction',
        version: '0.1-stub',
        stage: 'phase_1_placeholder',
        accuracyNote: 'Heuristic rule stub — gradient boosted classifier planned for Phase 2',
        isActive: true,
        description: 'Predicts low, medium, high, or critical urgency to prioritize agent queues.',
      },
      {
        name: 'Resolution Time Predictor',
        taskType: 'resolution_prediction',
        version: '0.1-stub',
        stage: 'planned_phase_2',
        accuracyNote: 'Static ETA table — regression training planned for Phase 2',
        isActive: false,
        description: 'Estimates expected resolution duration and recommends past resolution playbooks.',
      },
      {
        name: 'Satisfaction (CSAT) Predictor',
        taskType: 'satisfaction_prediction',
        version: '0.1-stub',
        stage: 'planned_phase_2',
        accuracyNote: 'Pending historical feedback volume — Phase 2 milestone',
        isActive: false,
        description: 'Forecasts post-resolution satisfaction risk to flag proactive recovery opportunities.',
      },
      {
        name: 'RAG Retrieval Engine',
        taskType: 'rag_retrieval',
        version: '0.1-keyword',
        stage: 'planned_phase_3',
        accuracyNote: 'SQL keyword lookup — vector embeddings (pgvector/FAISS) planned for Phase 3',
        isActive: true,
        description: 'Retrieves relevant knowledge base policy excerpts for grounding responses.',
      },
      {
        name: 'LLM Response Generator',
        taskType: 'llm_generation',
        version: '0.1-demo',
        stage: 'planned_phase_3',
        accuracyNote: 'Phase 1 transparent demo template — live LLM integration planned for Phase 3',
        isActive: true,
        description: 'Drafts customer replies grounded in retrieved policy documents and conversation history.',
      },
      {
        name: 'Customer Memory Module',
        taskType: 'customer_memory',
        version: '0.1-schema',
        stage: 'planned_phase_3',
        accuracyNote: 'PostgreSQL table ready — automated summarization planned for Phase 3',
        isActive: false,
        description: 'Maintains consented customer preference and recurring issue summaries.',
      },
      {
        name: 'Voice Recognition Interface',
        taskType: 'voice_recognition',
        version: '0.1-browser',
        stage: 'planned_phase_4',
        accuracyNote: 'Browser Web Speech fallback — server ASR pipeline planned for Phase 4',
        isActive: false,
        description: 'Transcribes customer voice messages directly inside the chat composer.',
      },
      {
        name: 'Autonomous Resolution Agent',
        taskType: 'autonomous_agent',
        version: '0.1-contract',
        stage: 'planned_phase_4',
        accuracyNote: 'Interface contract defined — tool-calling orchestration planned for Phase 4',
        isActive: false,
        description: 'Coordinates multi-step refund checks, carrier traces, and guarded human escalation.',
      },
    ])
    .returning();

  const clsModel = insertedModels.find((m) => m.taskType === 'complaint_classification')!;
  const emoModel = insertedModels.find((m) => m.taskType === 'emotion_detection')!;
  const priModel = insertedModels.find((m) => m.taskType === 'priority_prediction')!;

  // 6. Customer Memory entries
  await db.insert(customerMemory).values([
    {
      customerId: maya.id,
      memoryKey: 'preferred_contact_channel',
      memoryValue: 'In-app chat with email summary notifications',
      source: 'phase1_manual_seed',
      confidence: 1.0,
    },
    {
      customerId: maya.id,
      memoryKey: 'loyalty_tier',
      memoryValue: 'Plus Member (14 completed orders in 2026)',
      source: 'phase1_manual_seed',
      confidence: 1.0,
    },
    {
      customerId: liam.id,
      memoryKey: 'shipping_preference',
      memoryValue: 'Prefers parcel locker drop-off after 5 PM',
      source: 'phase1_manual_seed',
      confidence: 1.0,
    },
    {
      customerId: sofia.id,
      memoryKey: 'preferred_language',
      memoryValue: 'Spanish (es)',
      source: 'phase1_manual_seed',
      confidence: 1.0,
    },
  ]);

  // 7. Conversations & Messages
  const [c1, c2, c3, c4] = await db
    .insert(conversations)
    .values([
      {
        userId: maya.id,
        assignedAgentId: agentJordan.id,
        title: 'Delayed refund on Order #ORD-88412',
        language: 'en',
        status: 'escalated',
        channel: 'human_agent',
        lastMessageAt: daysAgo(0, 1),
        createdAt: daysAgo(2),
      },
      {
        userId: maya.id,
        assignedAgentId: null,
        title: 'Express shipping cutoff inquiry',
        language: 'en',
        status: 'active',
        channel: 'ai_demo',
        lastMessageAt: daysAgo(1, 3),
        createdAt: daysAgo(3),
      },
      {
        userId: liam.id,
        assignedAgentId: agentPriya.id,
        title: 'Missing package tracking update',
        language: 'en',
        status: 'active',
        channel: 'human_agent',
        lastMessageAt: daysAgo(0, 4),
        createdAt: daysAgo(1),
      },
      {
        userId: sofia.id,
        assignedAgentId: agentCarlos.id,
        title: 'Error en pago al finalizar compra',
        language: 'es',
        status: 'active',
        channel: 'human_agent',
        lastMessageAt: daysAgo(2, 5),
        createdAt: daysAgo(4),
      },
    ])
    .returning();

  await db.insert(messages).values([
    {
      conversationId: c1.id,
      senderId: maya.id,
      senderRole: 'customer',
      content: 'Hi, I returned the ceramic coffee grinder for Order #ORD-88412 nine days ago and I still have not received my refund.',
      language: 'en',
      isDemoResponse: false,
      createdAt: daysAgo(2, 0),
    },
    {
      conversationId: c1.id,
      senderId: null,
      senderRole: 'ai_demo',
      content: 'Thank you for reaching out. In Phase 1, this reply is generated by a demonstration response module (not a live AI model).\n\n• Detected topic (demo rule): Refund\n• Suggested priority (demo rule): HIGH\n• Next step: Verify order return eligibility against the 30-day refund policy before approving.\n• Related policy document found: "30-Day Refund & Return Policy" (Refund).',
      language: 'en',
      isDemoResponse: true,
      reaction: 'like',
      createdAt: daysAgo(2, 0),
    },
    {
      conversationId: c1.id,
      senderId: jordanUser.id,
      senderRole: 'agent',
      content: 'Hello Maya, I am Jordan from Escalations. I verified that the warehouse scanned your return parcel yesterday evening. I have initiated the manual refund push—please let me know if you see the credit notice in your email.',
      language: 'en',
      isDemoResponse: false,
      createdAt: daysAgo(0, 1),
    },
    {
      conversationId: c2.id,
      senderId: maya.id,
      senderRole: 'customer',
      content: 'If I place an express order at 1:30 PM today, will it ship the same day?',
      language: 'en',
      isDemoResponse: false,
      createdAt: daysAgo(1, 3),
    },
    {
      conversationId: c2.id,
      senderId: null,
      senderRole: 'ai_demo',
      content: 'In Phase 1, this reply is a demonstration response (not a live AI model). According to "Express & Standard Shipping Guide", express orders placed before 2:00 PM ship the same business day with carrier tracking scans.',
      language: 'en',
      isDemoResponse: true,
      reaction: 'like',
      createdAt: daysAgo(1, 3),
    },
    {
      conversationId: c3.id,
      senderId: liam.id,
      senderRole: 'customer',
      content: 'My tracking number has been stuck on "Label Created" for 4 days. Order #ORD-89105.',
      language: 'en',
      isDemoResponse: false,
      createdAt: daysAgo(1, 2),
    },
    {
      conversationId: c3.id,
      senderId: priyaUser.id,
      senderRole: 'agent',
      content: 'Hi Liam, I opened a trace with the regional hub this morning. I will update you as soon as the carrier responds.',
      language: 'en',
      isDemoResponse: false,
      createdAt: daysAgo(0, 4),
    },
    {
      conversationId: c4.id,
      senderId: sofia.id,
      senderRole: 'customer',
      content: 'Recibí un error de verificación al pagar con mi tarjeta y parece que hay dos cargos pendientes.',
      language: 'es',
      isDemoResponse: false,
      createdAt: daysAgo(2, 5),
    },
  ]);

  // 8. Tickets across all categories, statuses, priorities, emotions & dates
  const seededTickets = await db
    .insert(tickets)
    .values([
      {
        ticketCode: 'RES-2026-1001',
        customerId: maya.id,
        conversationId: c1.id,
        assignedAgentId: agentJordan.id,
        category: 'Refund',
        subject: 'Refund delayed 9 days after return scan',
        description: 'I returned the ceramic coffee grinder (Order #ORD-88412) via prepaid label and carrier confirmed delivery to your warehouse nine days ago, but no refund has appeared.',
        orderNumber: 'ORD-88412',
        priority: 'high',
        status: 'escalated',
        customerEmotion: 'frustrated',
        attemptedSolutions: 'Demo chat provided 30-day policy; escalated to Jordan Brooks for warehouse verification.',
        firstResponseAt: daysAgo(2, -1),
        createdAt: daysAgo(2),
        updatedAt: daysAgo(0, 1),
      },
      {
        ticketCode: 'RES-2026-1002',
        customerId: maya.id,
        assignedAgentId: agentPriya.id,
        category: 'Delivery',
        subject: 'Outer box arrived slightly crushed',
        description: 'The glass French press inside Order #ORD-87230 is fine, though the outer packaging was wet and crushed at the corner.',
        orderNumber: 'ORD-87230',
        priority: 'low',
        status: 'resolved',
        customerEmotion: 'satisfied',
        attemptedSolutions: 'Reviewed packaging photos; logged carrier feedback.',
        resolutionSummary: 'Confirmed item intact and issued a $10 courtesy credit for packaging damage.',
        firstResponseAt: daysAgo(8, -2),
        resolvedAt: daysAgo(7),
        createdAt: daysAgo(8),
        updatedAt: daysAgo(7),
      },
      {
        ticketCode: 'RES-2026-1003',
        customerId: maya.id,
        assignedAgentId: agentCarlos.id,
        category: 'Product Inquiry',
        subject: 'Replacement gasket availability for kettle',
        description: 'Checking if silicone lid gaskets for the Matte Steel Kettle are sold individually.',
        orderNumber: 'ORD-85012',
        priority: 'low',
        status: 'closed',
        customerEmotion: 'calm',
        resolutionSummary: 'Shared spare-parts SKU link and care guide.',
        firstResponseAt: daysAgo(14, -1),
        resolvedAt: daysAgo(13),
        createdAt: daysAgo(14),
        updatedAt: daysAgo(12),
      },
      {
        ticketCode: 'RES-2026-1004',
        customerId: maya.id,
        assignedAgentId: null,
        category: 'Cancellation',
        subject: 'Cancel duplicate desk lamp order',
        description: 'I accidentally placed Order #ORD-89410 twice. Please cancel the second unit before dispatch.',
        orderNumber: 'ORD-89410',
        priority: 'medium',
        status: 'open',
        customerEmotion: 'neutral',
        createdAt: daysAgo(0, 5),
        updatedAt: daysAgo(0, 5),
      },
      {
        ticketCode: 'RES-2026-1005',
        customerId: liam.id,
        conversationId: c3.id,
        assignedAgentId: agentPriya.id,
        category: 'Delivery',
        subject: 'Tracking stuck on Label Created for 4 days',
        description: 'Order #ORD-89105 shows no carrier pickup scan since Monday.',
        orderNumber: 'ORD-89105',
        priority: 'high',
        status: 'in_progress',
        customerEmotion: 'frustrated',
        attemptedSolutions: 'Carrier trace opened with regional fulfillment hub.',
        firstResponseAt: daysAgo(1, -1),
        createdAt: daysAgo(1),
        updatedAt: daysAgo(0, 4),
      },
      {
        ticketCode: 'RES-2026-1006',
        customerId: sofia.id,
        conversationId: c4.id,
        assignedAgentId: agentJordan.id,
        category: 'Payment',
        subject: 'Double charge on checkout for Order #ORD-89201',
        description: 'My bank shows two identical $148.00 charges after checkout timed out during 3DS verification.',
        orderNumber: 'ORD-89201',
        priority: 'critical',
        status: 'in_progress',
        customerEmotion: 'angry',
        attemptedSolutions: 'Checked gateway ledger; one charge is a pending auth, verifying second settlement.',
        firstResponseAt: daysAgo(0, 6),
        createdAt: daysAgo(0, 8),
        updatedAt: daysAgo(0, 2),
      },
      {
        ticketCode: 'RES-2026-1007',
        customerId: noah.id,
        assignedAgentId: null,
        category: 'Technical Issue',
        subject: 'Unable to apply loyalty coupon on mobile Safari',
        description: 'Checkout page refreshes without applying SAVE15 promo code on iOS Safari.',
        orderNumber: 'ORD-89390',
        priority: 'medium',
        status: 'open',
        customerEmotion: 'neutral',
        createdAt: daysAgo(1, 7),
        updatedAt: daysAgo(1, 7),
      },
      {
        ticketCode: 'RES-2026-1008',
        customerId: noah.id,
        assignedAgentId: agentJordan.id,
        category: 'Complaint',
        subject: 'Wrong color wireless headphones shipped',
        description: 'Ordered Midnight Slate headphones (Order #ORD-88904) and received Sand White.',
        orderNumber: 'ORD-88904',
        priority: 'high',
        status: 'waiting_customer',
        customerEmotion: 'frustrated',
        attemptedSolutions: 'Sent prepaid exchange label; awaiting drop-off confirmation.',
        firstResponseAt: daysAgo(3, -1),
        createdAt: daysAgo(3),
        updatedAt: daysAgo(2),
      },
      {
        ticketCode: 'RES-2026-1009',
        customerId: amelie.id,
        assignedAgentId: agentPriya.id,
        category: 'Delivery',
        subject: 'Address correction requested after checkout',
        description: 'Need apartment number 4B added to shipping address for Order #ORD-88771.',
        orderNumber: 'ORD-88771',
        priority: 'medium',
        status: 'resolved',
        customerEmotion: 'calm',
        resolutionSummary: 'Updated carrier delivery instructions prior to final mile dispatch.',
        firstResponseAt: daysAgo(5, -1),
        resolvedAt: daysAgo(4),
        createdAt: daysAgo(5),
        updatedAt: daysAgo(4),
      },
      {
        ticketCode: 'RES-2026-1010',
        customerId: liam.id,
        assignedAgentId: agentCarlos.id,
        category: 'Technical Issue',
        subject: 'Warranty registration link returns 404',
        description: 'QR code on the air purifier manual redirects to a broken registration URL.',
        orderNumber: 'ORD-88012',
        priority: 'low',
        status: 'resolved',
        customerEmotion: 'neutral',
        resolutionSummary: 'Registered serial number manually and notified web team to fix redirect.',
        firstResponseAt: daysAgo(11, -3),
        resolvedAt: daysAgo(10),
        createdAt: daysAgo(11),
        updatedAt: daysAgo(10),
      },
      {
        ticketCode: 'RES-2026-1011',
        customerId: amelie.id,
        assignedAgentId: null,
        category: 'Payment',
        subject: 'Invoice PDF missing VAT registration field',
        description: 'Need a reissued receipt for Order #ORD-89402 including company VAT number.',
        orderNumber: 'ORD-89402',
        priority: 'critical',
        status: 'escalated',
        customerEmotion: 'frustrated',
        createdAt: daysAgo(0, 3),
        updatedAt: daysAgo(0, 2),
      },
      {
        ticketCode: 'RES-2026-1012',
        customerId: sofia.id,
        assignedAgentId: agentPriya.id,
        category: 'Refund',
        subject: 'Partial refund for missing accessory tray',
        description: 'Order #ORD-87615 arrived without the bamboo drip tray.',
        orderNumber: 'ORD-87615',
        priority: 'medium',
        status: 'resolved',
        customerEmotion: 'satisfied',
        resolutionSummary: 'Issued partial refund of $18.50 and shipped replacement tray free of charge.',
        firstResponseAt: daysAgo(6, -1),
        resolvedAt: daysAgo(5),
        createdAt: daysAgo(6),
        updatedAt: daysAgo(5),
      },
    ])
    .returning();

  const tByCode = new Map(seededTickets.map((t) => [t.ticketCode, t]));
  const t1001 = tByCode.get('RES-2026-1001')!;
  const t1002 = tByCode.get('RES-2026-1002')!;
  const t1003 = tByCode.get('RES-2026-1003')!;
  const t1005 = tByCode.get('RES-2026-1005')!;
  const t1006 = tByCode.get('RES-2026-1006')!;
  const t1009 = tByCode.get('RES-2026-1009')!;
  const t1012 = tByCode.get('RES-2026-1012')!;

  // 9. Ticket History & Internal Notes
  await db.insert(ticketHistory).values([
    {
      ticketId: t1001.id,
      actorId: maya.id,
      eventType: 'created',
      newValue: 'open',
      note: 'Ticket opened from AI Demo Chat conversation regarding delayed return refund.',
      isInternal: false,
      createdAt: daysAgo(2),
    },
    {
      ticketId: t1001.id,
      actorId: jordanUser.id,
      eventType: 'assigned',
      newValue: 'Jordan Brooks',
      note: 'Assigned to Escalations & Refunds queue.',
      isInternal: false,
      createdAt: daysAgo(2, -1),
    },
    {
      ticketId: t1001.id,
      actorId: jordanUser.id,
      eventType: 'internal_note',
      note: 'Warehouse confirmed box #WH-774 scanned on dock; waiting for payment ops batch release.',
      isInternal: true,
      createdAt: daysAgo(1),
    },
    {
      ticketId: t1001.id,
      actorId: jordanUser.id,
      eventType: 'status_change',
      oldValue: 'in_progress',
      newValue: 'escalated',
      note: 'Escalated to senior refund lead to release manual credit today.',
      isInternal: false,
      createdAt: daysAgo(0, 1),
    },
    {
      ticketId: t1002.id,
      actorId: maya.id,
      eventType: 'created',
      newValue: 'open',
      note: 'Reported crushed outer box on delivery.',
      isInternal: false,
      createdAt: daysAgo(8),
    },
    {
      ticketId: t1002.id,
      actorId: priyaUser.id,
      eventType: 'resolved',
      oldValue: 'in_progress',
      newValue: 'resolved',
      note: 'Confirmed item intact and issued a $10 courtesy credit.',
      isInternal: false,
      createdAt: daysAgo(7),
    },
    {
      ticketId: t1006.id,
      actorId: sofia.id,
      eventType: 'created',
      newValue: 'open',
      note: 'Reported duplicate charge after 3DS checkout timeout.',
      isInternal: false,
      createdAt: daysAgo(0, 8),
    },
    {
      ticketId: t1006.id,
      actorId: jordanUser.id,
      eventType: 'internal_note',
      note: 'Gateway shows auth_92a1 pending and auth_92b4 settled. Monitoring reversal window.',
      isInternal: true,
      createdAt: daysAgo(0, 2),
    },
  ]);

  // 10. Ticket Assignments
  await db.insert(ticketAssignments).values([
    {
      ticketId: t1001.id,
      agentId: agentJordan.id,
      assignedById: elenaAdmin.id,
      reason: 'Refund escalation specialist',
      isActive: true,
    },
    {
      ticketId: t1005.id,
      agentId: agentPriya.id,
      assignedById: elenaAdmin.id,
      reason: 'Carrier trace owner',
      isActive: true,
    },
    {
      ticketId: t1006.id,
      agentId: agentJordan.id,
      assignedById: elenaAdmin.id,
      reason: 'Critical payment dispute',
      isActive: true,
    },
  ]);

  // 11. AI Predictions (Explicitly marked Phase 1 demo placeholders!)
  await db.insert(aiPredictions).values([
    {
      ticketId: t1001.id,
      conversationId: c1.id,
      modelVersionId: clsModel.id,
      predictionType: 'complaint_classification',
      predictedValue: 'Refund',
      confidenceScore: 0,
      isDemoPlaceholder: true,
      explanation: 'Phase 1 keyword demonstration stub (not a trained ML prediction).',
    },
    {
      ticketId: t1001.id,
      conversationId: c1.id,
      modelVersionId: emoModel.id,
      predictionType: 'emotion_detection',
      predictedValue: 'frustrated',
      confidenceScore: 0,
      isDemoPlaceholder: true,
      explanation: 'Phase 1 heuristic demonstration label based on delay keywords.',
    },
    {
      ticketId: t1006.id,
      conversationId: c4.id,
      modelVersionId: priModel.id,
      predictionType: 'priority_prediction',
      predictedValue: 'critical',
      confidenceScore: 0,
      isDemoPlaceholder: true,
      explanation: 'Phase 1 rule stub flagged due to duplicate payment keyword.',
    },
  ]);

  // 12. Feedback
  await db.insert(feedback).values([
    {
      ticketId: t1002.id,
      customerId: maya.id,
      rating: 5,
      comment: 'Quick and courteous response from Priya. Appreciated the courtesy credit.',
      isResolved: true,
      createdAt: daysAgo(6),
    },
    {
      ticketId: t1003.id,
      customerId: maya.id,
      rating: 4,
      comment: 'Got the exact part number quickly.',
      isResolved: true,
      createdAt: daysAgo(12),
    },
    {
      ticketId: t1009.id,
      customerId: amelie.id,
      rating: 5,
      comment: 'Saved my delivery from going to the wrong apartment!',
      isResolved: true,
      createdAt: daysAgo(4),
    },
    {
      ticketId: t1012.id,
      customerId: sofia.id,
      rating: 4,
      comment: 'Partial refund processed smoothly, just wish the tray shipped faster.',
      isResolved: true,
      createdAt: daysAgo(4),
    },
  ]);

  // 13. Notifications
  await db.insert(notifications).values([
    {
      userId: maya.id,
      title: 'Agent replied on RES-2026-1001',
      body: 'Jordan Brooks verified your warehouse return scan and initiated a manual refund push.',
      type: 'ticket',
      relatedTicketId: t1001.id,
      isRead: false,
      createdAt: daysAgo(0, 1),
    },
    {
      userId: maya.id,
      title: 'Ticket RES-2026-1002 resolved',
      body: 'Your packaging feedback ticket was resolved with a $10 courtesy credit.',
      type: 'ticket',
      relatedTicketId: t1002.id,
      isRead: true,
      createdAt: daysAgo(7),
    },
    {
      userId: jordanUser.id,
      title: 'Critical payment ticket assigned',
      body: 'RES-2026-1006 (Double charge on checkout) requires urgent verification.',
      type: 'ticket',
      relatedTicketId: t1006.id,
      isRead: false,
      createdAt: daysAgo(0, 6),
    },
    {
      userId: elenaAdmin.id,
      title: 'Two unassigned tickets waiting',
      body: 'RES-2026-1004 and RES-2026-1007 are open in the unassigned queue.',
      type: 'system',
      isRead: false,
      createdAt: daysAgo(0, 3),
    },
  ]);

  // 14. Activity Logs
  await db.insert(activityLogs).values([
    {
      userId: elenaAdmin.id,
      action: 'database.seeded',
      entityType: 'system',
      entityId: 'phase-1',
      details: 'Initialized ResolveAI Phase 1 roles, demo accounts, tickets, policies, and AI interface stubs.',
      createdAt: daysAgo(15),
    },
    {
      userId: elenaAdmin.id,
      action: 'knowledge.uploaded',
      entityType: 'knowledge_document',
      entityId: 'refund-policy-v2.md',
      details: 'Uploaded 30-Day Refund & Return Policy v2.1 to starter knowledge base.',
      createdAt: daysAgo(4),
    },
    {
      userId: jordanUser.id,
      action: 'ticket.escalated',
      entityType: 'ticket',
      entityId: 'RES-2026-1001',
      details: 'Escalated delayed refund ticket to senior refund lead.',
      createdAt: daysAgo(0, 1),
    },
    {
      userId: priyaUser.id,
      action: 'ticket.updated',
      entityType: 'ticket',
      entityId: 'RES-2026-1005',
      details: 'Opened carrier trace for stalled tracking scan on ORD-89105.',
      createdAt: daysAgo(0, 4),
    },
  ]);
}
