import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  real,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// 1. Roles
export const roles = pgTable(
  'roles',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull().unique(), // customer | agent | admin
    displayName: text('display_name').notNull(),
    description: text('description').notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    nameIdx: uniqueIndex('roles_name_idx').on(table.name),
  }),
);

// 2. Users
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(), // Firebase Auth UID (nullable for email/password accounts)
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash'), // scrypt salt:hash for email/password accounts
    phone: text('phone').default(''),
    language: text('language').notNull().default('en'),
    theme: text('theme').notNull().default('light'),
    notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
    emailDigest: boolean('email_digest').notNull().default(true),
    privacyShareHistory: boolean('privacy_share_history').notNull().default(true),
    avatarInitials: text('avatar_initials').notNull().default('RA'),
    isActive: boolean('is_active').notNull().default(true),
    isDemoAccount: boolean('is_demo_account').notNull().default(false),
    resetToken: text('reset_token'),
    resetTokenExpiresAt: timestamp('reset_token_expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    emailIdx: uniqueIndex('users_email_idx').on(table.email),
    roleIdx: index('users_role_id_idx').on(table.roleId),
  }),
);

// 3. Agents
export const agents = pgTable(
  'agents',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    department: text('department').notNull().default('General Support'),
    availabilityStatus: text('availability_status').notNull().default('online'), // online | busy | away | offline
    maxConcurrentTickets: integer('max_concurrent_tickets').notNull().default(12),
    specialties: jsonb('specialties').$type<string[]>().notNull().default([]),
    avgRating: real('avg_rating').notNull().default(0),
    resolvedCount: integer('resolved_count').notNull().default(0),
    avgResponseMinutes: real('avg_response_minutes').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    statusIdx: index('agents_status_idx').on(table.availabilityStatus),
  }),
);

// 4. Conversations
export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    assignedAgentId: integer('assigned_agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull().default('New conversation'),
    language: text('language').notNull().default('en'),
    status: text('status').notNull().default('active'), // active | escalated | closed
    channel: text('channel').notNull().default('ai_demo'), // ai_demo | human_agent
    summary: text('summary').notNull().default(''),
    lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('conversations_user_id_idx').on(table.userId),
    agentIdx: index('conversations_agent_id_idx').on(table.assignedAgentId),
    lastMsgIdx: index('conversations_last_msg_idx').on(table.lastMessageAt),
  }),
);

// 5. Messages
export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    senderRole: text('sender_role').notNull(), // customer | ai_demo | agent | system
    content: text('content').notNull(),
    language: text('language').notNull().default('en'),
    isDemoResponse: boolean('is_demo_response').notNull().default(false),
    reaction: text('reaction'), // like | dislike | null
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    convoIdx: index('messages_conversation_id_idx').on(table.conversationId),
    createdIdx: index('messages_created_at_idx').on(table.createdAt),
  }),
);

// 6. Tickets
export const tickets = pgTable(
  'tickets',
  {
    id: serial('id').primaryKey(),
    ticketCode: text('ticket_code').notNull().unique(),
    customerId: integer('customer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    assignedAgentId: integer('assigned_agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    category: text('category').notNull(), // Refund | Delivery | Payment | Cancellation | Product Inquiry | Technical Issue | Complaint
    subject: text('subject').notNull(),
    description: text('description').notNull(),
    orderNumber: text('order_number').default(''),
    priority: text('priority').notNull().default('medium'), // low | medium | high | critical
    status: text('status').notNull().default('open'), // open | in_progress | waiting_customer | escalated | resolved | closed
    customerEmotion: text('customer_emotion').notNull().default('neutral'), // calm | neutral | frustrated | angry | satisfied
    attemptedSolutions: text('attempted_solutions').default(''),
    resolutionSummary: text('resolution_summary').default(''),
    firstResponseAt: timestamp('first_response_at'),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    codeIdx: uniqueIndex('tickets_code_idx').on(table.ticketCode),
    customerIdx: index('tickets_customer_id_idx').on(table.customerId),
    agentIdx: index('tickets_agent_id_idx').on(table.assignedAgentId),
    statusIdx: index('tickets_status_idx').on(table.status),
    priorityIdx: index('tickets_priority_idx').on(table.priority),
    createdIdx: index('tickets_created_at_idx').on(table.createdAt),
  }),
);

