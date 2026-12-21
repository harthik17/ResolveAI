import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Search, Paperclip, X, RotateCcw, CheckCircle2, Download } from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { CardSkeleton, priorityTextClass, statusTextClass } from '../../components/Skeleton.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { api, extractApiError, getAuthToken } from '../../lib/api.ts';
import type { AttachmentItem, TicketHistoryItem, TicketItem } from '../../types.ts';
import {
  formatBytes,
  formatRelativeTime,
  formatStatusLabel,
  TICKET_CATEGORIES,
} from '../../utils/resolveai-logic.ts';

export const CustomerTickets: React.FC = () => {
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailTicket, setDetailTicket] = useState<TicketItem | null>(null);
  const [history, setHistory] = useState<TicketHistoryItem[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);

  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [category, setCategory] = useState<string>(TICKET_CATEGORIES[0]);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState<AttachmentItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/tickets', {
        params: {
          search: search || undefined,
          status: statusFilter,
          category: categoryFilter,
        },
      });
      setTickets(res.data.tickets ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, categoryFilter, pushToast]);

  const loadDetail = useCallback(
    async (id: number) => {
      setSelectedId(id);
      try {
        const res = await api.get(`/tickets/${id}`);
        setDetailTicket(res.data.ticket);
        setHistory(res.data.history ?? []);
        setAttachments(res.data.attachments ?? []);
      } catch (err) {
        pushToast(extractApiError(err), 'error');
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    const paramId = Number(searchParams.get('id'));
    if (paramId) void loadDetail(paramId);
  }, [searchParams, loadDetail]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post('/uploads', fd);
      setUploadedFiles((prev) => [...prev, res.data.attachment]);
      pushToast(`Uploaded ${file.name}.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.post('/tickets', {
        category,
        subject,
        description,
        orderNumber,
        attachmentIds: uploadedFiles.map((f) => f.id),
      });
      pushToast(`Ticket ${res.data.ticket.ticketCode} created.`, 'success');
      setSubject('');
      setDescription('');
      setOrderNumber('');
      setUploadedFiles([]);
      setCreateOpen(false);
      setSearchParams({});
      await loadTickets();
      await loadDetail(res.data.ticket.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusAction = async (nextStatus: 'open' | 'closed') => {
    if (!detailTicket) return;
    try {
      await api.patch(`/tickets/${detailTicket.id}`, {
        status: nextStatus,
        note: nextStatus === 'open' ? 'Ticket reopened by customer.' : 'Ticket closed by customer.',
      });
      pushToast(
        nextStatus === 'open' ? 'Ticket reopened.' : 'Ticket closed.',
        'success',
      );
      await loadTickets();
      await loadDetail(detailTicket.id);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDownload = async (att: AttachmentItem) => {
    const token = getAuthToken();
    try {
      const res = await fetch(`/api/uploads/${att.id}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.originalFilename;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      pushToast('Unable to download attachment.', 'error');
    }
  };

  return (
    <PortalLayout pageTitle="Tickets" pageSection="Customer Portal">
      <div className="mx-auto max-w-6xl px-4 sm:px-8 py-8 space-y-6">
        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by ID, subject, or order..."
                aria-label="Search tickets"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In Progress</option>
              <option value="waiting_customer">Waiting Customer</option>
              <option value="escalated">Escalated</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="all">All categories</option>
              {TICKET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Create complaint
          </button>
        </div>

        {/* Split List + Detail Timeline */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
            {loading ? (
              <div className="p-4">
                <CardSkeleton lines={4} />
              </div>
            ) : tickets.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No tickets match your current filters.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {tickets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => loadDetail(t.id)}
                    className={`w-full text-left px-5 py-4 transition-colors ${
                      selectedId === t.id
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {t.subject}
                      </p>
                      <span className={`text-xs whitespace-nowrap ${statusTextClass(t.status)}`}>
                        {formatStatusLabel(t.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="font-mono">{t.ticketCode}</span> · {t.category} ·{' '}
                      <span className={priorityTextClass(t.priority)}>
                        {formatStatusLabel(t.priority)}
                      </span>{' '}
                      · {formatRelativeTime(t.updatedAt)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Detail & Status Timeline */}
          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-6">
            {!detailTicket ? (
              <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Select a ticket to view its status timeline and details.
              </p>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {detailTicket.ticketCode}
                      {detailTicket.orderNumber ? ` · Order ${detailTicket.orderNumber}` : ''}
                    </p>
                    <h3 className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-white">
                      {detailTicket.subject}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {detailTicket.category} ·{' '}
                      <span className={priorityTextClass(detailTicket.priority)}>
                        {formatStatusLabel(detailTicket.priority)} priority
                      </span>{' '}
                      ·{' '}
                      <span className={statusTextClass(detailTicket.status)}>
                        {formatStatusLabel(detailTicket.status)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {detailTicket.status === 'resolved' || detailTicket.status === 'closed' ? (
                      <button
                        type="button"
                        onClick={() => handleStatusAction('open')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStatusAction('closed')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Close ticket
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    Description
                  </h4>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {detailTicket.description}
                  </p>
                </div>

                {detailTicket.resolutionSummary && (
                  <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 p-4">
                    <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Resolution summary
                    </h4>
                    <p className="mt-1 text-sm text-emerald-900 dark:text-emerald-100">
                      {detailTicket.resolutionSummary}
                    </p>
                  </div>
                )}

                {attachments.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                      Attachments
                    </h4>
                    <ul className="space-y-1.5">
                      {attachments.map((att) => (
                        <li key={att.id} className="flex items-center justify-between text-xs">
                          <span className="truncate">{att.originalFilename} · {formatBytes(att.sizeBytes)}</span>
                          <button
                            type="button"
                            onClick={() => handleDownload(att)}
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                    Status timeline
                  </h4>
                  <ol className="space-y-3 border-l border-slate-200 dark:border-slate-800 pl-4 ml-1">
                    {history.map((h) => (
                      <li key={h.id} className="relative">
                        <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-blue-600" />
                        <p className="text-sm text-slate-800 dark:text-slate-200">{h.note}</p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {h.actorName || 'System'} · {formatRelativeTime(h.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create Ticket Modal */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ticket-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 id="create-ticket-title" className="font-display text-lg font-semibold">
                Create complaint ticket
              </h3>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setCreateOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="t-cat" className="block text-sm font-medium mb-1">
                    Category
                  </label>
                  <select
                    id="t-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {TICKET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="t-order" className="block text-sm font-medium mb-1">
                    Order number (optional)
                  </label>
                  <input
                    id="t-order"
                    type="text"
                    value={orderNumber}
                    onChange={(e) => setOrderNumber(e.target.value)}
                    placeholder="ORD-89420"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="t-subject" className="block text-sm font-medium mb-1">
                  Subject
                </label>
                <input
                  id="t-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of the issue"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="t-desc" className="block text-sm font-medium mb-1">
                  Description
                </label>
                <textarea
                  id="t-desc"
                  rows={4}
                  required
                  minLength={10}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Share relevant details so our support team can resolve this quickly."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <input
                  ref={fileRef}
                  type="file"
                  onChange={handleUpload}
                  className="hidden"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv,.md"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  Upload attachment (max 5 MB)
                </button>
                {uploadedFiles.length > 0 && (
                  <p className="mt-2 text-xs text-slate-500">
                    Attached: {uploadedFiles.map((f) => f.originalFilename).join(', ')}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white"
                >
                  {submitting ? 'Submitting...' : 'Submit ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalLayout>
  );
};
