import { GoogleGenAI } from '@google/genai';
import { estimateTokens } from '../src/utils/rag-logic.ts';

export type LLMProviderName = 'gemini' | 'openai_compatible' | 'ollama';

export interface LLMGenerateOptions {
  providerOverride?: string;
  systemInstruction: string;
  userPrompt: string;
  onToken?: (delta: string) => void;
}

export interface LLMGenerateResult {
  text: string;
  provider: string;
  modelName: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  isLiveModel: boolean;
  errorNotice?: string;
}

export function resolveActiveProvider(override?: string): LLMProviderName {
  const candidate = (override || process.env['LLM_PROVIDER'] || 'gemini').toLowerCase().trim();
  if (candidate === 'openai_compatible' || candidate === 'openai') return 'openai_compatible';
  if (candidate === 'ollama') return 'ollama';
  return 'gemini';
}

export function getProviderAvailability() {
  const active = resolveActiveProvider();
  return {
    activeProvider: active,
    providers: {
      gemini: {
        configured: Boolean(process.env['GEMINI_API_KEY']?.trim()),
        model: process.env['GEMINI_MODEL']?.trim() || 'gemini-helium',
      },
      openai_compatible: {
        configured: Boolean(process.env['OPENAI_API_KEY']?.trim() && process.env['OPENAI_API_BASE']?.trim()),
        model: process.env['OPENAI_MODEL']?.trim() || 'gpt-4o-mini',
        baseUrlConfigured: Boolean(process.env['OPENAI_API_BASE']?.trim()),
      },
      ollama: {
        configured: Boolean(process.env['OLLAMA_BASE_URL']?.trim()),
        model: process.env['OLLAMA_MODEL']?.trim() || 'llama3.2:3b',
      },
    },
  };
}

/**
 * Generates a grounded support response through the configured LLM provider.
 * Never fabricates synthetic LLM outputs when an API key or server is missing.
 */
export async function generateWithConfiguredLLM(opts: LLMGenerateOptions): Promise<LLMGenerateResult> {
  const provider = resolveActiveProvider(opts.providerOverride);
  const start = Date.now();
  const promptTokens = estimateTokens(`${opts.systemInstruction}\n${opts.userPrompt}`);

  if (provider === 'gemini') {
    const apiKey = process.env['GEMINI_API_KEY']?.trim();
    const modelName = process.env['GEMINI_MODEL']?.trim() || 'gemini-helium';
    if (!apiKey) {
      return {
        text: '',
        provider: 'gemini',
        modelName,
        promptTokens,
        completionTokens: 0,
        latencyMs: Date.now() - start,
        isLiveModel: false,
        errorNotice: 'GEMINI_API_KEY is not configured on the server. Returning grounded policy evidence only.',
      };
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      if (opts.onToken) {
        const stream = await ai.interactions.create({
          model: modelName,
          system_instruction: opts.systemInstruction,
          input: opts.userPrompt,
          stream: true,
          store: false,
          generation_config: { thinking_level: 'low' },
        });
        let fullText = '';
        for await (const event of stream) {
          if (
            event.event_type === 'step.delta' &&
            event.delta?.type === 'text' &&
            typeof event.delta.text === 'string'
          ) {
            fullText += event.delta.text;
            opts.onToken(event.delta.text);
          }
        }
        return {
          text: fullText.trim(),
          provider: 'gemini',
          modelName,
          promptTokens,
          completionTokens: estimateTokens(fullText),
          latencyMs: Date.now() - start,
          isLiveModel: true,
        };
      } else {
        const interaction = await ai.interactions.create({
          model: modelName,
          system_instruction: opts.systemInstruction,
          input: opts.userPrompt,
          store: false,
          generation_config: { thinking_level: 'low' },
        });
        const text = (interaction.output_text || '').trim();
        return {
          text,
          provider: 'gemini',
          modelName,
          promptTokens,
          completionTokens: estimateTokens(text),
          latencyMs: Date.now() - start,
          isLiveModel: true,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini request failed.';
      return {
        text: '',
        provider: 'gemini',
        modelName,
        promptTokens,
        completionTokens: 0,
        latencyMs: Date.now() - start,
        isLiveModel: false,
        errorNotice: `Live Gemini call could not complete (${msg.slice(0, 120)}). Showing grounded policy evidence only.`,
      };
    }
  }

  if (provider === 'openai_compatible') {
    const apiBase = (process.env['OPENAI_API_BASE'] || '').replace(/\/+$/, '');
    const apiKey = process.env['OPENAI_API_KEY'] || '';
    const modelName = process.env['OPENAI_MODEL'] || 'gpt-4o-mini';
    if (!apiBase || !apiKey) {
      return {
        text: '',
        provider: 'openai_compatible',
        modelName,
        promptTokens,
        completionTokens: 0,
        latencyMs: Date.now() - start,
        isLiveModel: false,
        errorNotice: 'OPENAI_API_BASE or OPENAI_API_KEY is not configured. Showing grounded policy evidence only.',
      };
    }
    try {
      const resp = await fetch(`${apiBase}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: opts.systemInstruction },
            { role: 'user', content: opts.userPrompt },
          ],
          stream: false,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = (data.choices?.[0]?.message?.content || '').trim();
      if (opts.onToken && text) opts.onToken(text);
      return {
        text,
        provider: 'openai_compatible',
        modelName,
        promptTokens: data.usage?.prompt_tokens ?? promptTokens,
        completionTokens: data.usage?.completion_tokens ?? estimateTokens(text),
        latencyMs: Date.now() - start,
        isLiveModel: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OpenAI-compatible request failed.';
      return {
        text: '',
        provider: 'openai_compatible',
        modelName,
        promptTokens,
        completionTokens: 0,
        latencyMs: Date.now() - start,
        isLiveModel: false,
        errorNotice: `OpenAI-compatible provider unavailable (${msg.slice(0, 120)}). Showing grounded policy evidence only.`,
      };
    }
  }

  // Ollama local model
  const ollamaUrl = (process.env['OLLAMA_BASE_URL'] || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const ollamaModel = process.env['OLLAMA_MODEL'] || 'llama3.2:3b';
  try {
    const resp = await fetch(`${ollamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel,
        system: opts.systemInstruction,
        prompt: opts.userPrompt,
        stream: false,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { response?: string };
    const text = (data.response || '').trim();
    if (opts.onToken && text) opts.onToken(text);
    return {
      text,
      provider: 'ollama',
      modelName: ollamaModel,
      promptTokens,
      completionTokens: estimateTokens(text),
      latencyMs: Date.now() - start,
      isLiveModel: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ollama request failed.';
    return {
      text: '',
      provider: 'ollama',
      modelName: ollamaModel,
      promptTokens,
      completionTokens: 0,
      latencyMs: Date.now() - start,
      isLiveModel: false,
      errorNotice: `Local Ollama server unreachable (${msg.slice(0, 120)}). Showing grounded policy evidence only.`,
    };
  }
}