// 7. Ticket History (timeline + internal notes)
export const ticketHistory = pgTable(
  'ticket_history',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id')
      .references(() => tickets.id, { onDelete: 'cascade' })
      .notNull(),
    actorId: integer('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    eventType: text('event_type').notNull(), // created | status_change | priority_change | assigned | transferred | internal_note | reopened | resolved | closed
    oldValue: text('old_value'),
    newValue: text('new_value'),
    note: text('note').notNull(),
    isInternal: boolean('is_internal').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    ticketIdx: index('ticket_history_ticket_id_idx').on(table.ticketId),
  }),
);

// 8. Ticket Assignments
export const ticketAssignments = pgTable(
  'ticket_assignments',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id')
      .references(() => tickets.id, { onDelete: 'cascade' })
      .notNull(),
    agentId: integer('agent_id')
      .references(() => agents.id, { onDelete: 'cascade' })
      .notNull(),
    assignedById: integer('assigned_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reason: text('reason').default(''),
    isActive: boolean('is_active').notNull().default(true),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    unassignedAt: timestamp('unassigned_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    ticketIdx: index('ticket_assignments_ticket_id_idx').on(table.ticketId),
    agentIdx: index('ticket_assignments_agent_id_idx').on(table.agentId),
  }),
);

// 9. Feedback
export const feedback = pgTable(
  'feedback',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').references(() => tickets.id, {
      onDelete: 'set null',
    }),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    customerId: integer('customer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    rating: integer('rating').notNull(), // 1-5
    comment: text('comment').default(''),
    isResolved: boolean('is_resolved').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    customerIdx: index('feedback_customer_id_idx').on(table.customerId),
    ticketIdx: index('feedback_ticket_id_idx').on(table.ticketId),
  }),
);

// 10. Knowledge Documents
export const knowledgeDocuments = pgTable(
  'knowledge_documents',
  {
    id: serial('id').primaryKey(),
    uploadedById: integer('uploaded_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    category: text('category').notNull(),
    filename: text('filename').notNull(),
    contentPreview: text('content_preview').notNull(),
    contentText: text('content_text').notNull().default(''),
    fileType: text('file_type').notNull().default('md'), // md | txt | json | csv | pdf | docx
    accessScope: text('access_scope').notNull().default('customer'), // public | customer | agent | admin
    indexingStatus: text('indexing_status').notNull().default('pending'), // pending | indexed | error
    chunkCount: integer('chunk_count').notNull().default(0),
    contentHash: text('content_hash').notNull().default(''),
    summary: text('summary').notNull().default(''),
    isFictionalDemo: boolean('is_fictional_demo').notNull().default(false),
    sizeBytes: integer('size_bytes').notNull().default(0),
    status: text('status').notNull().default('indexed_placeholder'), // indexed | indexed_placeholder | draft | archived
    version: text('version').notNull().default('1.0'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    categoryIdx: index('knowledge_docs_category_idx').on(table.category),
    hashIdx: index('knowledge_docs_hash_idx').on(table.contentHash),
  }),
);

// 11. Attachments
export const attachments = pgTable(
  'attachments',
  {
    id: serial('id').primaryKey(),
    uploadedById: integer('uploaded_by_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    ticketId: integer('ticket_id').references(() => tickets.id, {
      onDelete: 'cascade',
    }),
    messageId: integer('message_id').references(() => messages.id, {
      onDelete: 'cascade',
    }),
    knowledgeDocumentId: integer('knowledge_document_id').references(
      () => knowledgeDocuments.id,
      { onDelete: 'set null' },
    ),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    ticketIdx: index('attachments_ticket_id_idx').on(table.ticketId),
    msgIdx: index('attachments_message_id_idx').on(table.messageId),
  }),
);

// 12. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    type: text('type').notNull().default('system'), // ticket | chat | feedback | system
    relatedTicketId: integer('related_ticket_id').references(() => tickets.id, {
      onDelete: 'set null',
    }),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('notifications_user_id_idx').on(table.userId),
    readIdx: index('notifications_is_read_idx').on(table.isRead),
  }),
);

