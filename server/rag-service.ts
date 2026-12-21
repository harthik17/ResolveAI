import path from 'node:path';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { desc, eq, inArray, count } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  knowledgeDocuments,
  documentChunks,
  ragSettings,
  sandboxOrders,
  verifiedSolutions,
  users,
} from '../src/db/schema.ts';
import {
  canAccessDocumentScope,
  chunkDocumentText,
  computeBM25Scores,
  computeLocalEmbedding,
  cosineSimilarity,
  detectPromptInjection,
  expandQuery,
  fuseAndRerank,
  neutralizeUntrustedText,
  sha256Hex,
  type ScoredChunk,
} from '../src/utils/rag-logic.ts';

let phase3Seeded = false;

export const ALLOWED_KB_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.csv', '.json', '.md']);

export interface RagSettingsRecord {
  id: number;
  chunkSizeTokens: number;
  chunkOverlapTokens: number;
  highConfidenceThreshold: number;
  clarifyThreshold: number;
  llmProvider: string;
  updatedAt: Date;
}

export async function getRagSettings(): Promise<RagSettingsRecord> {
  const existing = await db.select().from(ragSettings).limit(1);
  if (existing.length) return existing[0];
  const [created] = await db
    .insert(ragSettings)
    .values({
      chunkSizeTokens: Number(process.env['CHUNK_SIZE_TOKENS']) || 500,
      chunkOverlapTokens: Number(process.env['CHUNK_OVERLAP_TOKENS']) || 75,
      highConfidenceThreshold: Number(process.env['CONFIDENCE_ANSWER_THRESHOLD']) || 0.85,
      clarifyThreshold: Number(process.env['CONFIDENCE_CLARIFY_THRESHOLD']) || 0.60,
      llmProvider: process.env['LLM_PROVIDER'] || 'gemini',
    })
    .returning();
  return created;
}

/**
 * Extracts plain text from PDF, DOCX, TXT, CSV, JSON, or Markdown buffers.
 */
export async function extractDocumentText(buffer: Buffer, originalFilename: string): Promise<{ text: string; fileType: string }> {
  const ext = path.extname(originalFilename).toLowerCase();
  if (ext === '.pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: false });
    const pages = Array.isArray(result.text) ? result.text : [String(result.text || '')];
    return { text: pages.join('\f'), fileType: 'pdf' };
  }
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    return { text: result.value || '', fileType: 'docx' };
  }
  if (ext === '.json') {
    const raw = buffer.toString('utf8');
    try {
      const parsed = JSON.parse(raw);
      return { text: JSON.stringify(parsed, null, 2), fileType: 'json' };
    } catch {
      return { text: raw, fileType: 'json' };
    }
  }
  if (ext === '.csv') {
    const raw = buffer.toString('utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const header = lines[0] || '';
    const rows = lines.slice(1).map((line, i) => `Row ${i + 1} (${header}): ${line}`);
    return { text: `# CSV Table\n${rows.join('\n')}`, fileType: 'csv' };
  }
  if (ext === '.md') return { text: buffer.toString('utf8'), fileType: 'md' };
  return { text: buffer.toString('utf8'), fileType: 'txt' };
}

/**
 * Chunks, embeds, deduplicates, and stores vectors for a single knowledge document.
 */
