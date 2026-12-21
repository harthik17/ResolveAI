import React, { useCallback, useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  Download,
  Plus,
  Trash2,
  UserPlus,
  FileText,
  X,
  RefreshCw,
} from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { CardSkeleton } from '../../components/Skeleton.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { api, extractApiError, getAuthToken } from '../../lib/api.ts';
import type { AIModelRegistryItem, ModelMetricRow, PredictionHistoryRow, TeamAgent } from '../../types.ts';
import { formatBytes, formatRelativeTime, formatStatusLabel } from '../../utils/resolveai-logic.ts';
import { AdminAgentRunsPanel, AdminKnowledgePanel } from '../../components/AdminKnowledgeAndAgent.tsx';
import {
  AdminIncidentsPanel,
  AdminKnowledgeGapsPanel,
  AdminLearningOpsPanel,
  AdminPhase4AnalyticsPanel,
} from '../../components/AdminPhase4Panels.tsx';

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'incidents'
  | 'gaps'
  | 'learning'
  | 'users'
  | 'agents'
  | 'roles'
  | 'knowledge'
  | 'agent-runs'
  | 'models'
  | 'logs';

interface AdminAnalytics {
  kpis: {
    totalCustomers: number;
    totalAgents: number;
    activeConversations: number;
    totalComplaints: number;
    resolvedTickets: number;
    pendingTickets: number;
    escalatedTickets: number;
    unassignedTickets: number;
    avgResponseMinutes: number;
    avgResolutionHours: number;
    avgCsat: number;
    feedbackCount: number;
  };
  categoryDistribution: { name: string; value: number }[];
  priorityDistribution: { name: string; value: number }[];
  ticketTrends: { date: string; created: number; resolved: number }[];
  agentPerformance: {
    agentId: number;
    fullName: string;
    department: string;
    status: string;
    activeTickets: number;
    resolvedTickets: number;
    avgRating: number;
    avgResponseMinutes: number;
  }[];
}

interface AdminUserRow {
  id: number;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  ticketCount: number;
  createdAt: string;
}

interface RoleRow {
  id: number;
  name: string;
  displayName: string;
  description: string;
  permissions: string[];
  userCount: number;
}

interface KnowledgeDocRow {
  id: number;
  title: string;
  category: string;
  filename: string;
  contentPreview: string;
  sizeBytes: number;
  status: string;
  version: string;
  updatedAt: string;
  uploaderName: string | null;
}

interface ModelRow {
  id: number;
  name: string;
  taskType: string;
  version: string;
  stage: string;
  accuracyNote: string;
  isActive: boolean;
  description: string;
}

interface LogRow {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  actorName: string | null;
  createdAt: string;
}

const PRIORITY_COLORS = ['#DC2626', '#D97706', '#2563EB', '#64748B'];