// 13. Customer Memory (Phase 2+ personalization storage)
export const customerMemory = pgTable(
  'customer_memory',
  {
    id: serial('id').primaryKey(),
    customerId: integer('customer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memoryKey: text('memory_key').notNull(),
    memoryValue: text('memory_value').notNull(),
    source: text('source').notNull().default('phase1_manual_seed'),
    memoryType: text('memory_type').notNull().default('long_term'), // short_term | long_term | semantic
    confidence: real('confidence').notNull().default(1.0),
    retentionDays: integer('retention_days').notNull().default(365),
    expiresAt: timestamp('expires_at'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    embeddingVector: jsonb('embedding_vector').$type<number[]>().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    customerIdx: index('customer_memory_customer_id_idx').on(table.customerId),
    typeIdx: index('customer_memory_type_idx').on(table.memoryType),
  }),
);

// 14. Model Versions
export const modelVersions = pgTable(
  'model_versions',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    taskType: text('task_type').notNull(), // complaint_classification | emotion_detection | priority_prediction | resolution_prediction | satisfaction_prediction | rag_retrieval | llm_generation | voice_recognition | autonomous_agent
    version: text('version').notNull(),
    stage: text('stage').notNull().default('phase_1_placeholder'), // phase_1_placeholder | planned_phase_2 | planned_phase_3 | planned_phase_4
    accuracyNote: text('accuracy_note').notNull().default('Not yet trained — Phase 1 interface stub'),
    isActive: boolean('is_active').notNull().default(false),
    description: text('description').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    taskIdx: index('model_versions_task_idx').on(table.taskType),
  }),
);

// 15. AI Predictions (clearly marked as Phase 1 demo placeholders)
export const aiPredictions = pgTable(
  'ai_predictions',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').references(() => tickets.id, {
      onDelete: 'cascade',
    }),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    modelVersionId: integer('model_version_id').references(() => modelVersions.id, {
      onDelete: 'set null',
    }),
    predictionType: text('prediction_type').notNull(),
    predictedValue: text('predicted_value').notNull(),
    confidenceScore: real('confidence_score').notNull().default(0),
    isDemoPlaceholder: boolean('is_demo_placeholder').notNull().default(true),
    explanation: text('explanation').notNull(),
    probabilityDistribution: jsonb('probability_distribution').$type<Record<string, number>>().default({}),
    sourceMode: text('source_mode').notNull().default('pre_training_stub'), // trained_artifact | pre_training_stub
    latencyMs: real('latency_ms').notNull().default(0),
    modelVersionStr: text('model_version_str').notNull().default('0.1-stub'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    ticketIdx: index('ai_predictions_ticket_id_idx').on(table.ticketId),
    typeIdx: index('ai_predictions_type_idx').on(table.predictionType),
  }),
);

// 17. Emotion Events (Phase 2 — tracks customer emotion trajectory across conversations)
export const emotionEvents = pgTable(
  'emotion_events',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    messageId: integer('message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    ticketId: integer('ticket_id').references(() => tickets.id, {
      onDelete: 'cascade',
    }),
    emotion: text('emotion').notNull(), // happy | angry | frustrated | sad | worried | neutral | confused
    confidence: real('confidence').notNull().default(0),
    distribution: jsonb('distribution').$type<Record<string, number>>().notNull().default({}),
    modelVersion: text('model_version').notNull().default('0.1-stub'),
    isArtifactBacked: boolean('is_artifact_backed').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    convoIdx: index('emotion_events_convo_id_idx').on(table.conversationId),
    ticketIdx: index('emotion_events_ticket_id_idx').on(table.ticketId),
    createdIdx: index('emotion_events_created_at_idx').on(table.createdAt),
  }),
);

// 18. Resolution Simulations (Phase 2 — Model 4 candidate solution predictions & real outcome collection)
export const resolutionSimulations = pgTable(
  'resolution_simulations',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').references(() => tickets.id, {
      onDelete: 'cascade',
    }),
    proposedSolution: text('proposed_solution').notNull(),
    resolutionProbability: real('resolution_probability').notNull().default(0),
    failureProbability: real('failure_probability').notNull().default(0),
    policyAllowed: boolean('policy_allowed').notNull().default(true),
    policyNote: text('policy_note').default(''),
    topFactors: jsonb('top_factors').$type<string[]>().notNull().default([]),
    recommendedRank: integer('recommended_rank').notNull().default(1),
    modelVersion: text('model_version').notNull().default('0.1-stub'),
    isArtifactBacked: boolean('is_artifact_backed').notNull().default(false),
    actualOutcome: boolean('actual_outcome'), // null until agent marks worked/failed for retraining
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    ticketIdx: index('res_sim_ticket_id_idx').on(table.ticketId),
  }),
);