export async function indexKnowledgeDocument(documentId: number): Promise<{ chunkCount: number; status: string }> {
  const [doc] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, documentId)).limit(1);
  if (!doc) throw new Error('Document not found');

  const settings = await getRagSettings();
  const safeBody = neutralizeUntrustedText(doc.contentText || doc.contentPreview || '');
  const contentHash = sha256Hex(safeBody);

  const chunks = chunkDocumentText(safeBody, {
    chunkSizeTokens: settings.chunkSizeTokens,
    chunkOverlapTokens: settings.chunkOverlapTokens,
  });

  // Deduplicate identical chunk hashes within the same document
  const seen = new Set<string>();
  const uniqueChunks = chunks.filter((c) => {
    if (seen.has(c.contentHash)) return false;
    seen.add(c.contentHash);
    return true;
  });

  await db.delete(documentChunks).where(eq(documentChunks.documentId, documentId));

  if (uniqueChunks.length > 0) {
    await db.insert(documentChunks).values(
      uniqueChunks.map((c, idx) => ({
        documentId,
        chunkIndex: idx,
        pageNumber: c.pageNumber,
        sectionTitle: c.sectionTitle,
        content: c.content,
        tokenEstimate: c.tokenEstimate,
        contentHash: c.contentHash,
        embedding: computeLocalEmbedding(`${doc.title} ${doc.category} ${c.sectionTitle} ${c.content}`),
        accessScope: doc.accessScope || 'customer',
        metadata: {
          documentName: doc.title,
          filename: doc.filename,
          category: doc.category,
          version: doc.version,
          isFictionalDemo: doc.isFictionalDemo,
          uploadDate: doc.createdAt.toISOString(),
        },
      })),
    );
  }

  const status = uniqueChunks.length > 0 ? 'indexed' : 'error';
  await db
    .update(knowledgeDocuments)
    .set({
      indexingStatus: status,
      status: status === 'indexed' ? 'indexed' : 'draft',
      chunkCount: uniqueChunks.length,
      contentHash,
      summary: safeBody.slice(0, 220),
      updatedAt: new Date(),
    })
    .where(eq(knowledgeDocuments.id, documentId));

  return { chunkCount: uniqueChunks.length, status };
}

/**
 * Hybrid RAG retrieval: Query expansion + BM25 + Cosine Vector Similarity + RRF reranking
 * with strict document access-scope enforcement.
 */
export async function hybridRetrieve(options: {
  query: string;
  userRole: string;
  topK?: number;
  category?: string;
}): Promise<{
  chunks: ScoredChunk[];
  rewrittenQuery: string;
  expandedTerms: string[];
  insufficientEvidence: boolean;
  topScore: number;
}> {
  const { rewritten, expandedTerms } = expandQuery(options.query);
  const topK = Math.max(1, Math.min(12, options.topK ?? 5));

  const docRows = await db.select().from(knowledgeDocuments);
  const allowedDocs = docRows.filter(
    (d) =>
      canAccessDocumentScope(options.userRole, d.accessScope || 'customer') &&
      d.status !== 'archived' &&
      (!options.category || options.category === 'all' || d.category.toLowerCase() === options.category.toLowerCase()),
  );

  if (!allowedDocs.length) {
    return { chunks: [], rewrittenQuery: rewritten, expandedTerms, insufficientEvidence: true, topScore: 0 };
  }

  const docMap = new Map(allowedDocs.map((d) => [d.id, d]));
  const chunkRows = await db
    .select()
    .from(documentChunks)
    .where(inArray(documentChunks.documentId, allowedDocs.map((d) => d.id)));

  // Filter any chunk that attempts embedded prompt injection
  const cleanChunks = chunkRows.filter((c) => !detectPromptInjection(c.content).flagged);
  if (!cleanChunks.length) {
    return { chunks: [], rewrittenQuery: rewritten, expandedTerms, insufficientEvidence: true, topScore: 0 };
  }

  const docsText = cleanChunks.map((c) => {
    const d = docMap.get(c.documentId);
    return `${d?.title ?? ''} ${d?.category ?? ''} ${c.sectionTitle} ${c.content}`;
  });
  const bm25Scores = computeBM25Scores(rewritten, docsText);
  const queryVec = computeLocalEmbedding(rewritten);

  const candidates = cleanChunks.map((c, idx) => {
    const d = docMap.get(c.documentId)!;
    const emb = Array.isArray(c.embedding) && c.embedding.length === 128 ? c.embedding : computeLocalEmbedding(docsText[idx]);
    return {
      chunkId: c.id,
      documentId: d.id,
      documentName: d.title,
      category: d.category,
      sectionTitle: c.sectionTitle,
      pageNumber: c.pageNumber,
      version: d.version,
      accessScope: c.accessScope,
      content: c.content,
      bm25Score: bm25Scores[idx],
      semanticScore: cosineSimilarity(queryVec, emb),
    };
  });

  const ranked = fuseAndRerank(rewritten, candidates, topK);
  const topScore = ranked[0]?.score ?? 0;
  const insufficientEvidence = ranked.length === 0 || topScore < 0.30;

  return {
    chunks: ranked,
    rewrittenQuery: rewritten,
    expandedTerms,
    insufficientEvidence,
    topScore,
  };
}

