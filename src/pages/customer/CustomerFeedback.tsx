import React, { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { api, extractApiError } from '../../lib/api.ts';
import type { FeedbackItem, TicketItem } from '../../types.ts';
import { formatRelativeTime } from '../../utils/resolveai-logic.ts';

export const CustomerFeedback: React.FC = () => {
  const { pushToast } = useToast();
  const [history, setHistory] = useState<FeedbackItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [ticketId, setTicketId] = useState<string>('');
  const [rating, setRating] = useState(5);
  const [isResolved, setIsResolved] = useState(true);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    try {
      const [fbRes, tkRes] = await Promise.all([api.get('/feedback'), api.get('/tickets')]);
      setHistory(fbRes.data.feedback ?? []);
      setTickets(tkRes.data.tickets ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.post('/feedback', {
        ticketId: ticketId ? Number(ticketId) : null,
        rating,
        isResolved,
        comment,
      });
      pushToast('Thank you for sharing your feedback.', 'success');
      setComment('');
      setTicketId('');
      await loadData();
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PortalLayout pageTitle="Feedback" pageSection="Customer Portal">
      <div className="mx-auto max-w-5xl px-4 sm:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-6 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg font-semibold">Rate your support experience</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Your ratings help us improve resolution speed and service quality.
            </p>
          </div>

          <div>
            <label htmlFor="fb-ticket" className="block text-sm font-medium mb-1.5">
              Related ticket (optional)
            </label>
            <select
              id="fb-ticket"
              value={ticketId}
              onChange={(e) => setTicketId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="">General experience</option>
              {tickets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.ticketCode} — {t.subject}
                </option>
              ))}
            </select>
          </div>

          <div>
            <p className="text-sm font-medium mb-2">Rating</p>
            <div className="flex items-center gap-1.5" role="group" aria-label="Star rating">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Rate ${value} out of 5 stars`}
                  onClick={() => setRating(value)}
                  className="p-1 transition-transform hover:scale-110"
                >
                  <Star
                    className={`h-7 w-7 ${
                      value <= rating
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-slate-300 dark:text-slate-700'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-sm font-medium mb-2">Was your problem solved?</p>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
              <button
                type="button"
                onClick={() => setIsResolved(true)}
                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  isResolved
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Solved
              </button>
              <button
                type="button"
                onClick={() => setIsResolved(false)}
                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  !isResolved
                    ? 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unresolved
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="fb-comment" className="block text-sm font-medium mb-1.5">
              Written feedback
            </label>
            <textarea
              id="fb-comment"
              rows={4}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Tell us what went well or what we could improve..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            {submitting ? 'Submitting...' : 'Submit feedback'}
          </button>
        </form>

        {/* Feedback History */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
            <h3 className="font-display text-base font-semibold">Previous feedback</h3>
          </div>
          {history.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No feedback submitted yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {history.map((item) => (
                <div key={item.id} className="px-6 py-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1" aria-label={`${item.rating} stars`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`h-4 w-4 ${
                            n <= item.rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-200 dark:text-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {item.isResolved ? 'Solved' : 'Unresolved'} · {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>
                  {item.ticketCode && (
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {item.ticketCode} — {item.ticketSubject}
                    </p>
                  )}
                  {item.comment && (
                    <p className="text-sm text-slate-700 dark:text-slate-300">{item.comment}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
};
