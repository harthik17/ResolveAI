import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  MessageSquare,
  CheckCircle2,
  UserPlus,
  Send,
  AlertTriangle,
  Sparkles,
  ShieldAlert,
  ThumbsUp,
  ThumbsDown,
  Activity,
  Plus,
} from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { AgentHandoverPanel } from '../../components/AgentHandoverPanel.tsx';
import { AgentPhase4Extras } from '../../components/AgentPhase4Extras.tsx';
import {
  CardSkeleton,
  emotionTextClass,
  priorityTextClass,
  statusTextClass,
} from '../../components/Skeleton.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { useWebSocket } from '../../hooks/useWebSocket.ts';
import { api, extractApiError } from '../../lib/api.ts';
import type {
  EmotionEventItem,
  MLAnalysisResult,
  ResolutionSimulationItem,
  TeamAgent,
  TicketHistoryItem,
  TicketItem,
} from '../../types.ts';
import { formatRelativeTime, formatStatusLabel, TICKET_PRIORITIES } from '../../utils/resolveai-logic.ts';

interface AgentDashboardData {
  agent: TeamAgent | null;
  teamAgents: TeamAgent[];
  stats: {
    assignedCount: number;
    unassignedCount: number;
    criticalCount: number;
    resolvedCount: number;
    avgRating: number;
    avgResponseMinutes: number;
  };
}

interface AIRecommendation {
  isDemoPlaceholder: boolean;
  estimatedResolutionHours: number;
  suggestedAction: string;
  satisfactionForecast: number;
  satisfactionRisk: string;
  relatedDocs: { documentId: number; title: string; category: string; excerpt: string }[];
}

interface CustomerMemoryEntry {
  id: number;
  memoryKey: string;
  memoryValue: string;
}