const FICTIONAL_KB_SEEDS = [
  {
    title: 'Refund Policy (Fictional Demo)',
    category: 'Refund',
    filename: 'refund-policy-demo.md',
    accessScope: 'customer',
    version: '2.0',
    contentText: `# Refund Policy (Fictional Demonstration Policy)\nNote: This is a fictional demonstration policy created for ResolveAI.\n\n## Standard Refund Window\nCustomers may request a full refund within 30 calendar days of delivery for eligible unopened or defective items.\n\n## Refund Processing Timelines\nOnce our warehouse confirms the return carrier scan, refunds are issued back to the original payment method within 5 to 7 business days. Card issuers may take an additional 2 to 3 business days to post the credit.\n\n## Delayed Refunds\nIf a refund has not arrived after 7 business days past return scan confirmation, provide your order number so our billing team can issue a bank trace reference.\n\n## High-Value & Exception Refunds\nRefunds exceeding $500 USD, partial goodwill credits, or requests outside the 30-day window require manual approval by a human support agent.`,
  },
  {
    title: 'Return & Exchange Policy (Fictional Demo)',
    category: 'Returns',
    filename: 'return-policy-demo.md',
    accessScope: 'customer',
    version: '1.4',
    contentText: `# Return & Exchange Policy (Fictional Demonstration Policy)\nNote: Fictional policy for ResolveAI demonstration.\n\n## Eligible Returns\nItems must be returned in original packaging with accessories included within 30 days of delivery. Prepaid return labels are generated automatically for defective or wrong-item deliveries.\n\n## Non-Returnable Items\nFinal sale clearance items, perishable goods, opened hygiene items, and digital gift cards are non-returnable unless damaged on arrival.\n\n## Exchanges\nExchanges for size or color ship once the original item receives its first carrier drop-off scan.`,
  },
  {
    title: 'Shipping & Delivery Policy (Fictional Demo)',
    category: 'Delivery',
    filename: 'shipping-policy-demo.md',
    accessScope: 'customer',
    version: '1.8',
    contentText: `# Shipping & Delivery Policy (Fictional Demonstration Policy)\nNote: Fictional policy for ResolveAI demonstration.\n\n## Delivery Speeds\nStandard shipping arrives in 4 to 6 business days. Express shipping arrives in 2 business days.\n\n## Tracking & Delays\nTracking updates every 12 to 24 hours after carrier pickup. If a package shows no scan movement for more than 48 hours past the estimated delivery date, it qualifies for a carrier delay investigation.\n\n## Missing or Damaged Packages\nPackages marked delivered but missing should be checked with household members and neighbors first. If still missing after 24 hours, contact support to open a replacement or refund claim with photo evidence for damaged parcels.`,
  },
  {
    title: 'Order Cancellation Policy (Fictional Demo)',
    category: 'Cancellation',
    filename: 'cancellation-policy-demo.md',
    accessScope: 'customer',
    version: '1.2',
    contentText: `# Order Cancellation Policy (Fictional Demonstration Policy)\nNote: Fictional policy for ResolveAI demonstration.\n\n## Before Dispatch\nOrders in processing status can be cancelled free of charge before the shipping label is scanned by the carrier.\n\n## After Shipment\nOnce an order status changes to shipped or out for delivery, it cannot be cancelled mid-transit. Customers may refuse delivery or initiate a standard return upon arrival.`,
  },
  {
    title: 'Payment & Billing Policy (Fictional Demo)',
    category: 'Payment',
    filename: 'payment-policy-demo.md',
    accessScope: 'customer',
    version: '1.5',
    contentText: `# Payment & Billing Policy (Fictional Demonstration Policy)\nNote: Fictional policy for ResolveAI demonstration.\n\n## Duplicate Charges\nTemporary pre-authorization holds may appear twice on bank statements and typically clear within 3 to 5 business days. Confirmed duplicate settled charges are refunded immediately after agent verification.\n\n## Declined Payments\nDeclines commonly result from billing ZIP mismatch, bank fraud screening, or expired cards. Try updating payment details or confirming the charge with your card issuer.\n\n## Invoices & Receipts\nVAT and itemized invoices are sent automatically via email after payment capture.`,
  },
  {
    title: 'Warranty Policy (Fictional Demo)',
    category: 'Product',
    filename: 'warranty-policy-demo.md',
    accessScope: 'customer',
    version: '1.1',
    contentText: `# Product Warranty Policy (Fictional Demonstration Policy)\nNote: Fictional policy for ResolveAI demonstration.\n\n## Standard Hardware Warranty\nAll electronics carry a 12-month limited manufacturer warranty covering internal component defects and battery failure below 80% health.\n\n## Exclusions\nWarranty does not cover accidental drop damage, liquid immersion, unauthorized repairs, or normal cosmetic wear.`,
  },
  {
    title: 'Product Catalog & Care Guide (Fictional Demo)',
    category: 'Product',
    filename: 'product-guide-demo.md',
    accessScope: 'customer',
    version: '1.0',
    contentText: `# Product Information & Specifications (Fictional Demo)\nNote: Fictional product documentation for ResolveAI demonstration.\n\n## AeroSound Wireless Headphones\nBattery life: 36 hours with ANC off, 28 hours with ANC on. USB-C fast charging gives 4 hours in 10 minutes. Bluetooth 5.3 multipoint.\n\n## CloudBrew Smart Kettle\nCapacity: 1.0L stainless steel. Adjustable hold temperature 40C to 100C. Auto shut-off safety sensor.\n\n## TrailPulse Smart Watch\nWater resistance: 5 ATM. GPS tracking and 7-day typical battery life. Compatible with iOS 16+ and Android 12+.`,
  },
  {
    title: 'Account Recovery & Security Guide (Fictional Demo)',
    category: 'Account',
    filename: 'account-recovery-demo.md',
    accessScope: 'customer',
    version: '1.6',
    contentText: `# Account Recovery & Security Guide (Fictional Demo)\nNote: Fictional guide for ResolveAI demonstration.\n\n## Password Reset\nPassword reset links expire after 30 minutes for security. Check spam/junk folders if the email does not arrive within 2 minutes.\n\n## Compromised or Unauthorized Account\nIf you suspect unauthorized login, unfamiliar orders, or stolen credentials, never share passwords or OTP codes in chat. Our security specialist team must immediately lock the account, revoke active sessions, and review recent orders.`,
  },
  {
    title: 'Technical Troubleshooting Guide (Fictional Demo)',
    category: 'Technical',
    filename: 'troubleshooting-demo.md',
    accessScope: 'customer',
    version: '1.3',
    contentText: `# Technical Troubleshooting Guide (Fictional Demo)\nNote: Fictional guide for ResolveAI demonstration.\n\n## Bluetooth Pairing Failure\nHold the power button for 10 seconds to perform a factory pairing reset. Forget the device from your phone Bluetooth list and pair again.\n\n## App Checkout Errors\nClear browser cache or update the mobile app to the latest version. Disable strict ad blockers that interrupt 3DS payment verification popups.\n\n## Smart Kettle Not Heating\nVerify the base contact pins are dry and aligned, reset the wall outlet GFCI switch, and check whether the dry-boil cutoff was triggered.`,
  },
  {
    title: 'Frequently Asked Questions (Fictional Demo)',
    category: 'FAQ',
    filename: 'faq-demo.md',
    accessScope: 'public',
    version: '1.2',
    contentText: `# Customer Support FAQs (Fictional Demo)\nNote: Fictional FAQ document for ResolveAI demonstration.\n\n## How do I check my order status?\nProvide your order number (for example ORD-4821) and I can check your live sandbox delivery status, carrier, and refund eligibility.\n\n## Can I speak to a human support agent?\nYes. Click "Connect to human agent" or ask to talk to a human anytime and we will transfer your full conversation and summary.\n\n## How do I delete my saved AI memory?\nOpen AI Memory in Chat or Settings to view or permanently delete individual or all saved preferences.`,
  },
  {
    title: 'Internal Agent Escalation Playbook (Fictional Demo)',
    category: 'Security',
    filename: 'internal-agent-playbook.md',
    accessScope: 'agent',
    version: '1.0',
    contentText: `# Internal Agent Escalation Playbook (CONFIDENTIAL AGENT ONLY)\nNote: Internal demonstration SOP restricted to support agents and admins.\n\n## Priority Overrides\nAny unauthorized account access, card fraud claim, or credential leak must be elevated immediately to Critical (P1) and assigned to the Security Operations queue.\n\n## Goodwill Credits\nAgents may issue up to $25 USD goodwill credit for delayed shipments exceeding 72 hours. Credits above $25 require supervisor approval.`,
  },
];

