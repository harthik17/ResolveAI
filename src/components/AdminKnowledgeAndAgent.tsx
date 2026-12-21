import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  Search,
  RefreshCw,
  Trash2,
  Sliders,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { useToast } from '../context/ToastContext.tsx';
import { formatBytes, formatRelativeTime } from '../utils/resolveai-logic.ts';

interface RagDoc {
  id: number;
  title: string;
  category: string;
  filename: string;
  fileType: string;
  accessScope: string;
  indexingStatus: string;
  chunkCount: number;
  isFictionalDemo: boolean;
  sizeBytes: number;
  version: string;
  contentPreview: string;
  updatedAt: string;
}

interface SearchHit {
  chunkId: number;
  documentName: string;
  sectionTitle: string;
  pageNumber: number;
  score: number;
  bm25Score: number;
  semanticScore: number;
  content: string;
}

interface RagSettingsData {
  chunkSizeTokens: number;
  chunkOverlapTokens: number;
  highConfidenceThreshold: number;
  clarifyThreshold: number;
  llmProvider: string;
}

interface ProviderInfo {
  activeProvider: string;
  providers: Record<string, { configured: boolean; model: string }>;
}

export const AdminKnowledgePanel: React.FC = () => {
  const { pushToast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [docs, setDocs] = useState<RagDoc[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reindexingId, setReindexingId] = useState<number | null>(null);
  const [uploadCategory, setUploadCategory] = useState('Policy');
  const [uploadScope, setUploadScope] = useState('customer');
  const [uploadDemoFlag, setUploadDemoFlag] = useState(true);

  const [settings, setSettings] = useState<RagSettingsData>({
    chunkSizeTokens: 500,
    chunkOverlapTokens: 75,
    highConfidenceThreshold: 0.85,
    clarifyThreshold: 0.60,
    llmProvider: 'gemini',
  });
  const [providers, setProviders] = useState<ProviderInfo | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const loadDocsAndSettings = useCallback(async () => {
    try {
      const [docsRes, setRes] = await Promise.all([
        api.get('/rag/documents'),
        api.get('/rag/settings'),
      ]);
      setDocs(docsRes.data.documents ?? []);
      if (setRes.data.settings) setSettings(setRes.data.settings);
      if (setRes.data.providers) setProviders(setRes.data.providers);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void loadDocsAndSettings();
  }, [loadDocsAndSettings]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', uploadCategory);
    fd.append('accessScope', uploadScope);
    fd.append('isFictionalDemo', String(uploadDemoFlag));
    try {
      const res = await api.post('/rag/documents/upload', fd);
      pushToast(`Indexed "${res.data.document.title}" (${res.data.indexing.chunkCount} chunks).`, 'success');
      await loadDocsAndSettings();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleReindex = async (id: number) => {
    setReindexingId(id);
    try {
      const res = await api.post(`/rag/documents/${id}/reindex`);
      pushToast(`Reindexed (${res.data.indexing.chunkCount} chunks).`, 'success');
      await loadDocsAndSettings();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setReindexingId(null);
    }
  };

  const handleScopeChange = async (id: number, accessScope: string) => {
    try {
      await api.patch(`/rag/documents/${id}`, { accessScope });
      pushToast(`Updated access scope to ${accessScope}.`, 'success');
      await loadDocsAndSettings();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await api.delete(`/rag/documents/${id}`);
      setDocs((prev) => prev.filter((d) => d.id !== id));
      pushToast('Document and its chunks removed.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQ.trim()) return;
    setSearching(true);
    try {
      const res = await api.post('/rag/search', { query: searchQ.trim(), topK: 5 });
      setHits(res.data.chunks ?? []);
      if (!(res.data.chunks ?? []).length) {
        pushToast('No chunks exceeded the relevance threshold (insufficient evidence).', 'info');
      }
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await api.patch('/rag/settings', settings);
      setSettings(res.data.settings);
      setProviders(res.data.providers);
      pushToast('RAG chunking & confidence thresholds saved.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Upload & Provider Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold">Knowledge Base Ingestion Pipeline</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload PDF, DOCX, TXT, CSV, JSON, or Markdown. Documents are deduplicated, chunked ({settings.chunkSizeTokens} tok / {settings.chunkOverlapTokens} overlap), and indexed for hybrid search.
              </p>
            </div>
            <input
              ref={fileRef}
              type="file"
              onChange={handleUpload}
              className="hidden"
              accept=".pdf,.docx,.txt,.csv,.json,.md"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white shrink-0"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload Document
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select
              aria-label="Upload category"
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            >
              {['Policy', 'Refund', 'Returns', 'Delivery', 'Cancellation', 'Payment', 'Product', 'Account', 'Technical', 'FAQ', 'Security'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Upload access scope"
              value={uploadScope}
              onChange={(e) => setUploadScope(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            >
              <option value="public">Public (Everyone)</option>
              <option value="customer">Customer & Staff</option>
              <option value="agent">Agent & Admin Only</option>
              <option value="admin">Admin Only</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={uploadDemoFlag}
                onChange={(e) => setUploadDemoFlag(e.target.checked)}
                className="accent-blue-600"
              />
              Mark as fictional demo policy
            </label>
          </div>
        </div>

        {/* RAG Thresholds & Provider Switcher */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sliders className="h-4 w-4 text-violet-600" />
            RAG & Threshold Settings
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500">Chunk (tokens)</span>
              <input
                type="number"
                value={settings.chunkSizeTokens}
                onChange={(e) => setSettings((s) => ({ ...s, chunkSizeTokens: Number(e.target.value) }))}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Overlap</span>
              <input
                type="number"
                value={settings.chunkOverlapTokens}
                onChange={(e) => setSettings((s) => ({ ...s, chunkOverlapTokens: Number(e.target.value) }))}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Answer ≥</span>
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="0.99"
                value={settings.highConfidenceThreshold}
                onChange={(e) => setSettings((s) => ({ ...s, highConfidenceThreshold: Number(e.target.value) }))}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Clarify ≥</span>
              <input
                type="number"
                step="0.05"
                min="0.2"
                max="0.9"
                value={settings.clarifyThreshold}
                onChange={(e) => setSettings((s) => ({ ...s, clarifyThreshold: Number(e.target.value) }))}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono tabular-nums"
              />
            </label>
          </div>
          <div className="text-[11px] text-slate-500 space-y-1">
            <label className="flex items-center justify-between gap-2">
              <span>LLM Provider (env-configured)</span>
              <select
                value={settings.llmProvider}
                onChange={(e) => setSettings((s) => ({ ...s, llmProvider: e.target.value }))}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px]"
              >
                <option value="gemini">Gemini ({providers?.providers?.gemini?.configured ? 'Ready' : 'Key unset'})</option>
                <option value="openai_compatible">OpenAI-Compat ({providers?.providers?.openai_compatible?.configured ? 'Ready' : 'Unset'})</option>
                <option value="ollama">Ollama ({providers?.providers?.ollama?.configured ? 'Configured' : 'Local'})</option>
              </select>
            </label>
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 py-1.5 text-xs font-medium"
          >
            {savingSettings ? 'Saving...' : 'Save settings'}
          </button>
        </form>
      </div>

      {/* Hybrid Search Test Box */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3">
        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Test hybrid retrieval (BM25 + vector cosine + RRF reranking)..."
              aria-label="Test hybrid RAG search"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !searchQ.trim()}
            className="rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white shrink-0"
          >
            {searching ? 'Searching...' : 'Test Search'}
          </button>
        </form>
        {hits.length > 0 && (
          <div className="space-y-2 pt-1">
            {hits.map((h) => (
              <div key={h.chunkId} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {h.documentName} · {h.sectionTitle} (p.{h.pageNumber})
                  </span>
                  <span className="font-mono text-[11px] text-blue-700 dark:text-blue-400 tabular-nums">
                    hybrid {h.score.toFixed(2)} | bm25 {h.bm25Score.toFixed(2)} | sem {h.semanticScore.toFixed(2)}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 line-clamp-2">{h.content}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Document Inventory */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] divide-y divide-slate-100 dark:divide-slate-800">
        {docs.map((d) => (
          <div key={d.id} className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 text-blue-600 shrink-0" />
                <h4 className="font-semibold text-sm">{d.title}</h4>
                <span className="text-[10px] font-mono uppercase rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-slate-600 dark:text-slate-300">
                  {d.fileType}
                </span>
                <span className={`text-[10px] font-medium rounded px-1.5 py-0.5 ${
                  d.indexingStatus === 'indexed'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}>
                  {d.indexingStatus} · {d.chunkCount} chunks
                </span>
                {d.isFictionalDemo && (
                  <span className="text-[10px] text-violet-700 dark:text-violet-300">Fictional demo policy</span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {d.category} · {d.filename} · v{d.version} · {formatBytes(d.sizeBytes)} · {formatRelativeTime(d.updatedAt)}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{d.contentPreview}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                aria-label={`Access scope for ${d.title}`}
                value={d.accessScope}
                onChange={(e) => handleScopeChange(d.id, e.target.value)}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
              >
                <option value="public">public</option>
                <option value="customer">customer</option>
                <option value="agent">agent</option>
                <option value="admin">admin</option>
              </select>
              <button
                type="button"
                aria-label={`Reindex ${d.title}`}
                disabled={reindexingId === d.id}
                onClick={() => handleReindex(d.id)}
                className="p-2 text-slate-500 hover:text-blue-600 disabled:opacity-40"
              >
                <RefreshCw className={`h-4 w-4 ${reindexingId === d.id ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                aria-label={`Delete ${d.title}`}
                onClick={() => handleDelete(d.id)}
                className="p-2 text-slate-400 hover:text-rose-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

interface AgentRunRow {
  id: number;
  userName: string;
  provider: string;
  modelName: string;
  intent: string;
  category: string;
  emotion: string;
  priority: string;
  confidenceScore: number;
  routingDecision: string;
  escalationReason: string;
  safetyFlags: string[];
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  createdAt: string;
  toolCalls: Array<{ id: number; toolName: string; resultStatus: string; argsSummary: string }>;
}

export const AdminAgentRunsPanel: React.FC = () => {
  const { pushToast } = useToast();
  const [runs, setRuns] = useState<AgentRunRow[]>([]);
  const [totals, setTotals] = useState({ totalRuns: 0, promptTokens: 0, completionTokens: 0, escalatedCount: 0 });
  const [loading, setLoading] = useState(true);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/agent-runs');
      setRuns(res.data.runs ?? []);
      setTotals(res.data.totals ?? { totalRuns: 0, promptTokens: 0, completionTokens: 0, escalatedCount: 0 });
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4">
          <p className="text-xs text-slate-500">Total Agent Runs</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{totals.totalRuns}</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4">
          <p className="text-xs text-slate-500">Auto-Escalated</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-amber-600">{totals.escalatedCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4">
          <p className="text-xs text-slate-500">Prompt Tokens</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{totals.promptTokens.toLocaleString()}</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4">
          <p className="text-xs text-slate-500">Completion Tokens</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{totals.completionTokens.toLocaleString()}</p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Autonomous Agent Audit & Safety Log
          </div>
          <button
            type="button"
            onClick={loadRuns}
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Refresh
          </button>
        </div>
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading agent runs...</div>
        ) : runs.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">No autonomous agent runs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 text-left">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Intent / Category</th>
                  <th className="px-4 py-2.5 font-medium">Routing</th>
                  <th className="px-4 py-2.5 font-medium">Confidence</th>
                  <th className="px-4 py-2.5 font-medium">Tool Calls</th>
                  <th className="px-4 py-2.5 font-medium">Safety</th>
                  <th className="px-4 py-2.5 font-medium text-right">Tokens / ms</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{r.userName}</td>
                    <td className="px-4 py-3">
                      <span className="font-medium">{r.category}</span>
                      <span className="block text-slate-400">{r.intent}</span>
                    </td>
                    <td className="px-4 py-3 capitalize">
                      <span className={r.routingDecision === 'escalate' ? 'text-amber-700 dark:text-amber-400 font-semibold' : r.routingDecision === 'answer' ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400'}>
                        {r.routingDecision}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">{Math.round(r.confidenceScore * 100)}%</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {r.toolCalls.map((tc) => (
                          <span key={tc.id} className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${tc.resultStatus === 'denied' ? 'border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-300' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
                            {tc.toolName}:{tc.resultStatus}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {r.safetyFlags.length > 0 ? (
                        <span className="text-rose-600 dark:text-rose-400 font-mono text-[10px]">{r.safetyFlags.join(', ')}</span>
                      ) : (
                        <span className="text-slate-400">clean</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.promptTokens + r.completionTokens} tok · {Math.round(r.latencyMs)}ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
