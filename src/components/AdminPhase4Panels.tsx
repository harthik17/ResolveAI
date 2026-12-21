import React, { useCallback, useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  AlertTriangle,
  Bell,
  BookOpenCheck,
  Check,
  Download,
  FileDown,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
  Activity,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { useWebSocket } from '../hooks/useWebSocket.ts';
import { api, extractApiError, getAuthToken } from '../lib/api.ts';
import { formatRelativeTime } from '../utils/resolveai-logic.ts';

const EMO_COLORS = ['#2563EB', '#7C3AED', '#DC2626', '#D97706', '#059669', '#64748B', '#0891B2'];

async function downloadWithAuth(url: string, filename: string, onSuccess: () => void, onError: () => void) {
  const token = getAuthToken();
  try {
    const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(objUrl);
    onSuccess();
  } catch {
    onError();
  }
}

// ==================== 1. REAL-TIME PHASE 4 ANALYTICS PANEL ====================
interface Phase4AnalyticsData {
  customer: {
    totalCustomers: number;
    activeCustomers: number;
    returningCustomers: number;
    repeatComplaintRate: number;
    avgCsat: number;
    emotionDistribution: { name: string; value: number }[];
  };
  tickets: {
    total: number;
    open: number;
    pending: number;
    resolved: number;
    escalated: number;
    critical: number;
    fcrRate: number;
  };
  ai: {
    totalRuns: number;
    aiResolutionRate: number;
    humanEscalationRate: number;
    avgAgentLatencyMs: number;
    promptTokens: number;
    completionTokens: number;
    confidenceHistogram: { bucket: string; count: number }[];
    calibration: {
      sampleCount: number;
      brierScore: number | null;
      driftStatus: string;
    };
  };
  proactive: {
    activeIncidents: number;
    criticalIncidents: number;
    pendingKnowledgeGaps: number;
    failedJobs: number;
  };
  heatmap: { category: string; low: number; medium: number; high: number; critical: number }[];
  system: {
    uptimeSeconds: number;
    rssMb: number;
    cpuCores: number;
    totalRequests: number;
    errorRate: number;
    activeConversations: number;
  };
}

export const AdminPhase4AnalyticsPanel: React.FC = () => {
  const { theme } = useAuth();
  const { pushToast } = useToast();
  const [data, setData] = useState<Phase4AnalyticsData | null>(null);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/phase4/analytics', { params: { category } });
      setData(res.data);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [category, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useWebSocket((event) => {
    if (event === 'ticket:created' || event === 'ticket:updated' || event === 'analytics:updated') {
      void load();
    }
  });

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    border: `1px solid ${gridColor}`,
    borderRadius: '8px',
    fontSize: '12px',
  };

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-10 text-center text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
        Loading real-time Phase 4 analytics...
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="p4-cat-filter" className="text-xs font-medium text-slate-500">
            Category filter
          </label>
          <select
            id="p4-cat-filter"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
          >
            <option value="all">All categories</option>
            <option value="Payment">Payment</option>
            <option value="Refund">Refund</option>
            <option value="Delivery">Delivery</option>
            <option value="Cancellation">Cancellation</option>
            <option value="Product">Product</option>
            <option value="Technical">Technical</option>
            <option value="Account">Account</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadWithAuth(
                '/api/phase4/analytics/report.csv',
                'resolveai-phase4-analytics.csv',
                () => pushToast('Analytics CSV downloaded.', 'success'),
                () => pushToast('CSV download failed.', 'error'),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadWithAuth(
                '/api/phase4/analytics/report.pdf',
                'resolveai-phase4-report.pdf',
                () => pushToast('Executive PDF report downloaded.', 'success'),
                () => pushToast('PDF download failed.', 'error'),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-medium text-white"
          >
            <FileDown className="h-3.5 w-3.5" /> PDF Report
          </button>
        </div>
      </div>

      {/* KPI Groups */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Active customers', value: data.customer.activeCustomers },
          { label: 'Repeat rate', value: `${data.customer.repeatComplaintRate}%` },
          { label: 'FCR rate', value: `${data.tickets.fcrRate}%` },
          { label: 'AI answer rate', value: `${data.ai.aiResolutionRate}%` },
          { label: 'Active incidents', value: data.proactive.activeIncidents },
          { label: 'Pending gaps', value: data.proactive.pendingKnowledgeGaps },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4">
            <p className="text-[11px] text-slate-500">{kpi.label}</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
          <h3 className="font-display text-sm font-semibold mb-3">AI Confidence Histogram</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.ai.confidenceHistogram}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="bucket" tick={{ fill: axisColor, fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Agent Runs" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
          <h3 className="font-display text-sm font-semibold mb-3">Emotion Distribution</h3>
          <div className="h-56 flex items-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.customer.emotionDistribution}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {data.customer.emotionDistribution.map((_, idx) => (
                    <Cell key={idx} fill={EMO_COLORS[idx % EMO_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-1.5 text-xs pr-3 shrink-0">
              {data.customer.emotionDistribution.map((e, i) => (
                <div key={e.name} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: EMO_COLORS[i % EMO_COLORS.length] }} />
                  <span className="capitalize">{e.name}</span>
                  <span className="font-mono font-semibold tabular-nums">{e.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Category × Priority Heatmap Matrix */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold">Category × Priority Heatmap</h3>
          <span className="text-xs font-mono text-slate-500">
            Calibration: {data.ai.calibration.driftStatus} (Brier {data.ai.calibration.brierScore ?? 'N/A'})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="text-left px-5 py-2.5 font-medium">Category</th>
                <th className="text-center px-3 py-2.5 font-medium">Low</th>
                <th className="text-center px-3 py-2.5 font-medium">Medium</th>
                <th className="text-center px-3 py-2.5 font-medium">High</th>
                <th className="text-center px-5 py-2.5 font-medium">Critical</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {data.heatmap.map((row) => (
                <tr key={row.category}>
                  <td className="px-5 py-2.5 font-medium">{row.category}</td>
                  {(['low', 'medium', 'high', 'critical'] as const).map((sev) => {
                    const val = row[sev];
                    const cls =
                      val === 0
                        ? 'text-slate-400'
                        : sev === 'critical'
                          ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 font-semibold'
                          : sev === 'high'
                            ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 font-semibold'
                            : 'bg-blue-500/15 text-blue-700 dark:text-blue-300';
                    return (
                      <td key={sev} className={`px-3 py-2.5 text-center font-mono ${cls}`}>
                        {val}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live System Health Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
          <p className="text-slate-500">Process RSS</p>
          <p className="font-mono font-semibold mt-0.5">{data.system.rssMb} MB ({data.system.cpuCores} cores)</p>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
          <p className="text-slate-500">HTTP requests / errors</p>
          <p className="font-mono font-semibold mt-0.5">{data.system.totalRequests} ({data.system.errorRate}%)</p>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
          <p className="text-slate-500">Avg agent latency</p>
          <p className="font-mono font-semibold mt-0.5">{data.ai.avgAgentLatencyMs} ms</p>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
          <p className="text-slate-500">LLM tokens logged</p>
          <p className="font-mono font-semibold mt-0.5">{data.ai.promptTokens + data.ai.completionTokens}</p>
        </div>
      </div>
    </div>
  );
};

// ==================== 2. PROACTIVE INCIDENTS PANEL ====================
interface IncidentRow {
  id: number;
  title: string;
  category: string;
  severity: string;
  status: string;
  affectedCustomers: number;
  baselineAvg: number;
  currentCount: number;
  anomalyScore: number;
  recommendedInvestigation: string;
  notificationDraft: string;
  notificationSentAt: string | null;
  updatedAt: string;
}

export const AdminIncidentsPanel: React.FC = () => {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<IncidentRow[]>([]);
  const [scanning, setScanning] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/phase4/incidents');
      setRows(res.data.incidents ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await api.post('/phase4/incidents/scan');
      setRows(res.data.incidents ?? []);
      pushToast('Anomaly & clustering scan complete.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleStatus = async (id: number, status: string) => {
    try {
      await api.patch(`/phase4/incidents/${id}`, { status });
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      pushToast('Incident status updated.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleApproveNotify = async (id: number) => {
    try {
      const res = await api.post(`/phase4/incidents/${id}/approve-notify`);
      setRows((prev) => prev.map((r) => (r.id === id ? res.data.incident : r)));
      pushToast(`Approved & notified ${res.data.sentCount} affected customer(s).`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
        <div>
          <h3 className="font-display text-sm font-semibold">Proactive Outage & Incident Detection</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Clusters repeated complaints against rolling baselines. Bulk customer notifications require explicit admin approval and respect cooldown deduplication.
          </p>
        </div>
        <button
          type="button"
          onClick={handleScan}
          disabled={scanning}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning...' : 'Run Anomaly Scan'}
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-10 text-center text-sm text-slate-500">
          No incidents detected yet. Click Run Anomaly Scan.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {rows.map((inc) => (
            <div key={inc.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <AlertTriangle
                      className={`h-4 w-4 ${
                        inc.severity === 'critical'
                          ? 'text-rose-600'
                          : inc.severity === 'high'
                            ? 'text-amber-600'
                            : 'text-blue-600'
                      }`}
                    />
                    <span className="font-semibold text-sm">{inc.title}</span>
                    <span className="font-mono uppercase text-[11px] text-slate-500">
                      {inc.severity} · {inc.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{inc.recommendedInvestigation}</p>
                </div>
                <select
                  aria-label={`Incident status for ${inc.title}`}
                  value={inc.status}
                  onChange={(e) => handleStatus(inc.id, e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs capitalize"
                >
                  <option value="open">Open</option>
                  <option value="investigating">Investigating</option>
                  <option value="mitigated">Mitigated</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800 tabular-nums">
                <div>
                  <span className="text-slate-500">Affected customers</span>
                  <p className="font-mono font-semibold">{inc.affectedCustomers}</p>
                </div>
                <div>
                  <span className="text-slate-500">Baseline → Current</span>
                  <p className="font-mono font-semibold">
                    {Number(inc.baselineAvg ?? 0).toFixed(1)} → {inc.currentCount}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Anomaly score</span>
                  <p className="font-mono font-semibold">{Number(inc.anomalyScore ?? 0).toFixed(2)}</p>
                </div>
                <div>
                  <span className="text-slate-500">Last updated</span>
                  <p className="font-mono">{formatRelativeTime(inc.updatedAt)}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 p-3 text-xs">
                <p className="text-slate-700 dark:text-slate-300 flex-1 min-w-[200px]">
                  <strong>Draft alert:</strong> {inc.notificationDraft}
                </p>
                <button
                  type="button"
                  onClick={() => handleApproveNotify(inc.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white shrink-0"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {inc.notificationSentAt ? 'Send Follow-up' : 'Approve & Notify'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ==================== 3. KNOWLEDGE GAP DETECTION PANEL ====================
interface KnowledgeGapRow {
  id: number;
  topic: string;
  frequency: number;
  affectedCustomers: number;
  docCoverageScore: number;
  escalationRate: number;
  impactScore: number;
  status: string;
  suggestedTitle: string;
  suggestedContent: string;
  exampleQuestions: string[];
  publishedDocumentId: number | null;
}

export const AdminKnowledgeGapsPanel: React.FC = () => {
  const { pushToast } = useToast();
  const [gaps, setGaps] = useState<KnowledgeGapRow[]>([]);
  const [scanning, setScanning] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/phase4/knowledge-gaps');
      setGaps(res.data.gaps ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await api.post('/phase4/knowledge-gaps/scan');
      setGaps(res.data.gaps ?? []);
      pushToast('Knowledge gap scan complete.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleSaveEdit = async (id: number) => {
    try {
      const res = await api.patch(`/phase4/knowledge-gaps/${id}`, {
        suggestedTitle: editTitle,
        suggestedContent: editContent,
      });
      setGaps((prev) => prev.map((g) => (g.id === id ? res.data.gap : g)));
      setEditingId(null);
      pushToast('Draft article saved.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDecision = async (id: number, status: 'approved' | 'rejected') => {
    try {
      const res = await api.patch(`/phase4/knowledge-gaps/${id}`, { status });
      setGaps((prev) => prev.map((g) => (g.id === id ? res.data.gap : g)));
      pushToast(`Draft marked ${status}.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handlePublish = async (id: number) => {
    try {
      const res = await api.post(`/phase4/knowledge-gaps/${id}/publish`);
      setGaps((prev) => prev.map((g) => (g.id === id ? res.data.gap : g)));
      pushToast(`Published & indexed into Knowledge Base (${res.data.indexing.chunkCount} chunks).`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
        <div>
          <h3 className="font-display text-sm font-semibold">Knowledge Gap Detection & Review</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Surfaces low-confidence or escalated topics ranked by impact score. AI drafts are never auto-published — human admin verification is mandatory.
          </p>
        </div>
        <button
          type="button"
          onClick={handleScan}
          disabled={scanning}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning...' : 'Scan Gaps'}
        </button>
      </div>

      <div className="space-y-4">
        {gaps.map((g) => {
          const isEditing = editingId === g.id;
          return (
            <div key={g.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-sm">{g.suggestedTitle || g.topic}</h4>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Impact <strong className="font-mono text-slate-900 dark:text-white">{Number(g.impactScore ?? 0).toFixed(1)}</strong> ·{' '}
                    Freq: {g.frequency} · Users: {g.affectedCustomers} · Coverage: {Math.round(Number(g.docCoverageScore ?? 0) * 100)}% · Escalation: {Math.round(Number(g.escalationRate ?? 0) * 100)}%
                  </p>
                </div>
                <span className="font-mono text-[11px] uppercase text-violet-600 dark:text-violet-400">
                  {g.status}
                  {g.publishedDocumentId ? ` (Doc #${g.publishedDocumentId})` : ''}
                </span>
              </div>

              {isEditing ? (
                <div className="space-y-2">
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    aria-label="Edit draft title"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                  <textarea
                    rows={4}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    aria-label="Edit draft policy content"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(g.id)}
                      className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Save draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed bg-slate-50 dark:bg-slate-900/60 rounded-lg p-3">
                  {g.suggestedContent}
                </p>
              )}

              {g.status !== 'published' && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(g.id);
                      setEditTitle(g.suggestedTitle || g.topic);
                      setEditContent(g.suggestedContent);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
                  >
                    Edit Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecision(g.id, 'approved')}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    <Check className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecision(g.id, 'rejected')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" /> Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePublish(g.id)}
                    disabled={g.status === 'rejected'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <BookOpenCheck className="h-3.5 w-3.5" />
                    Publish & Reindex to KB
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ==================== 4. CONTINUOUS LEARNING & MLOPS JOBS PANEL ====================
interface FeedbackRecordRow {
  id: number;
  sourceType: string;
  textMasked: string;
  category: string;
  rating: number | null;
  qualityPassed: boolean;
  verifiedForTraining: boolean;
  datasetVersion: string;
}

interface BackgroundJobRow {
  id: number;
  jobType: string;
  status: string;
  attempts: number;
  resultSummary: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export const AdminLearningOpsPanel: React.FC = () => {
  const { pushToast } = useToast();
  const [records, setRecords] = useState<FeedbackRecordRow[]>([]);
  const [jobs, setJobs] = useState<BackgroundJobRow[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [runningJob, setRunningJob] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [fbRes, jbRes] = await Promise.all([
        api.get('/phase4/feedback-dataset'),
        api.get('/phase4/jobs'),
      ]);
      setRecords(fbRes.data.records ?? []);
      setJobs(jbRes.data.jobs ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.post('/phase4/feedback-dataset/sync');
      setRecords(res.data.records ?? []);
      await load();
      pushToast('Feedback synced with PII masking & deduplication.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleVerify = async (row: FeedbackRecordRow) => {
    try {
      const res = await api.patch(`/phase4/feedback-dataset/${row.id}/verify`, {
        verifiedForTraining: !row.verifiedForTraining,
      });
      setRecords((prev) => prev.map((r) => (r.id === row.id ? res.data.record : r)));
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleRunJob = async (jobType: string) => {
    setRunningJob(jobType);
    try {
      await api.post('/phase4/jobs/enqueue', { jobType });
      await load();
      pushToast(`Job "${jobType}" completed.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setRunningJob(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Feedback Dataset Curation */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold">Continuous Learning Feedback Dataset</h3>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span>Automatic PII masking & SHA-256 deduplication. Verified rows export to</span>
              <code className="font-mono text-[11px]">notebooks/08_phase4_feedback_retraining.ipynb</code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sync Feedback
            </button>
            <button
              type="button"
              onClick={() =>
                downloadWithAuth(
                  '/api/phase4/feedback-dataset/export',
                  'resolveai-verified-feedback-v1.csv',
                  () => pushToast('Verified retraining CSV downloaded.', 'success'),
                  () => pushToast('Export failed.', 'error'),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Export Verified CSV
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="text-left px-5 py-2.5 font-medium">Verify</th>
                <th className="text-left px-3 py-2.5 font-medium">Source</th>
                <th className="text-left px-3 py-2.5 font-medium">Category</th>
                <th className="text-left px-3 py-2.5 font-medium">Sanitized Text</th>
                <th className="text-right px-5 py-2.5 font-medium">Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {records.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-slate-500">
                    Click Sync Feedback to pull customer ratings & comments through the PII sanitizer.
                  </td>
                </tr>
              ) : (
                records.slice(0, 20).map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-2.5">
                      <input
                        type="checkbox"
                        checked={r.verifiedForTraining}
                        onChange={() => handleToggleVerify(r)}
                        aria-label={`Verify record ${r.id} for retraining`}
                        className="h-4 w-4 accent-blue-600"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-500">{r.sourceType}</td>
                    <td className="px-3 py-2.5">{r.category}</td>
                    <td className="px-3 py-2.5 max-w-md truncate">{r.textMasked}</td>
                    <td className="px-5 py-2.5 text-right font-mono">{r.rating ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Background Job Runner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-blue-600" />
              Background Task Queue (DB-Backed + Celery/Redis Mirror)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Run async scans and evaluations live. Prometheus metrics endpoint exposed at <code className="font-mono">/metrics</code>.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['incident_scan', 'knowledge_gap_scan', 'feedback_sync', 'model_eval'] as const).map((jt) => (
              <button
                key={jt}
                type="button"
                disabled={runningJob !== null}
                onClick={() => handleRunJob(jt)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Play className="h-3 w-3" />
                {jt.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="text-left px-5 py-2.5 font-medium">Job</th>
                <th className="text-left px-3 py-2.5 font-medium">Status</th>
                <th className="text-left px-3 py-2.5 font-medium">Summary</th>
                <th className="text-right px-3 py-2.5 font-medium">Duration</th>
                <th className="text-right px-5 py-2.5 font-medium">Ran</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {jobs.slice(0, 12).map((j) => {
                const durMs =
                  j.startedAt && j.completedAt
                    ? Math.max(0, new Date(j.completedAt).getTime() - new Date(j.startedAt).getTime())
                    : null;
                return (
                  <tr key={j.id}>
                    <td className="px-5 py-2.5 font-mono">{j.jobType}</td>
                    <td className="px-3 py-2.5 capitalize">{j.status}</td>
                    <td className="px-3 py-2.5 max-w-md truncate text-slate-600 dark:text-slate-300">
                      {j.resultSummary || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{durMs !== null ? `${durMs} ms` : '—'}</td>
                    <td className="px-5 py-2.5 text-right text-slate-500">{formatRelativeTime(j.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