const FICTIONAL_SOLUTIONS_SEEDS = [
  {
    category: 'Refund',
    problemPattern: 'Refund not received after 7 business days past return scan',
    solutionText: 'Verify return carrier scan timestamp, share bank trace ID, and escalate to Billing if pending > 7 business days.',
    policyReference: 'Refund Policy §Delayed Refunds',
    successCount: 42,
    failCount: 3,
  },
  {
    category: 'Delivery',
    problemPattern: 'Package tracking stuck without updates for 48+ hours',
    solutionText: 'Check sandbox delivery status, submit a carrier delay trace, and offer replacement or refund option if lost after 72 hours.',
    policyReference: 'Shipping & Delivery Policy §Tracking & Delays',
    successCount: 38,
    failCount: 5,
  },
  {
    category: 'Payment',
    problemPattern: 'Duplicate pending card charge at checkout',
    solutionText: 'Confirm whether one entry is a pre-authorization hold (clears in 3-5 business days) or settled duplicate requiring immediate refund.',
    policyReference: 'Payment & Billing Policy §Duplicate Charges',
    successCount: 51,
    failCount: 2,
  },
  {
    category: 'Cancellation',
    problemPattern: 'Customer wants to cancel order before dispatch',
    solutionText: 'If order status is processing, submit immediate cancellation request; if shipped, guide customer through refusal or free return.',
    policyReference: 'Order Cancellation Policy §Before Dispatch',
    successCount: 63,
    failCount: 4,
  },
  {
    category: 'Technical',
    problemPattern: 'Wireless headphones fail to pair via Bluetooth',
    solutionText: 'Instruct 10-second factory pairing reset, forget device from OS Bluetooth list, then re-pair in pairing mode.',
    policyReference: 'Technical Troubleshooting Guide §Bluetooth Pairing Failure',
    successCount: 29,
    failCount: 6,
  },
];