// 19. Model Metrics (Phase 2 — genuine measured Colab/local evaluation metrics only)
export const modelMetrics = pgTable(
  'model_metrics',
  {
    id: serial('id').primaryKey(),
    modelVersionId: integer('model_version_id')
      .references(() => modelVersions.id, { onDelete: 'cascade' })
      .notNull(),
    splitName: text('split_name').notNull(), // validation | test
    modelKind: text('model_kind').notNull(), // baseline_logreg | baseline_rf | mbert | xgboost
    metricName: text('metric_name').notNull(), // accuracy | macro_f1 | roc_auc | brier_score | latency_ms
    metricValue: real('metric_value').notNull(),
    notes: text('notes').default(''),
    isVerifiedArtifact: boolean('is_verified_artifact').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    modelIdx: index('model_metrics_model_id_idx').on(table.modelVersionId),
  }),
);

// 16. Activity Logs
export const activityLogs = pgTable(
  'activity_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').default(''),
    details: text('details').notNull(),
    ipAddress: text('ip_address').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('activity_logs_user_id_idx').on(table.userId),
    createdIdx: index('activity_logs_created_at_idx').on(table.createdAt),
  }),
);

// 20. Document Chunks (Phase 3 — semantic chunks + metadata + vector embeddings for hybrid RAG)
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: serial('id').primaryKey(),
    documentId: integer('document_id')
      .references(() => knowledgeDocuments.id, { onDelete: 'cascade' })
      .notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    pageNumber: integer('page_number').notNull().default(1),
    sectionTitle: text('section_title').notNull().default('Overview'),
    content: text('content').notNull(),
    tokenEstimate: integer('token_estimate').notNull().default(0),
    contentHash: text('content_hash').notNull(),
    embedding: jsonb('embedding').$type<number[]>().notNull().default([]),
    accessScope: text('access_scope').notNull().default('customer'), // public | customer | agent | admin
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    docIdx: index('doc_chunks_document_id_idx').on(table.documentId),
    hashIdx: index('doc_chunks_content_hash_idx').on(table.contentHash),
    scopeIdx: index('doc_chunks_access_scope_idx').on(table.accessScope),
  }),
);

// 21. Sandbox Commerce Orders (Phase 3 — clearly fictional demo e-commerce records for agent tool calls)
export const sandboxOrders = pgTable(
  'sandbox_orders',
  {
    id: serial('id').primaryKey(),
    customerId: integer('customer_id').references(() => users.id, { onDelete: 'set null' }),
    orderNumber: text('order_number').notNull().unique(),
    productName: text('product_name').notNull(),
    category: text('category').notNull(),
    amountUsd: real('amount_usd').notNull(),
    orderStatus: text('order_status').notNull(), // processing | shipped | delivered | cancelled | returned
    deliveryStatus: text('delivery_status').notNull(), // pending_dispatch | in_transit | delayed | out_for_delivery | delivered | returned_to_sender
    carrier: text('carrier').notNull().default('DemoShip Express'),
    trackingNumber: text('tracking_number').notNull().default(''),
    etaDate: text('eta_date').notNull().default(''),
    refundStatus: text('refund_status').notNull().default('none'), // none | eligible | pending_bank | completed | manual_review
    refundAmountUsd: real('refund_amount_usd').notNull().default(0),
    warrantyMonths: integer('warranty_months').notNull().default(12),
    purchasedAt: timestamp('purchased_at').defaultNow().notNull(),
    isSandboxDemo: boolean('is_sandbox_demo').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    customerIdx: index('sandbox_orders_customer_id_idx').on(table.customerId),
    orderNumIdx: uniqueIndex('sandbox_orders_order_number_idx').on(table.orderNumber),
  }),
);

// 22. Verified Historical Solutions (Phase 3 — fictional demo resolution knowledge base)
export const verifiedSolutions = pgTable(
  'verified_solutions',
  {
    id: serial('id').primaryKey(),
    category: text('category').notNull(),
    problemPattern: text('problem_pattern').notNull(),
    solutionText: text('solution_text').notNull(),
    policyReference: text('policy_reference').notNull(),
    successCount: integer('success_count').notNull().default(0),
    failCount: integer('fail_count').notNull().default(0),
    isDemoVerified: boolean('is_demo_verified').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    categoryIdx: index('verified_solutions_category_idx').on(table.category),
  }),
);