export const AdminPortal: React.FC = () => {
  const { theme } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [agentsList, setAgentsList] = useState<TeamAgent[]>([]);
  const [rolesList, setRolesList] = useState<RoleRow[]>([]);
  const [docs, setDocs] = useState<KnowledgeDocRow[]>([]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [phase2Models, setPhase2Models] = useState<AIModelRegistryItem[]>([]);
  const [metricsInfo, setMetricsInfo] = useState<{
    hasVerifiedMetrics: boolean;
    statusMessage: string;
    metrics: ModelMetricRow[];
    runtimeStats: { totalPredictionsLogged: number; labelledOutcomesCollected: number };
  } | null>(null);
  const [recentPredictions, setRecentPredictions] = useState<PredictionHistoryRow[]>([]);
  const [hardwareTarget, setHardwareTarget] = useState('');
  const [reloadingModels, setReloadingModels] = useState(false);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<'customer' | 'agent' | 'admin'>('agent');
  const [newUserDept, setNewUserDept] = useState('General Support');

  const [addDocOpen, setAddDocOpen] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('Refund');
  const [docText, setDocText] = useState('');

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/analytics');
      setAnalytics(res.data);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  const loadTabData = useCallback(
    async (activeTab: AdminTab) => {
      try {
        if (activeTab === 'overview') await loadAnalytics();
        else if (activeTab === 'users') {
          const res = await api.get('/admin/users');
          setUsers(res.data.users ?? []);
        } else if (activeTab === 'agents') {
          const res = await api.get('/admin/agents');
          setAgentsList(res.data.agents ?? []);
        } else if (activeTab === 'roles') {
          const res = await api.get('/admin/roles');
          setRolesList(res.data.roles ?? []);
        } else if (activeTab === 'knowledge') {
          const res = await api.get('/admin/knowledge');
          setDocs(res.data.documents ?? []);
        } else if (activeTab === 'models') {
          const [regRes, aiModelsRes, metricsRes, predsRes] = await Promise.all([
            api.get('/admin/models'),
            api.get('/ai/models'),
            api.get('/ai/metrics'),
            api.get('/ai/predictions/recent'),
          ]);
          setModels(regRes.data.models ?? []);
          setPhase2Models(aiModelsRes.data.models ?? []);
          setHardwareTarget(aiModelsRes.data.hardwareTarget ?? '');
          setMetricsInfo(metricsRes.data ?? null);
          setRecentPredictions(predsRes.data.predictions ?? []);
        } else if (activeTab === 'logs') {
          const res = await api.get('/admin/logs');
          setLogs(res.data.logs ?? []);
        }
      } catch (err) {
        pushToast(extractApiError(err), 'error');
      }
    },
    [loadAnalytics, pushToast],
  );

  useEffect(() => {
    void loadTabData(tab);
  }, [tab, loadTabData]);

  const handleExportCsv = async () => {
    const token = getAuthToken();
    try {
      const res = await fetch('/api/admin/reports/export', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'resolveai-tickets-report.csv';
      a.click();
      URL.revokeObjectURL(url);
      pushToast('CSV report downloaded.', 'success');
    } catch {
      pushToast('Unable to export CSV report.', 'error');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/admin/users', {
        fullName: newUserName,
        email: newUserEmail,
        role: newUserRole,
        department: newUserDept,
      });
      pushToast(`Created ${newUserRole} account for ${newUserEmail}.`, 'success');
      setAddUserOpen(false);
      setNewUserName('');
      setNewUserEmail('');
      await loadTabData('users');
      await loadTabData('agents');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleRoleChange = async (userId: number, role: string) => {
    try {
      await api.patch(`/admin/users/${userId}`, { role });
      pushToast('User role updated.', 'success');
      await loadTabData('users');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleAddDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/admin/knowledge', {
        title: docTitle,
        category: docCategory,
        contentText: docText,
      });
      pushToast('Knowledge base document saved.', 'success');
      setAddDocOpen(false);
      setDocTitle('');
      setDocText('');
      await loadTabData('knowledge');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDeleteDoc = async (id: number) => {
    try {
      await api.delete(`/admin/knowledge/${id}`);
      pushToast('Document deleted.', 'success');
      await loadTabData('knowledge');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleToggleModel = async (m: ModelRow) => {
    try {
      await api.patch(`/admin/models/${m.id}`, { isActive: !m.isActive });
      setModels((prev) => prev.map((x) => (x.id === m.id ? { ...x, isActive: !x.isActive } : x)));
      pushToast(`${m.name} ${!m.isActive ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleReloadArtifacts = async () => {
    setReloadingModels(true);
    try {
      const res = await api.post('/ai/models/reload');
      pushToast(
        `Artifact scan complete — ${res.data.availableArtifacts}/${res.data.count} trained artifacts detected.`,
        'success',
      );
      await loadTabData('models');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setReloadingModels(false);
    }
  };

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    border: `1px solid ${gridColor}`,
    borderRadius: '8px',
    color: theme === 'dark' ? '#F1F5F9' : '#0F172A',
    fontSize: '12px',
  };

  return (
    <PortalLayout pageTitle="Administration" pageSection="Admin Console">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-8 py-6 space-y-6">
        {/* Tabs & Primary Action */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage operations, proactive incidents, knowledge gaps, continuous learning, and platform RBAC.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-sm font-medium transition-colors whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => setAddUserOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap"
              >
                <UserPlus className="h-4 w-4" />
                Add User
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/70">
            {(
              [
                ['overview', 'Overview'],
                ['analytics', 'Real-Time'],
                ['incidents', 'Incidents'],
                ['gaps', 'Knowledge Gaps'],
                ['learning', 'Learning & Jobs'],
                ['users', 'Users'],
                ['agents', 'Agents'],
                ['roles', 'Roles'],
                ['knowledge', 'Knowledge Base'],
                ['agent-runs', 'Agent Runs'],
                ['models', 'AI Models'],
                ['logs', 'Logs'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  tab === id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* OVERVIEW TAB */}
        {tab === 'overview' && (
          <div className="space-y-6">
            {loading || !analytics ? (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <CardSkeleton key={i} lines={1} />
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                  {[
                    { label: 'Customers', value: analytics.kpis.totalCustomers },
                    { label: 'Support agents', value: analytics.kpis.totalAgents },
                    { label: 'Active conversations', value: analytics.kpis.activeConversations },
                    { label: 'Total complaints', value: analytics.kpis.totalComplaints },
                    { label: 'Resolved tickets', value: analytics.kpis.resolvedTickets },
                    { label: 'Pending tickets', value: analytics.kpis.pendingTickets },
                    { label: 'Escalated tickets', value: analytics.kpis.escalatedTickets },
                    { label: 'Avg response', value: `${analytics.kpis.avgResponseMinutes}m` },
                    { label: 'Avg resolution', value: `${analytics.kpis.avgResolutionHours}h` },
                    { label: 'CSAT score', value: `${analytics.kpis.avgCsat}/5` },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4"
                    >
                      <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
                      <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Charts Row */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <h3 className="font-display text-sm font-semibold">
                        14-Day Ticket Volume Trend
                      </h3>
                      <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-blue-600" />
                          Created
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-violet-600" />
                          Resolved
                        </span>
                      </div>
                    </div>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={analytics.ticketTrends}>
                          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                          <XAxis dataKey="date" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Area
                            type="monotone"
                            dataKey="created"
                            name="Created"
                            stroke="#2563EB"
                            fill="#2563EB"
                            fillOpacity={0.12}
                            strokeWidth={2}
                          />
                          <Area
                            type="monotone"
                            dataKey="resolved"
                            name="Resolved"
                            stroke="#7C3AED"
                            fill="#7C3AED"
                            fillOpacity={0.1}
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
                    <h3 className="font-display text-sm font-semibold mb-4">
                      Priority Breakdown
                    </h3>
                    <div className="h-64 flex items-center">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={analytics.priorityDistribution}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={56}
                            outerRadius={86}
                            paddingAngle={3}
                          >
                            {analytics.priorityDistribution.map((_, idx) => (
                              <Cell key={idx} fill={PRIORITY_COLORS[idx % PRIORITY_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={tooltipStyle} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="space-y-2 text-xs pr-4 shrink-0">
                        {analytics.priorityDistribution.map((entry, idx) => (
                          <div key={entry.name} className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: PRIORITY_COLORS[idx % PRIORITY_COLORS.length] }}
                            />
                            <span className="capitalize text-slate-600 dark:text-slate-300">{entry.name}</span>
                            <span className="font-mono font-semibold tabular-nums">{entry.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Category Distribution & Agent Performance */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
                    <h3 className="font-display text-sm font-semibold mb-4">
                      Complaints by Category
                    </h3>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={analytics.categoryDistribution} layout="vertical" margin={{ left: 4, right: 16 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                          <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="name" width={124} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar dataKey="value" name="Tickets" fill="#2563EB" radius={[0, 4, 4, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                      <h3 className="font-display text-sm font-semibold">Agent Performance</h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-xs text-slate-500 border-b border-slate-100 dark:border-slate-800">
                          <tr>
                            <th className="text-left font-medium px-5 py-3">Agent</th>
                            <th className="text-left font-medium px-3 py-3">Status</th>
                            <th className="text-right font-medium px-3 py-3">Active</th>
                            <th className="text-right font-medium px-3 py-3">Resolved</th>
                            <th className="text-right font-medium px-5 py-3">Rating</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                          {analytics.agentPerformance.map((a) => (
                            <tr key={a.agentId}>
                              <td className="px-5 py-3">
                                <p className="font-medium">{a.fullName}</p>
                                <p className="text-xs text-slate-500">{a.department}</p>
                              </td>
                              <td className="px-3 py-3 capitalize text-xs">{a.status}</td>
                              <td className="px-3 py-3 text-right font-mono">{a.activeTickets}</td>
                              <td className="px-3 py-3 text-right font-mono">{a.resolvedTickets}</td>
                              <td className="px-5 py-3 text-right font-mono">{a.avgRating.toFixed(1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* USERS TAB */}
        {tab === 'users' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left font-medium px-5 py-3.5">Name</th>
                  <th className="text-left font-medium px-4 py-3.5">Email</th>
                  <th className="text-left font-medium px-4 py-3.5">Role</th>
                  <th className="text-right font-medium px-4 py-3.5">Tickets</th>
                  <th className="text-right font-medium px-5 py-3.5">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-5 py-3 font-medium">{u.fullName}</td>
                    <td className="px-4 py-3 text-slate-500">{u.email}</td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Change role for ${u.fullName}`}
                        value={u.role}
                        onChange={(e) => handleRoleChange(u.id, e.target.value)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs capitalize"
                      >
                        <option value="customer">Customer</option>
                        <option value="agent">Agent</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{u.ticketCount}</td>
                    <td className="px-5 py-3 text-right text-xs text-slate-500">
                      {formatRelativeTime(u.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* AGENTS TAB */}
        {tab === 'agents' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {agentsList.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-2"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-semibold">{a.fullName}</h3>
                    <p className="text-xs text-slate-500">{a.department}</p>
                  </div>
                  <span className="text-xs capitalize text-slate-600 dark:text-slate-300">
                    {a.availabilityStatus}
                  </span>
                </div>
                <p className="text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800 tabular-nums">
                  Active: {a.activeTickets ?? 0} · Resolved: {a.resolvedCount} · Avg Rating: {a.avgRating.toFixed(1)}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* ROLES TAB */}
        {tab === 'roles' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {rolesList.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-semibold">{r.displayName}</h3>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {r.userCount} users
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{r.description}</p>
                <ul className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1 text-xs font-mono text-slate-500">
                  {r.permissions.map((perm) => (
                    <li key={perm}>• {perm}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {/* PHASE 4 TABS */}
        {tab === 'analytics' && <AdminPhase4AnalyticsPanel />}
        {tab === 'incidents' && <AdminIncidentsPanel />}
        {tab === 'gaps' && <AdminKnowledgeGapsPanel />}
        {tab === 'learning' && <AdminLearningOpsPanel />}

        {/* KNOWLEDGE BASE TAB (Phase 3 Hybrid RAG) */}
        {tab === 'knowledge' && <AdminKnowledgePanel />}

        {/* AGENT RUNS & SAFETY AUDIT TAB (Phase 3) */}
        {tab === 'agent-runs' && <AdminAgentRunsPanel />}

        {/* AI MODELS TAB */}
        {tab === 'models' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Phase 2 ML Runtime & Artifacts</h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Target hardware: <strong>{hardwareTarget || 'Intel Core i7 / 16 GB RAM CPU inference (Colab GPU for training)'}</strong>.
                  Pre-training fallbacks are clearly flagged — no fabricated benchmark scores are shown.
                </p>
              </div>
              <button
                type="button"
                onClick={handleReloadArtifacts}
                disabled={reloadingModels}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reloadingModels ? 'animate-spin' : ''}`} />
                Refresh Artifacts
              </button>
            </div>

            {/* Phase 2 Model Availability Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {phase2Models.map((pm) => (
                <div
                  key={pm.taskType}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="font-semibold text-sm">{pm.name}</h4>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        pm.isArtifactBacked
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {pm.statusLabel}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-violet-600 dark:text-violet-400">
                    {pm.framework} · {pm.version}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{pm.description}</p>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5 font-mono">
                    <p>Notebook: {pm.notebook}</p>
                    <p>Artifact: {pm.artifactPath}</p>
                    <p>Memory: {pm.cpuRamNote}</p>
                  </div>
                </div>
              ))}
              {/* Live Runtime & Colab Training Status card to balance 2x3 grid */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <h4 className="font-semibold text-sm">Verified Evaluation & Retraining Loop</h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {metricsInfo?.statusMessage ?? 'Loading evaluation status...'}
                  </p>
                </div>
                {metricsInfo && (
                  <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 tabular-nums">
                    <div>
                      <p className="text-[11px] text-slate-500">Predictions logged</p>
                      <p className="font-mono text-xl font-semibold">{metricsInfo.runtimeStats.totalPredictionsLogged}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Real outcomes labelled</p>
                      <p className="font-mono text-xl font-semibold text-blue-600 dark:text-blue-400">
                        {metricsInfo.runtimeStats.labelledOutcomesCollected}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Verified Metrics Chart (shown only when real Colab metrics exist) */}
            {metricsInfo && metricsInfo.hasVerifiedMetrics && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold">Measured Model Benchmarks</h3>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={metricsInfo.metrics.filter((m) => m.isVerifiedArtifact)}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis dataKey="metricName" tick={{ fill: axisColor, fontSize: 11 }} />
                      <YAxis domain={[0, 1]} tick={{ fill: axisColor, fontSize: 11 }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar dataKey="metricValue" name="Measured Score" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Recent Structured Prediction History */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-display text-sm font-semibold">Recent Prediction History</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="text-left font-medium px-5 py-3">Task</th>
                      <th className="text-left font-medium px-3 py-3">Ticket</th>
                      <th className="text-left font-medium px-3 py-3">Prediction</th>
                      <th className="text-right font-medium px-3 py-3">Conf</th>
                      <th className="text-left font-medium px-3 py-3">Mode</th>
                      <th className="text-right font-medium px-5 py-3">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {recentPredictions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                          No predictions recorded yet. Open a ticket in the Agent Workbench and click Run ML Analysis.
                        </td>
                      </tr>
                    ) : (
                      recentPredictions.slice(0, 12).map((p) => (
                        <tr key={p.id}>
                          <td className="px-5 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                            {formatStatusLabel(p.predictionType)}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-500">
                            {p.ticketCode || (p.conversationId ? `Chat #${p.conversationId}` : '—')}
                          </td>
                          <td className="px-3 py-2.5 font-medium max-w-[200px] truncate">{p.predictedValue}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{Math.round(p.confidenceScore * 100)}%</td>
                          <td className="px-3 py-2.5 text-slate-500">{p.sourceMode === 'trained_artifact' ? 'Artifact' : 'Pre-training'}</td>
                          <td className="px-5 py-2.5 text-right font-mono text-slate-500">{p.latencyMs.toFixed(1)} ms</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Phase 1–4 Modular Registry Toggle Grid */}
            <div className="space-y-3">
              <h3 className="font-display text-sm font-semibold">Full Roadmap Registry (Phases 1–4)</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {models.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 flex items-start justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <h4 className="font-semibold text-sm">{m.name}</h4>
                      <p className="text-xs font-mono text-violet-600 dark:text-violet-400">
                        {m.version} · {formatStatusLabel(m.stage)}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">{m.description}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">{m.accuracyNote}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleModel(m)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium shrink-0 transition-colors ${
                        m.isActive
                          ? 'bg-blue-600 text-white hover:bg-blue-700'
                          : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {m.isActive ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* LOGS TAB */}
        {tab === 'logs' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((l) => (
              <div key={l.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-sm text-slate-800 dark:text-slate-200">{l.details}</p>
                  <p className="mt-0.5 text-xs font-mono text-slate-500">
                    {l.action} · {l.actorName || 'System'}
                  </p>
                </div>
                <span className="text-xs text-slate-500 tabular-nums shrink-0">
                  {formatRelativeTime(l.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {addUserOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold">Add platform user</h3>
              <button type="button" aria-label="Close dialog" onClick={() => setAddUserOpen(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <div>
                <label htmlFor="au-name" className="block text-sm font-medium mb-1">Full name</label>
                <input id="au-name" required value={newUserName} onChange={(e) => setNewUserName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="au-email" className="block text-sm font-medium mb-1">Email</label>
                <input id="au-email" type="email" required value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="au-role" className="block text-sm font-medium mb-1">Role</label>
                <select id="au-role" value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as 'customer' | 'agent' | 'admin')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                  <option value="customer">Customer</option>
                  <option value="agent">Support Agent</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>
              {newUserRole === 'agent' && (
                <div>
                  <label htmlFor="au-dept" className="block text-sm font-medium mb-1">Department</label>
                  <input id="au-dept" value={newUserDept} onChange={(e) => setNewUserDept(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddUserOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm">Cancel</button>
                <button type="submit" className="rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Create user</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Knowledge Document Modal */}
      {addDocOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold">Add knowledge base document</h3>
              <button type="button" aria-label="Close dialog" onClick={() => setAddDocOpen(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleAddDoc} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="kd-title" className="block text-sm font-medium mb-1">Title</label>
                  <input id="kd-title" required value={docTitle} onChange={(e) => setDocTitle(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="kd-cat" className="block text-sm font-medium mb-1">Category</label>
                  <input id="kd-cat" required value={docCategory} onChange={(e) => setDocCategory(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="kd-text" className="block text-sm font-medium mb-1">Policy content</label>
                <textarea id="kd-text" rows={6} required minLength={10} value={docText} onChange={(e) => setDocText(e.target.value)} placeholder="Paste policy guidance or FAQ text..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddDocOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm">Cancel</button>
                <button type="submit" className="rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Save document</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalLayout>
  );
};