export const AgentPortal: React.FC = () => {
  const { pushToast } = useToast();

  const [dash, setDash] = useState<AgentDashboardData | null>(null);
  const [scope, setScope] = useState<'mine' | 'unassigned' | 'critical' | 'all'>('all');
  const [search, setSearch] = useState('');
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<TicketItem | null>(null);
  const [history, setHistory] = useState<TicketHistoryItem[]>([]);
  const [aiRec, setAiRec] = useState<AIRecommendation | null>(null);
  const [memories, setMemories] = useState<CustomerMemoryEntry[]>([]);
  const [customerPastCount, setCustomerPastCount] = useState(0);

  const [internalNote, setInternalNote] = useState('');
  const [attemptedSolutions, setAttemptedSolutions] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [transferAgentId, setTransferAgentId] = useState('');

  // Phase 2 ML Intelligence & Simulator state
  const [mlAnalysis, setMlAnalysis] = useState<MLAnalysisResult | null>(null);
  const [mlLoading, setMlLoading] = useState(false);
  const [emotionTimeline, setEmotionTimeline] = useState<EmotionEventItem[]>([]);
  const [simulations, setSimulations] = useState<ResolutionSimulationItem[]>([]);
  const [customCandidate, setCustomCandidate] = useState('');
  const [simLoading, setSimLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await api.get('/agent/dashboard');
      setDash(res.data);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/tickets', {
        params: {
          scope: scope === 'all' ? undefined : scope,
          search: search || undefined,
        },
      });
      setTickets(res.data.tickets ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [scope, search, pushToast]);

  const loadTicketDetail = useCallback(
    async (id: number) => {
      setSelectedId(id);
      try {
        const res = await api.get(`/tickets/${id}`);
        const t = res.data.ticket as TicketItem;
        setDetail(t);
        setHistory(res.data.history ?? []);
        setAiRec(res.data.aiRecommendation ?? null);
        setMemories(res.data.customerMemory ?? []);
        setAttemptedSolutions(t.attemptedSolutions ?? '');
        setResolutionSummary(t.resolutionSummary ?? '');
        setTransferAgentId(t.assignedAgentId ? String(t.assignedAgentId) : '');
        setMlAnalysis(null);

        if (t.customerId) {
          api
            .get(`/agent/customers/${t.customerId}`)
            .then((cRes) => setCustomerPastCount((cRes.data.pastTickets ?? []).length))
            .catch(() => {});
        }
        api
          .get(`/ai/tickets/${id}/history`)
          .then((hRes) => {
            setEmotionTimeline(hRes.data.emotions ?? []);
            setSimulations(hRes.data.simulations ?? []);
          })
          .catch(() => {
            setEmotionTimeline([]);
            setSimulations([]);
          });
      } catch (err) {
        pushToast(extractApiError(err), 'error');
      }
    },
    [pushToast],
  );

  useWebSocket((event) => {
    if (event === 'ticket:created' || event === 'ticket:updated') {
      void loadDashboard();
      void loadQueue();
    }
  });

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (!loading && selectedId === null && tickets.length > 0) {
      void loadTicketDetail(tickets[0].id);
    }
  }, [loading, selectedId, tickets, loadTicketDetail]);

  const handleAvailabilityChange = async (status: string) => {
    try {
      await api.patch('/agent/availability', { status });
      pushToast(`Availability updated to ${status}.`, 'success');
      await loadDashboard();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handlePriorityChange = async (priority: string) => {
    if (!detail) return;
    try {
      await api.patch(`/tickets/${detail.id}`, { priority });
      pushToast(`Priority updated to ${priority}.`, 'success');
      await loadQueue();
      await loadTicketDetail(detail.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleAssignOrTransfer = async () => {
    if (!detail || !transferAgentId) return;
    try {
      await api.post(`/tickets/${detail.id}/assign`, {
        agentId: Number(transferAgentId),
        reason: detail.assignedAgentId ? 'Transferred from agent workbench' : 'Claimed from queue',
      });
      pushToast('Ticket assignment updated.', 'success');
      await loadDashboard();
      await loadQueue();
      await loadTicketDetail(detail.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !internalNote.trim()) return;
    try {
      await api.post(`/tickets/${detail.id}/notes`, {
        note: internalNote.trim(),
        isInternal: true,
      });
      setInternalNote('');
      pushToast('Internal note saved.', 'success');
      await loadTicketDetail(detail.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleSaveAttempts = async () => {
    if (!detail) return;
    try {
      await api.patch(`/tickets/${detail.id}`, { attemptedSolutions });
      pushToast('Attempted solutions saved.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleResolve = async () => {
    if (!detail) return;
    try {
      await api.patch(`/tickets/${detail.id}`, {
        status: 'resolved',
        resolutionSummary: resolutionSummary.trim() || 'Resolved by support agent.',
        note: resolutionSummary.trim() || 'Marked as resolved.',
      });
      pushToast(`Ticket ${detail.ticketCode} resolved.`, 'success');
      await loadDashboard();
      await loadQueue();
      await loadTicketDetail(detail.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleRunMLAnalysis = async () => {
    if (!detail) return;
    setMlLoading(true);
    try {
      const res = await api.post('/ai/analyze', {
        ticketId: detail.id,
        applyToTicket: true,
      });
      const data = res.data as MLAnalysisResult;
      setMlAnalysis(data);
      setEmotionTimeline(data.emotionTimeline ?? []);
      setSimulations(data.resolution?.evaluations ?? []);
      pushToast(
        data.priority.ruleOverrideApplied
          ? `ML analysis complete — ${data.priority.priority} rule override applied.`
          : 'Phase 2 ML analysis complete (pre-training fallback).',
        'success',
      );
      await loadQueue();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setMlLoading(false);
    }
  };

  const handleSimulateCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !customCandidate.trim()) return;
    setSimLoading(true);
    try {
      const res = await api.post('/ai/resolution', {
        ticketId: detail.id,
        complaintText: `${detail.subject}. ${detail.description}`,
        category: mlAnalysis?.classification.category ?? detail.category,
        emotion: mlAnalysis?.emotion.emotion ?? detail.customerEmotion,
        attemptedSolutions,
        failedAttempts: attemptedSolutions.trim() ? 1 : 0,
        candidates: [
          customCandidate.trim(),
          'Verify records and escalate to specialist for manual confirmation',
        ],
      });
      const newEvals = (res.data.evaluations ?? []) as ResolutionSimulationItem[];
      setSimulations((prev) => [...newEvals, ...prev].slice(0, 8));
      setCustomCandidate('');
      pushToast('Resolution simulation completed.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSimLoading(false);
    }
  };

  const handleRecordOutcome = async (simId: number | null, worked: boolean) => {
    if (!simId) return;
    try {
      await api.post(`/ai/simulations/${simId}/outcome`, { actualOutcome: worked });
      setSimulations((prev) =>
        prev.map((s) => (s.id === simId ? { ...s, actualOutcome: worked } : s)),
      );
      pushToast(
        worked ? 'Recorded as resolved — saved for Model 4 retraining.' : 'Recorded as failed — saved for Model 4 retraining.',
        'success',
      );
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  return (
    <PortalLayout pageTitle="Support Workbench" pageSection="Agent Portal">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-6 space-y-6">
        {/* Top Metrics + Availability */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">Assigned to me</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dash?.stats.assignedCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">Unassigned queue</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                {dash?.stats.unassignedCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">Critical open</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {dash?.stats.criticalCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">Resolved / Rating</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dash?.stats.resolvedCount ?? 0}{' '}
                <span className="text-sm font-normal text-slate-500">
                  · {(dash?.stats.avgRating ?? 0).toFixed(1)}★
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 py-3 shrink-0">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Availability status</p>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Avg response {(dash?.stats.avgResponseMinutes ?? 0).toFixed(1)} min
              </p>
            </div>
            <select
              aria-label="Agent availability status"
              value={dash?.agent?.availabilityStatus ?? 'online'}
              onChange={(e) => handleAvailabilityChange(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium capitalize"
            >
              <option value="online">Online</option>
              <option value="busy">Busy</option>
              <option value="away">Away</option>
              <option value="offline">Offline</option>
            </select>
          </div>
        </div>

        {/* Main 3-Pane Workbench */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Queue Pane */}
          <section className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
            <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-xs">
                {(
                  [
                    ['all', 'All'],
                    ['mine', 'Mine'],
                    ['unassigned', 'Unassigned'],
                    ['critical', 'Critical'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setScope(key)}
                    className={`flex-1 py-1.5 font-medium rounded-md transition-colors whitespace-nowrap ${
                      scope === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search queue..."
                  aria-label="Search ticket queue"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <div className="max-h-[620px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <div className="p-4">
                  <CardSkeleton lines={4} />
                </div>
              ) : tickets.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No tickets in this queue.</p>
              ) : (
                tickets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => loadTicketDetail(t.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      selectedId === t.id
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold truncate">{t.subject}</p>
                      <span className={`text-xs shrink-0 ${priorityTextClass(t.priority)}`}>
                        {formatStatusLabel(t.priority)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                      <span className="font-mono">{t.ticketCode}</span> · {t.customerName} · {t.category}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className={statusTextClass(t.status)}>{formatStatusLabel(t.status)}</span> ·{' '}
                      <span className={emotionTextClass(t.customerEmotion)}>
                        Emotion: {formatStatusLabel(t.customerEmotion)}
                      </span>{' '}
                      · {formatRelativeTime(t.updatedAt)}
                    </p>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Ticket Detail & Actions Pane */}
          <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
            {!detail ? (
              <div className="py-20 text-center text-sm text-slate-500 dark:text-slate-400">
                Select a ticket from the queue to triage, assign, add internal notes, or resolve.
              </div>
            ) : (
              <div className="space-y-5">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {detail.ticketCode}
                        {detail.orderNumber ? ` · Order ${detail.orderNumber}` : ''} · {detail.category}
                      </p>
                      <h2 className="mt-1 font-display text-lg font-semibold">{detail.subject}</h2>
                    </div>
                    {detail.conversationId && (
                      <Link
                        to={`/agent/chat?id=${detail.conversationId}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 dark:border-blue-800 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Open live chat
                      </Link>
                    )}
                  </div>
                  <p className="mt-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {detail.description}
                  </p>
                </div>

                {/* Controls: Priority & Assignment/Transfer */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ag-priority" className="block text-xs font-medium text-slate-500 mb-1">
                      Priority
                    </label>
                    <select
                      id="ag-priority"
                      value={detail.priority}
                      onChange={(e) => handlePriorityChange(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm capitalize"
                    >
                      {TICKET_PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ag-assign" className="block text-xs font-medium text-slate-500 mb-1">
                      Assign / Transfer agent
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        id="ag-assign"
                        value={transferAgentId}
                        onChange={(e) => setTransferAgentId(e.target.value)}
                        className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-sm"
                      >
                        <option value="">Unassigned</option>
                        {dash?.teamAgents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.fullName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAssignOrTransfer}
                        aria-label="Apply agent assignment"
                        className="rounded-lg bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 px-3 py-2 text-white"
                      >
                        <UserPlus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Previous Attempted Solutions */}
                <div>
                  <label htmlFor="ag-attempts" className="block text-xs font-medium text-slate-500 mb-1">
                    Previous attempted solutions
                  </label>
                  <textarea
                    id="ag-attempts"
                    rows={2}
                    value={attemptedSolutions}
                    onChange={(e) => setAttemptedSolutions(e.target.value)}
                    placeholder="Record steps already tried with this customer..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleSaveAttempts}
                    className="mt-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Save attempted solutions
                  </button>
                </div>

                {/* Resolution Box */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-2.5">
                  <label htmlFor="ag-resolution" className="block text-xs font-semibold">
                    Resolution summary
                  </label>
                  <textarea
                    id="ag-resolution"
                    rows={2}
                    value={resolutionSummary}
                    onChange={(e) => setResolutionSummary(e.target.value)}
                    placeholder="Summarize how the complaint was resolved..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleResolve}
                    disabled={detail.status === 'resolved'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {detail.status === 'resolved' ? 'Resolved' : 'Mark as resolved'}
                  </button>
                </div>

                {/* Internal Notes & History */}
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-slate-500">Internal notes & timeline</h3>
                  <form onSubmit={handleAddNote} className="flex gap-2">
                    <input
                      type="text"
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="Add internal agent-only note..."
                      aria-label="Internal note"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      aria-label="Save internal note"
                      className="rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-white"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                  <ul className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {history.map((h) => (
                      <li
                        key={h.id}
                        className={`rounded-lg px-3 py-2 text-xs ${
                          h.isInternal
                            ? 'bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/50'
                            : 'bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800'
                        }`}
                      >
                        <p className="text-slate-800 dark:text-slate-200">{h.note}</p>
                        <p className="mt-1 text-slate-500 dark:text-slate-400 tabular-nums">
                          {h.isInternal ? 'Internal note · ' : ''}
                          {h.actorName || 'System'} · {formatRelativeTime(h.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>

          {/* Customer Profile & AI Recommendation Panel */}
          <aside className="xl:col-span-3 space-y-5">
            {detail && (
              <>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-2.5">
                  <h3 className="font-display text-sm font-semibold">Customer Context</h3>
                  <p className="text-sm font-medium">{detail.customerName}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{detail.customerEmail}</p>
                  {detail.customerPhone && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{detail.customerPhone}</p>
                  )}
                  <p className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    Previous interactions: <strong className="text-slate-900 dark:text-white">{customerPastCount}</strong> tickets
                  </p>
                  {memories.length > 0 && (
                    <div className="pt-2 space-y-1.5">
                      <p className="text-xs font-medium text-slate-500">Customer memory (seeded)</p>
                      {memories.map((m) => (
                        <p key={m.id} className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="capitalize">{m.memoryKey.replace(/_/g, ' ')}:</span> {m.memoryValue}
                        </p>
                      ))}
                    </div>
                  )}
                </div>

                <AgentPhase4Extras
                  customerId={detail.customerId}
                  ticketText={`${detail.subject}. ${detail.description}`}
                />

                {/* Phase 2 ML Intelligence Panel */}
                <div className="rounded-xl border border-violet-200 dark:border-violet-900/70 bg-white dark:bg-[#0F1623] p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                        ML Intelligence
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {mlAnalysis?.isArtifactBacked
                          ? 'Trained Colab artifact active'
                          : 'Pre-training fallback — train in Colab'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRunMLAnalysis}
                      disabled={mlLoading}
                      className="rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      {mlLoading ? 'Analyzing...' : 'Run ML Analysis'}
                    </button>
                  </div>

                  <AgentHandoverPanel ticketId={detail.id} />

                  {/* Dissatisfaction Risk Alert */}
                  {mlAnalysis?.satisfaction.alertMessage && (
                    <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                      <div>
                        <p className="font-semibold">
                          Dissatisfaction Alert · {formatStatusLabel(mlAnalysis.satisfaction.dissatisfactionRisk)} risk
                        </p>
                        <p className="mt-0.5 leading-relaxed">{mlAnalysis.satisfaction.alertMessage}</p>
                      </div>
                    </div>
                  )}

                  {mlAnalysis ? (
                    <div className="space-y-3 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 p-2.5">
                          <p className="text-[11px] text-slate-500">Predicted Category</p>
                          <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {mlAnalysis.classification.category}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {Math.round(mlAnalysis.classification.confidence * 100)}% conf
                            {mlAnalysis.classification.isAmbiguous ? ' · ambiguous' : ''}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 p-2.5">
                          <p className="text-[11px] text-slate-500">Predicted Priority</p>
                          <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {mlAnalysis.priority.priority}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {Math.round(mlAnalysis.priority.confidence * 100)}% conf
                          </p>
                        </div>
                      </div>

                      {mlAnalysis.priority.ruleOverrideApplied && mlAnalysis.priority.ruleReason && (
                        <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/25 p-2.5 flex items-start gap-2 text-amber-800 dark:text-amber-200">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <p className="leading-relaxed">{mlAnalysis.priority.ruleReason}</p>
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-slate-500">CSAT Probability Forecast</span>
                          <span className="font-mono font-semibold tabular-nums">
                            {Math.round(mlAnalysis.satisfaction.satisfactionProbability * 100)}% · {mlAnalysis.satisfaction.predictedCategory}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              mlAnalysis.satisfaction.satisfactionProbability < 0.45
                                ? 'bg-rose-500'
                                : mlAnalysis.satisfaction.satisfactionProbability < 0.7
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.round(mlAnalysis.satisfaction.satisfactionProbability * 100)}%` }}
                          />
                        </div>
                      </div>

                      {/* 7-Emotion Distribution */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <p className="text-[11px] font-medium text-slate-500">
                          Emotion Distribution (Top: <span className={emotionTextClass(mlAnalysis.emotion.emotion)}>{formatStatusLabel(mlAnalysis.emotion.emotion)}</span>)
                        </p>
                        {Object.entries(mlAnalysis.emotion.distribution)
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 4)
                          .map(([emo, prob]) => (
                            <div key={emo} className="flex items-center gap-2">
                              <span className="w-16 capitalize text-slate-600 dark:text-slate-400">{emo}</span>
                              <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                                  style={{ width: `${Math.round(prob * 100)}%` }}
                                />
                              </div>
                              <span className="w-9 text-right font-mono tabular-nums text-[11px] text-slate-500">
                                {Math.round(prob * 100)}%
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  ) : aiRec ? (
                    <div className="text-xs space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <p>
                        Current emotion:{' '}
                        <span className={emotionTextClass(detail.customerEmotion)}>
                          {formatStatusLabel(detail.customerEmotion)}
                        </span>
                      </p>
                      <p className="tabular-nums">
                        Estimated ETA: <strong>{aiRec.estimatedResolutionHours}h</strong>
                      </p>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                        {aiRec.suggestedAction}
                      </p>
                    </div>
                  ) : null}

                  {/* Emotion Trajectory Timeline */}
                  {emotionTimeline.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                        <Activity className="h-3.5 w-3.5" />
                        Emotion Timeline ({emotionTimeline.length})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {emotionTimeline.slice(-6).map((ev) => (
                          <span
                            key={ev.id}
                            className={`rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 text-[11px] capitalize tabular-nums ${emotionTextClass(ev.emotion)}`}
                          >
                            {ev.emotion} · {Math.round(ev.confidence * 100)}%
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {aiRec && aiRec.relatedDocs.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                      <p className="text-[11px] font-medium text-slate-500 mb-1">Matched policy docs</p>
                      <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {aiRec.relatedDocs.map((d) => (
                          <li key={d.documentId}>• {d.title}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Interactive Model 4: AI Resolution Simulator */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold">AI Resolution Simulator</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Test candidate actions against policy guardrails and log real outcomes for Model 4 retraining.
                    </p>
                  </div>

                  <form onSubmit={handleSimulateCandidate} className="flex gap-1.5">
                    <input
                      type="text"
                      value={customCandidate}
                      onChange={(e) => setCustomCandidate(e.target.value)}
                      placeholder="Propose a resolution action..."
                      aria-label="Propose candidate resolution"
                      className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={simLoading || !customCandidate.trim()}
                      aria-label="Simulate candidate resolution"
                      className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-2.5 py-1.5 text-white shrink-0"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </form>

                  {simulations.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                      Click <strong>Run ML Analysis</strong> above or propose a custom action to compare resolution probabilities.
                    </p>
                  ) : (
                    <ul className="space-y-2.5 max-h-72 overflow-y-auto pr-0.5">
                      {simulations.slice(0, 5).map((sim, idx) => {
                        const label = sim.solution || sim.proposedSolution || 'Candidate action';
                        const pct = Math.round(sim.resolutionProbability * 100);
                        return (
                          <li
                            key={sim.id ?? idx}
                            className={`rounded-lg border p-2.5 text-xs space-y-1.5 ${
                              sim.policyAllowed
                                ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50'
                                : 'border-rose-300 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-medium text-slate-800 dark:text-slate-200 leading-snug">{label}</p>
                              <span
                                className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                                  sim.policyAllowed ? 'text-blue-600 dark:text-blue-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {sim.policyAllowed ? `${pct}%` : 'Blocked'}
                              </span>
                            </div>
                            {sim.policyAllowed ? (
                              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-blue-600 dark:bg-blue-500"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            ) : (
                              <p className="text-[11px] text-rose-700 dark:text-rose-300">{sim.policyNote}</p>
                            )}
                            {sim.id && sim.policyAllowed && (
                              <div className="flex items-center justify-between pt-1">
                                <span className="text-[10px] text-slate-500">
                                  {sim.actualOutcome === true
                                    ? 'Logged: Worked'
                                    : sim.actualOutcome === false
                                      ? 'Logged: Failed'
                                      : 'Outcome feedback:'}
                                </span>
                                {sim.actualOutcome == null && (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      aria-label="Mark solution worked"
                                      onClick={() => handleRecordOutcome(sim.id, true)}
                                      className="inline-flex items-center gap-1 rounded border border-emerald-300 dark:border-emerald-800 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                                    >
                                      <ThumbsUp className="h-2.5 w-2.5" /> Worked
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Mark solution failed"
                                      onClick={() => handleRecordOutcome(sim.id, false)}
                                      className="inline-flex items-center gap-1 rounded border border-rose-300 dark:border-rose-800 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                    >
                                      <ThumbsDown className="h-2.5 w-2.5" /> Failed
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    </PortalLayout>
  );
};
