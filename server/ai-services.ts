import { desc, ilike, or } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { knowledgeDocuments } from '../src/db/schema.ts';
import {
  classifyDemoMessage,
  type CustomerEmotion,
  type TicketCategory,
  type TicketPriority,
} from '../src/utils/resolveai-logic.ts';

/**
 * Modular Phase 1 AI Service Interfaces.
 * Real ML/LLM implementations will replace these demonstration stubs in Phases 2–4.
 * All outputs are explicitly tagged `isDemoPlaceholder: true`.
 */

export interface ClassificationResult {
  category: TicketCategory;
  confidence: number;
  isDemoPlaceholder: true;
  label: string;
}

export interface EmotionResult {
  emotion: CustomerEmotion;
  confidence: number;
  isDemoPlaceholder: true;
  label: string;
}

export interface PriorityResult {
  priority: TicketPriority;
  confidence: number;
  isDemoPlaceholder: true;
  label: string;
}

export interface ResolutionPredictionResult {
  estimatedHours: number;
  suggestedResolution: string;
  isDemoPlaceholder: true;
}

export interface SatisfactionPredictionResult {
  predictedScore: number;
  riskLevel: 'low' | 'moderate' | 'high';
  isDemoPlaceholder: true;
}

export interface RAGSnippet {
  documentId: number;
  title: string;
  category: string;
  excerpt: string;
  isDemoPlaceholder: true;
}

export interface LLMGenerationResult {
  reply: string;
  category: TicketCategory;
  emotion: CustomerEmotion;
  priority: TicketPriority;
  sources: RAGSnippet[];
  suggestedActions: string[];
  isDemoPlaceholder: true;
  phaseNote: string;
}

export class ComplaintClassifierService {
  classify(text: string): ClassificationResult {
    const res = classifyDemoMessage(text);
    return {
      category: res.category,
      confidence: 0.0,
      isDemoPlaceholder: true,
      label: 'Phase 1 keyword stub (non-ML)',
    };
  }
}

export class EmotionDetectionService {
  detect(text: string): EmotionResult {
    const res = classifyDemoMessage(text);
    return {
      emotion: res.emotion,
      confidence: 0.0,
      isDemoPlaceholder: true,
      label: 'Phase 1 keyword stub (non-ML)',
    };
  }
}

export class PriorityPredictionService {
  predict(text: string): PriorityResult {
    const res = classifyDemoMessage(text);
    return {
      priority: res.priority,
      confidence: 0.0,
      isDemoPlaceholder: true,
      label: 'Phase 1 rule stub (non-ML)',
    };
  }
}

export class ResolutionPredictionService {
  predict(category: string, priority: string): ResolutionPredictionResult {
    const baseHours: Record<string, number> = {
      critical: 2,
      high: 6,
      medium: 18,
      low: 36,
    };
    const res = classifyDemoMessage(category);
    return {
      estimatedHours: baseHours[priority] ?? 24,
      suggestedResolution: res.suggestedAction,
      isDemoPlaceholder: true,
    };
  }
}

export class SatisfactionPredictionService {
  predict(emotion: string): SatisfactionPredictionResult {
    if (emotion === 'angry') return { predictedScore: 2.1, riskLevel: 'high', isDemoPlaceholder: true };
    if (emotion === 'frustrated') return { predictedScore: 3.1, riskLevel: 'moderate', isDemoPlaceholder: true };
    if (emotion === 'satisfied') return { predictedScore: 4.8, riskLevel: 'low', isDemoPlaceholder: true };
    return { predictedScore: 4.0, riskLevel: 'low', isDemoPlaceholder: true };
  }
}

export class RAGRetrievalService {
  async retrieve(query: string, limit = 2): Promise<RAGSnippet[]> {
    const keywords = query
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 3)
      .slice(0, 3);

