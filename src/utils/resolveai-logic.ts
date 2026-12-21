export const TICKET_CATEGORIES = [
  'Refund',
  'Delivery',
  'Payment',
  'Cancellation',
  'Product Inquiry',
  'Technical Issue',
  'Complaint',
] as const;

export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_STATUSES = [
  'open',
  'in_progress',
  'waiting_customer',
  'escalated',
  'resolved',
  'closed',
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const CUSTOMER_EMOTIONS = [
  'calm',
  'neutral',
  'frustrated',
  'angry',
  'satisfied',
] as const;
export type CustomerEmotion = (typeof CUSTOMER_EMOTIONS)[number];

export function generateTicketCode(sequenceNumber: number, year = new Date().getFullYear()): string {
  const padded = String(Math.max(1, Math.floor(sequenceNumber))).padStart(4, '0');
  return `RES-${year}-${padded}`;
}

export function getInitials(fullName: string): string {
  const cleaned = fullName.trim();
  if (!cleaned) return 'RA';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatStatusLabel(status: string): string {
  return status
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

export function canTransitionTicketStatus(
  fromStatus: TicketStatus,
  toStatus: TicketStatus,
  role: 'customer' | 'agent' | 'admin',
): boolean {
  if (fromStatus === toStatus) return true;
  if (role === 'customer') {
    if (toStatus === 'closed' && ['open', 'in_progress', 'waiting_customer', 'resolved'].includes(fromStatus)) {
      return true;
    }
    if (toStatus === 'open' && ['resolved', 'closed'].includes(fromStatus)) {
      return true;
    }
    return false;
  }
  return TICKET_STATUSES.includes(toStatus);
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { valid: false, error: 'Password must include at least one letter and one number.' };
  }
  return { valid: true };
}

export function paginateArray<T>(
  items: T[],
  page: number,
  pageSize: number,
): { items: T[]; total: number; page: number; pageSize: number; totalPages: number } {
  const safePageSize = Math.max(1, Math.min(100, Math.floor(pageSize) || 20));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(page) || 1));
  const start = (safePage - 1) * safePageSize;
  return {
    items: items.slice(start, start + safePageSize),
    total,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
  };
}

/**
 * Escapes CSV fields safely and mitigates spreadsheet formula injection.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...bodyLines].join('\n');
}

export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Deterministic Phase 1 keyword-based demonstration classifier.
 * Explicitly labeled as non-ML demonstration output for Phase 1.
 */
export function classifyDemoMessage(text: string): {
  category: TicketCategory;
  priority: TicketPriority;
  emotion: CustomerEmotion;
  suggestedAction: string;
} {
  const lower = text.toLowerCase();

  let category: TicketCategory = 'Product Inquiry';
  if (/(refund|money back|return|reimburs)/.test(lower)) category = 'Refund';
  else if (/(deliver|shipping|late|delay|package|parcel|tracking|lost)/.test(lower)) category = 'Delivery';
  else if (/(payment|charged|card|invoice|billing|double charge|declined)/.test(lower)) category = 'Payment';
  else if (/(cancel|cancellation|stop order)/.test(lower)) category = 'Cancellation';
  else if (/(error|crash|bug|login|password|website|app|checkout|broken)/.test(lower)) category = 'Technical Issue';
  else if (/(complaint|damaged|defective|terrible|worst|wrong item|missing)/.test(lower)) category = 'Complaint';

  let emotion: CustomerEmotion = 'neutral';
  if (/(unacceptable|furious|scam|lawsuit|terrible|worst|outrage|angry)/.test(lower)) emotion = 'angry';
  else if (/(frustrated|disappointed|annoyed|still waiting|delay|twice|urgent|broken|missing)/.test(lower)) emotion = 'frustrated';
  else if (/(thank|great|appreciate|awesome|resolved|happy|satisfied)/.test(lower)) emotion = 'satisfied';
  else if (/(please|could you|wondering|question|help me)/.test(lower)) emotion = 'calm';

  let priority: TicketPriority = 'medium';
  if (emotion === 'angry' || /(urgent|double charge|fraud|stolen|critical|immediately)/.test(lower)) {
    priority = 'critical';
  } else if (emotion === 'frustrated' || category === 'Payment' || category === 'Refund') {
    priority = 'high';
  } else if (category === 'Product Inquiry') {
    priority = 'low';
  }

  const actions: Record<TicketCategory, string> = {
    Refund: 'Verify order return eligibility against the 30-day refund policy before approving.',
    Delivery: 'Look up carrier tracking scan history and share the updated delivery window.',
    Payment: 'Confirm authorization vs. settled charges and offer immediate reversal guidance if duplicated.',
    Cancellation: 'Check fulfillment dispatch state; cancel immediately if not yet handed to carrier.',
    'Product Inquiry': 'Share specifications, stock availability, and care instructions from the catalog.',
    'Technical Issue': 'Collect browser/device details and escalate reproducible checkout defects to engineering.',
    Complaint: 'Acknowledge the inconvenience, review prior order history, and propose a concrete resolution.',
  };

  return {
    category,
    priority,
    emotion,
    suggestedAction: actions[category],
  };
}