// 23. Autonomous Agent Runs (Phase 3 — audit trail, confidence, token usage, latency, safety flags)
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    ticketId: integer('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(), // gemini | openai_compatible | ollama | retrieval_only
    modelName: text('model_name').notNull(),
    intent: text('intent').notNull(),
    category: text('category').notNull(),
    emotion: text('emotion').notNull(),
    priority: text('priority').notNull(),
    confidenceScore: real('confidence_score').notNull().default(0),
    routingDecision: text('routing_decision').notNull(), // answer | clarify | escalate
    escalationReason: text('escalation_reason').notNull().default(''),
    stepsTrace: jsonb('steps_trace').$type<Array<{ node: string; status: string; ms: number; note?: string }>>().notNull().default([]),
    citations: jsonb('citations').$type<Array<{ documentId: number; documentName: string; section: string; pageNumber: number; score: number; snippet: string }>>().notNull().default([]),
    followUpSuggestions: jsonb('follow_up_suggestions').$type<string[]>().notNull().default([]),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    latencyMs: real('latency_ms').notNull().default(0),
    safetyFlags: jsonb('safety_flags').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    convoIdx: index('agent_runs_convo_id_idx').on(table.conversationId),
    userIdx: index('agent_runs_user_id_idx').on(table.userId),
    routingIdx: index('agent_runs_routing_idx').on(table.routingDecision),
    createdIdx: index('agent_runs_created_at_idx').on(table.createdAt),
  }),
);

// 24. Agent Tool Calls (Phase 3 — per-run auditable tool invocations)
export const agentToolCalls = pgTable(
  'agent_tool_calls',
  {
    id: serial('id').primaryKey(),
    agentRunId: integer('agent_run_id')
      .references(() => agentRuns.id, { onDelete: 'cascade' })
      .notNull(),
    toolName: text('tool_name').notNull(),
    argsSummary: text('args_summary').notNull().default(''),
    resultStatus: text('result_status').notNull(), // ok | denied | error | confirmation_required
    executionMs: real('execution_ms').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    runIdx: index('agent_tool_calls_run_id_idx').on(table.agentRunId),
  }),
);