    try {
      const docs = keywords.length
        ? await db
            .select({
              id: knowledgeDocuments.id,
              title: knowledgeDocuments.title,
              category: knowledgeDocuments.category,
              contentPreview: knowledgeDocuments.contentPreview,
            })
            .from(knowledgeDocuments)
            .where(
              or(
                ...keywords.map((kw) => ilike(knowledgeDocuments.title, `%${kw}%`)),
                ...keywords.map((kw) => ilike(knowledgeDocuments.contentText, `%${kw}%`)),
              ),
            )
            .orderBy(desc(knowledgeDocuments.updatedAt))
            .limit(limit)
        : await db
            .select({
              id: knowledgeDocuments.id,
              title: knowledgeDocuments.title,
              category: knowledgeDocuments.category,
              contentPreview: knowledgeDocuments.contentPreview,
            })
            .from(knowledgeDocuments)
            .orderBy(desc(knowledgeDocuments.updatedAt))
            .limit(limit);

      return docs.map((d) => ({
        documentId: d.id,
        title: d.title,
        category: d.category,
        excerpt: d.contentPreview,
        isDemoPlaceholder: true,
      }));
    } catch {
      return [];
    }
  }
}

export class LLMGenerationService {
  private classifier = new ComplaintClassifierService();
  private emotion = new EmotionDetectionService();
  private priority = new PriorityPredictionService();
  private rag = new RAGRetrievalService();

  async generateDemoReply(userMessage: string, language = 'en'): Promise<LLMGenerationResult> {
    const cls = this.classifier.classify(userMessage);
    const emo = this.emotion.detect(userMessage);
    const pri = this.priority.predict(userMessage);
    const sources = await this.rag.retrieve(userMessage, 2);
    const detail = classifyDemoMessage(userMessage);

    const langPrefix: Record<string, string> = {
      en: '',
      es: '[Idioma: Español · Demo Fase 1] ',
      fr: '[Langue : Français · Démo Phase 1] ',
      de: '[Sprache: Deutsch · Phase-1-Demo] ',
      hi: '[भाषा: हिन्दी · चरण 1 डेमो] ',
    };

    const prefix = langPrefix[language] ?? '';
    const refLine = sources.length
      ? `Related policy document found: "${sources[0].title}" (${sources[0].category}).`
      : 'No direct policy match found in the starter knowledge base.';

    const reply = `${prefix}Thank you for reaching out. In Phase 1, this reply is generated by a demonstration response module (not a live AI model).\n\n` +
      `• Detected topic (demo rule): ${cls.category}\n` +
      `• Suggested priority (demo rule): ${pri.priority.toUpperCase()}\n` +
      `• Next step: ${detail.suggestedAction}\n` +
      `• ${refLine}\n\n` +
      `If you need immediate help from our team, use "Connect to Human Agent" above or open a tracked complaint ticket with your order number.`;

    return {
      reply,
      category: cls.category,
      emotion: emo.emotion,
      priority: pri.priority,
      sources,
      suggestedActions: [
        'Create support ticket',
        'Connect to human agent',
        'Attach order receipt',
      ],
      isDemoPlaceholder: true,
      phaseNote: 'Phase 1 demonstration response — live LLM and RAG pipeline will be connected in Phase 2.',
    };
  }
}

export class CustomerMemoryService {
  readonly status = 'phase_1_storage_ready';
}

export class VoiceRecognitionService {
  readonly status = 'browser_web_speech_fallback_phase_1';
}

export class AutonomousAgentService {
  readonly status = 'phase_1_interface_stub';
}

export const aiServices = {
  classifier: new ComplaintClassifierService(),
  emotion: new EmotionDetectionService(),
  priority: new PriorityPredictionService(),
  resolution: new ResolutionPredictionService(),
  satisfaction: new SatisfactionPredictionService(),
  rag: new RAGRetrievalService(),
  llm: new LLMGenerationService(),
  memory: new CustomerMemoryService(),
  voice: new VoiceRecognitionService(),
  autonomous: new AutonomousAgentService(),
};