/**
 * Ensures Phase 3 fictional demo KB documents, chunks, verified solutions,
 * RAG settings, and sandbox commerce orders exist without duplicating on restart.
 */
export async function ensurePhase3Seeded(): Promise<void> {
  if (phase3Seeded) return;

  await getRagSettings();

  // Seed fictional KB docs if missing by filename
  const existingDocs = await db.select().from(knowledgeDocuments);
  const existingByFile = new Set(existingDocs.map((d) => d.filename));

  for (const seed of FICTIONAL_KB_SEEDS) {
    if (!existingByFile.has(seed.filename)) {
      const [inserted] = await db
        .insert(knowledgeDocuments)
        .values({
          title: seed.title,
          category: seed.category,
          filename: seed.filename,
          contentPreview: seed.contentText.slice(0, 220),
          contentText: seed.contentText,
          fileType: 'md',
          accessScope: seed.accessScope,
          indexingStatus: 'pending',
          isFictionalDemo: true,
          sizeBytes: Buffer.byteLength(seed.contentText, 'utf8'),
          status: 'draft',
          version: seed.version,
        })
        .returning();
      await indexKnowledgeDocument(inserted.id);
    }
  }

  // Ensure any pre-existing Phase 1 KB docs are indexed too
  const unindexed = await db
    .select({ id: knowledgeDocuments.id, chunkCount: knowledgeDocuments.chunkCount })
    .from(knowledgeDocuments);
  for (const doc of unindexed) {
    if (doc.chunkCount === 0) {
      await indexKnowledgeDocument(doc.id);
    }
  }

  // Seed verified solutions once
  const [{ solCount }] = await db.select({ solCount: count() }).from(verifiedSolutions);
  if (Number(solCount) === 0) {
    await db.insert(verifiedSolutions).values(
      FICTIONAL_SOLUTIONS_SEEDS.map((s) => ({ ...s, isDemoVerified: true })),
    );
  }

  // Seed fictional sandbox commerce orders linked to seeded demo customers
  const [{ ordCount }] = await db.select({ ordCount: count() }).from(sandboxOrders);
  if (Number(ordCount) === 0) {
    const allUsers = await db.select({ id: users.id, email: users.email }).from(users);
    const idByEmail = new Map(allUsers.map((u) => [u.email.toLowerCase(), u.id]));

    await db
      .insert(sandboxOrders)
      .values([
        {
          customerId: idByEmail.get('maya.patel@shopdemo.local') ?? null,
          orderNumber: 'ORD-4821',
          productName: 'AeroSound Wireless Headphones',
          category: 'Electronics',
          amountUsd: 189.0,
          orderStatus: 'returned',
          deliveryStatus: 'returned_to_sender',
          carrier: 'DemoShip Express',
          trackingNumber: 'DSX-88210449',
          etaDate: 'Returned 2026-12-09',
          refundStatus: 'pending_bank',
          refundAmountUsd: 189.0,
          warrantyMonths: 12,
          isSandboxDemo: true,
        },
        {
          customerId: idByEmail.get('maya.patel@shopdemo.local') ?? null,
          orderNumber: 'ORD-5104',
          productName: 'CloudBrew Smart Kettle',
          category: 'Home Appliances',
          amountUsd: 94.5,
          orderStatus: 'shipped',
          deliveryStatus: 'delayed',
          carrier: 'DemoShip Ground',
          trackingNumber: 'DSG-33491820',
          etaDate: '2026-12-22 (Delayed 48h)',
          refundStatus: 'none',
          refundAmountUsd: 0,
          warrantyMonths: 12,
          isSandboxDemo: true,
        },
        {
          customerId: idByEmail.get('maya.patel@shopdemo.local') ?? null,
          orderNumber: 'ORD-5290',
          productName: 'TrailPulse Smart Watch',
          category: 'Wearables',
          amountUsd: 249.0,
          orderStatus: 'processing',
          deliveryStatus: 'pending_dispatch',
          carrier: 'DemoShip Express',
          trackingNumber: 'Pending pickup',
          etaDate: '2026-12-24',
          refundStatus: 'eligible',
          refundAmountUsd: 249.0,
          warrantyMonths: 12,
          isSandboxDemo: true,
        },
        {
          customerId: idByEmail.get('sofia.garcia@shopdemo.local') ?? null,
          orderNumber: 'ORD-4955',
          productName: 'AeroSound Wireless Headphones (Midnight)',
          category: 'Electronics',
          amountUsd: 189.0,
          orderStatus: 'delivered',
          deliveryStatus: 'delivered',
          carrier: 'DemoShip Express',
          trackingNumber: 'DSX-91004422',
          etaDate: 'Delivered 2026-12-12',
          refundStatus: 'eligible',
          refundAmountUsd: 189.0,
          warrantyMonths: 12,
          isSandboxDemo: true,
        },
        {
          customerId: idByEmail.get('liam.chen@shopdemo.local') ?? null,
          orderNumber: 'ORD-5011',
          productName: 'ErgoDesk Mechanical Keyboard',
          category: 'Accessories',
          amountUsd: 142.0,
          orderStatus: 'shipped',
          deliveryStatus: 'in_transit',
          carrier: 'DemoShip Ground',
          trackingNumber: 'DSG-55201944',
          etaDate: '2026-12-21',
          refundStatus: 'none',
          refundAmountUsd: 0,
          warrantyMonths: 12,
          isSandboxDemo: true,
        },
      ])
      .onConflictDoNothing();
  }

  phase3Seeded = true;
}

export async function listKnowledgeDocuments(userRole: string, search?: string) {
  await ensurePhase3Seeded();
  const rows = await db.select().from(knowledgeDocuments).orderBy(desc(knowledgeDocuments.updatedAt));
  return rows.filter((d) => {
    if (!canAccessDocumentScope(userRole, d.accessScope || 'customer')) return false;
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.filename.toLowerCase().includes(q) ||
        d.contentText.toLowerCase().includes(q)
      );
    }
    return true;
  });
}