// 25. RAG & Agent Runtime Settings (Phase 3 — configurable chunking & confidence thresholds)
export const ragSettings = pgTable('rag_settings', {
  id: serial('id').primaryKey(),
  chunkSizeTokens: integer('chunk_size_tokens').notNull().default(500),
  chunkOverlapTokens: integer('chunk_overlap_tokens').notNull().default(75),
  highConfidenceThreshold: real('high_confidence_threshold').notNull().default(0.85),
  clarifyThreshold: real('clarify_threshold').notNull().default(0.60),
  llmProvider: text('llm_provider').notNull().default('gemini'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 26. Proactive Incidents (Phase 4 — clustered anomaly alerts with admin-approval bulk notifications)
export const incidents = pgTable(
  'incidents',
  {
    id: serial('id').primaryKey(),
    incidentKey: text('incident_key').notNull().unique(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    severity: text('severity').notNull().default('medium'), // low | medium | high | critical
    status: text('status').notNull().default('open'), // open | investigating | mitigated | resolved
    affectedCustomers: integer('affected_customers').notNull().default(0),
    currentCount: integer('current_count').notNull().default(0),
    baselineAvg: real('baseline_avg').notNull().default(0),
    anomalyScore: real('anomaly_score').notNull().default(0),
    firstDetectedAt: timestamp('first_detected_at').defaultNow().notNull(),
    recommendedInvestigation: text('recommended_investigation').notNull().default(''),
    relatedTicketIds: jsonb('related_ticket_ids').$type<number[]>().notNull().default([]),
    notificationDraft: text('notification_draft').notNull().default(''),
    notificationApprovedById: integer('notification_approved_by_id').references(() => users.id, { onDelete: 'set null' }),
    notificationSentAt: timestamp('notification_sent_at'),
    isDemoSeed: boolean('is_demo_seed').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    statusIdx: index('incidents_status_idx').on(table.status),
    sevIdx: index('incidents_severity_idx').on(table.severity),
  }),
);

// 27. Knowledge Gaps (Phase 4 — missing/outdated policy detection & admin-reviewed article drafts)
export const knowledgeGaps = pgTable(
  'knowledge_gaps',
  {
    id: serial('id').primaryKey(),
    topic: text('topic').notNull(),
    exampleQuestions: jsonb('example_questions').$type<string[]>().notNull().default([]),
    frequency: integer('frequency').notNull().default(1),
    affectedCustomers: integer('affected_customers').notNull().default(1),
    docCoverageScore: real('doc_coverage_score').notNull().default(0),
    escalationRate: real('escalation_rate').notNull().default(0),
    impactScore: real('impact_score').notNull().default(0),
    priority: text('priority').notNull().default('medium'), // low | medium | high | critical
    relatedDocumentIds: jsonb('related_document_ids').$type<number[]>().notNull().default([]),
    suggestedTitle: text('suggested_title').notNull().default(''),
    suggestedContent: text('suggested_content').notNull().default(''),
    status: text('status').notNull().default('pending'), // pending | approved | rejected | published
    reviewedById: integer('reviewed_by_id').references(() => users.id, { onDelete: 'set null' }),
    publishedDocumentId: integer('published_document_id').references(() => knowledgeDocuments.id, { onDelete: 'set null' }),
    isDemoSeed: boolean('is_demo_seed').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    statusIdx: index('knowledge_gaps_status_idx').on(table.status),
    impactIdx: index('knowledge_gaps_impact_idx').on(table.impactScore),
  }),
);

// 28. Feedback Training Records (Phase 4 — verified, PII-masked dataset for continuous Colab retraining)
export const feedbackTrainingRecords = pgTable(
  'feedback_training_records',
  {
    id: serial('id').primaryKey(),
    dedupHash: text('dedup_hash').notNull().unique(),
    sourceType: text('source_type').notNull(), // message_reaction | ticket_feedback | resolution_outcome | agent_correction
    sourceRefId: integer('source_ref_id'),
    textMasked: text('text_masked').notNull(),
    category: text('category').notNull().default('General'),
    emotion: text('emotion').notNull().default('neutral'),
    rating: integer('rating'),
    isResolved: boolean('is_resolved'),
    agentCorrection: text('agent_correction').default(''),
    resolutionMinutes: real('resolution_minutes'),
    qualityPassed: boolean('quality_passed').notNull().default(true),
    verifiedForTraining: boolean('verified_for_training').notNull().default(false),
    verifiedById: integer('verified_by_id').references(() => users.id, { onDelete: 'set null' }),
    datasetVersion: text('dataset_version').notNull().default('v1.0-phase4'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    verifiedIdx: index('feedback_train_verified_idx').on(table.verifiedForTraining),
    catIdx: index('feedback_train_category_idx').on(table.category),
  }),
);

// 29. Background Jobs Queue (Phase 4 — task status, retries, schedules, error logs)
export const backgroundJobs = pgTable(
  'background_jobs',
  {
    id: serial('id').primaryKey(),
    jobType: text('job_type').notNull(), // incident_scan | knowledge_gap_scan | feedback_sync | analytics_snapshot | document_reindex | model_eval
    status: text('status').notNull().default('queued'), // queued | running | completed | failed
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    resultSummary: text('result_summary').default(''),
    errorMessage: text('error_message').default(''),
    scheduledAt: timestamp('scheduled_at').defaultNow().notNull(),
    startedAt: timestamp('started_at'),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    statusIdx: index('bg_jobs_status_idx').on(table.status),
    typeIdx: index('bg_jobs_type_idx').on(table.jobType),
  }),
);

// 30. Alert Cooldowns (Phase 4 — deduplication & cooldown windows for proactive alerts)
export const alertCooldowns = pgTable('alert_cooldowns', {
  id: serial('id').primaryKey(),
  incidentKey: text('incident_key').notNull().unique(),
  lastAlertedAt: timestamp('last_alerted_at').defaultNow().notNull(),
  cooldownMinutes: integer('cooldown_minutes').notNull().default(60),
});

// Relations
export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  agentProfile: one(agents, { fields: [users.id], references: [agents.userId] }),
  conversations: many(conversations),
  tickets: many(tickets),
  feedback: many(feedback),
  notifications: many(notifications),
  memories: many(customerMemory),
}));

export const agentsRelations = relations(agents, ({ one, many }) => ({
  user: one(users, { fields: [agents.userId], references: [users.id] }),
  assignedTickets: many(tickets),
  assignments: many(ticketAssignments),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, { fields: [conversations.userId], references: [users.id] }),
  assignedAgent: one(agents, {
    fields: [conversations.assignedAgentId],
    references: [agents.id],
  }),
  messages: many(messages),
  tickets: many(tickets),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  customer: one(users, { fields: [tickets.customerId], references: [users.id] }),
  assignedAgent: one(agents, {
    fields: [tickets.assignedAgentId],
    references: [agents.id],
  }),
  conversation: one(conversations, {
    fields: [tickets.conversationId],
    references: [conversations.id],
  }),
  history: many(ticketHistory),
  assignments: many(ticketAssignments),
  attachments: many(attachments),
  predictions: many(aiPredictions),
  feedback: many(feedback),
}));
