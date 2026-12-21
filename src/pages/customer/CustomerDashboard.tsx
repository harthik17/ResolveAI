import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { MessageSquarePlus, Ticket, Star, ArrowRight, Bell } from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { CardSkeleton, statusTextClass } from '../../components/Skeleton.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { api, extractApiError } from '../../lib/api.ts';
import type { ConversationItem, NotificationItem, TicketItem } from '../../types.ts';
import { formatRelativeTime, formatStatusLabel } from '../../utils/resolveai-logic.ts';

interface CustomerSummary {
  stats: {
    totalComplaints: number;
    pendingComplaints: number;
    resolvedComplaints: number;
    unreadNotifications: number;
  };
  recentTickets: TicketItem[];
  recentConversations: ConversationItem[];
  notifications: NotificationItem[];
}

export const CustomerDashboard: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<CustomerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    api
      .get('/dashboard/customer')
      .then((res) => setData(res.data))
      .catch((err) => setError(extractApiError(err)))
      .finally(() => setLoading(false));
  }, []);

  return (
    <PortalLayout pageTitle="Dashboard" pageSection="Customer Portal">
      <div className="mx-auto max-w-6xl px-4 sm:px-8 py-8 space-y-8">
        {/* Welcome Banner */}
        <motion.section
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="flex flex-col sm:flex-row sm:items-end justify-between gap-4"
        >
          <div>
            <p className="text-sm text-slate-500 dark:text-slate-400">Welcome back</p>
            <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {user?.fullName}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Track your orders, raise complaints, or start a support conversation anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/customer/chat"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors whitespace-nowrap"
            >
              <MessageSquarePlus className="h-4 w-4" />
              Start Chat
            </Link>
            <Link
              to="/customer/tickets?new=1"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap"
            >
              <Ticket className="h-4 w-4" />
              New Ticket
            </Link>
          </div>
        </motion.section>

        {error && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* KPI Row */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <CardSkeleton lines={1} />
            <CardSkeleton lines={1} />
            <CardSkeleton lines={1} />
          </div>
        ) : (
          <section aria-label="Ticket summary" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
              <p className="text-sm text-slate-500 dark:text-slate-400">Total complaints</p>
              <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {data?.stats.totalComplaints ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">All-time submitted tickets</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
              <p className="text-sm text-slate-500 dark:text-slate-400">Pending complaints</p>
              <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                {data?.stats.pendingComplaints ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Open, in progress, or escalated</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5">
              <p className="text-sm text-slate-500 dark:text-slate-400">Resolved complaints</p>
              <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {data?.stats.resolvedComplaints ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Resolved or closed cases</p>
            </div>
          </section>
        )}

        {/* Recent Tickets & Conversations */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold">Recent Tickets</h3>
              <Link
                to="/customer/tickets"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {loading ? (
              <div className="p-5 space-y-3">
                <CardSkeleton lines={2} />
              </div>
            ) : !data?.recentTickets.length ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">No support tickets yet.</p>
                <Link
                  to="/customer/tickets?new=1"
                  className="mt-3 inline-block text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Submit your first complaint
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.recentTickets.map((t) => (
                  <Link
                    key={t.id}
                    to={`/customer/tickets?id=${t.id}`}
                    className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {t.subject}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-mono">{t.ticketCode}</span> · {t.category} · {formatRelativeTime(t.updatedAt)}
                      </p>
                    </div>
                    <span className={`text-xs whitespace-nowrap ${statusTextClass(t.status)}`}>
                      {formatStatusLabel(t.status)}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 space-y-6">
            {/* Recent Conversations */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-display text-base font-semibold">Recent Conversations</h3>
                <Link
                  to="/customer/chat"
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open chat
                </Link>
              </div>
              {!data?.recentConversations.length && !loading ? (
                <p className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">
                  No conversations started yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data?.recentConversations.map((c) => (
                    <Link
                      key={c.id}
                      to={`/customer/chat?id=${c.id}`}
                      className="block px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <p className="text-sm font-medium truncate">{c.title}</p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {c.channel === 'human_agent' ? 'Human Agent' : 'AI Demo Chat'} · {formatRelativeTime(c.lastMessageAt)}
                      </p>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Notifications */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-display text-base font-semibold inline-flex items-center gap-2">
                  <Bell className="h-4 w-4 text-slate-400" />
                  Notifications
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {data?.stats.unreadNotifications ?? 0} unread
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data?.notifications.slice(0, 3).map((n) => (
                  <div key={n.id} className="px-5 py-3.5">
                    <p className="text-sm font-medium">{n.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{n.body}</p>
                  </div>
                ))}
                {!data?.notifications.length && !loading && (
                  <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                    No notifications yet.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Quick Actions Footer Row */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to="/customer/chat"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
          >
            <MessageSquarePlus className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <h4 className="mt-3 font-semibold text-sm">Autonomous AI Chat</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Get grounded policy citations, check sandbox orders, or escalate automatically.
            </p>
          </Link>
          <Link
            to="/customer/tickets?new=1"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
          >
            <Ticket className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <h4 className="mt-3 font-semibold text-sm">File a Complaint</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Receive an automatic unique ticket ID and upload order photos or receipts.
            </p>
          </Link>
          <Link
            to="/customer/feedback"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
          >
            <Star className="h-5 w-5 text-amber-500" />
            <h4 className="mt-3 font-semibold text-sm">Rate Support</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Share a five-star rating and confirm whether your issue was solved.
            </p>
          </Link>
        </section>
      </div>
    </PortalLayout>
  );
};
