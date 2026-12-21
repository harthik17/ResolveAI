export type UserRole = 'customer' | 'agent' | 'admin';

export interface AuthUser {
  id: number;
  uid: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  roleId: number;
  agentId: number | null;
  avatarInitials: string;
  language: string;
  theme: 'light' | 'dark';
  phone: string;
  notificationsEnabled: boolean;
  emailDigest: boolean;
  privacyShareHistory: boolean;
  isDemoAccount: boolean;
}

export interface ConversationItem {
  id: number;
  userId: number;
  customerName?: string;
  assignedAgentId: number | null;
  title: string;
  language: string;
  status: 'active' | 'escalated' | 'closed';
  channel: 'ai_demo' | 'human_agent';
  lastMessageAt: string;
  createdAt: string;
}

export interface ChatMessage {
  id: number;
  conversationId: number;
  senderId: number | null;
  senderName?: string | null;
  senderRole: 'customer' | 'ai_demo' | 'agent' | 'system';
  content: string;
  language: string;
  isDemoResponse: boolean;
  reaction: 'like' | 'dislike' | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface TicketItem {
  id: number;
  ticketCode: string;
  customerId: number;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerLanguage?: string;
  conversationId: number | null;
  assignedAgentId: number | null;
  assignedAgentName?: string | null;
  category: string;
  subject: string;
  description: string;
  orderNumber: string | null;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'in_progress' | 'waiting_customer' | 'escalated' | 'resolved' | 'closed';
  customerEmotion:
    | 'calm'
    | 'neutral'
    | 'frustrated'
    | 'angry'
    | 'satisfied'
    | 'happy'
    | 'sad'
    | 'worried'
    | 'confused';
  attemptedSolutions: string | null;
  resolutionSummary: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
}

export interface TicketHistoryItem {
  id: number;
  eventType: string;
  oldValue: string | null;
  newValue: string | null;
  note: string;
  isInternal: boolean;
  createdAt: string;
  actorName: string | null;
}

export interface AttachmentItem {
  id: number;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  type: string;
  relatedTicketId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface FeedbackItem {
  id: number;
  ticketId: number | null;
  ticketCode: string | null;
  ticketSubject: string | null;
  rating: number;
  comment: string | null;
  isResolved: boolean;
  createdAt: string;
  customerName: string;
}

export interface TeamAgent {
  id: number;
  userId: number;
  fullName: string;
  email?: string;
  avatarInitials?: string;
  department: string;
  availabilityStatus: 'online' | 'busy' | 'away' | 'offline';
  maxConcurrentTickets?: number;
  avgRating: number;
  resolvedCount: number;
  avgResponseMinutes: number;
  activeTickets?: number;
}

export interface EmotionEventItem {
  id: number;
  conversationId: number | null;
  messageId: number | null;
  ticketId: number | null;
  emotion: string;
  confidence: number;
  distribution: Record<string, number>;
  modelVersion: string;
  isArtifactBacked: boolean;
  createdAt: string;
}

export interface ResolutionSimulationItem {
  id: number | null;
  solution?: string;
  proposedSolution?: string;
  resolutionProbability: number;
  failureProbability: number;
  policyAllowed: boolean;
  policyNote: string | null;
  topFactors: string[];
  rank?: number;
  recommendedRank?: number;
  isArtifactBacked: boolean;
  actualOutcome?: boolean | null;
  createdAt?: string;
}

export interface MLAnalysisResult {
  sourceMode: 'trained_artifact' | 'pre_training_stub';
  isArtifactBacked: boolean;
  latencyMs: number;
  classification: {
    category: string;
    confidence: number;
    isAmbiguous: boolean;
    topCandidates: { category: string; probability: number }[];
  };
  emotion: {
    emotion: string;
    confidence: number;
    distribution: Record<string, number>;
  };
  priority: {
    priority: string;
    dbPriority: 'critical' | 'high' | 'medium' | 'low';
    confidence: number;
    ruleOverrideApplied: boolean;
    ruleReason: string | null;
    factors: string[];
  };
  resolution: {
    evaluations: ResolutionSimulationItem[];
    recommendedNextAction: string;
    dataReadinessNotice: string;
  };
  satisfaction: {
    satisfactionProbability: number;
    dissatisfactionRisk: 'low' | 'moderate' | 'high' | 'critical';
    predictedCategory: string;
    alertMessage: string | null;
    factors: string[];
  };
  emotionTimeline: EmotionEventItem[];
}

export interface AIModelRegistryItem {
  id: number | null;
  taskType: string;
  name: string;
  version: string;
  framework: string;
  notebook: string;
  artifactPath: string;
  isArtifactBacked: boolean;
  sourceMode: 'trained_artifact' | 'pre_training_stub';
  statusLabel: string;
  cpuRamNote: string;
  description: string;
  accuracyNote: string;
  isActive: boolean;
}

export interface ModelMetricRow {
  id: number;
  modelVersionId: number;
  modelName: string;
  taskType: string;
  splitName: string;
  modelKind: string;
  metricName: string;
  metricValue: number;
  notes: string | null;
  isVerifiedArtifact: boolean;
  createdAt: string;
}

export interface PredictionHistoryRow {
  id: number;
  ticketId: number | null;
  ticketCode: string | null;
  conversationId: number | null;
  predictionType: string;
  predictedValue: string;
  confidenceScore: number;
  probabilityDistribution: Record<string, number> | null;
  sourceMode: string;
  latencyMs: number;
  modelVersionStr: string;
  isDemoPlaceholder: boolean;
  explanation: string;
  createdAt: string;
}

