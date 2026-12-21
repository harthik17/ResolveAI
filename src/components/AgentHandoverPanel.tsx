import React, { useEffect, useState } from 'react';
import { BookOpen, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api.ts';

interface HandoverRun {
  id: number;
  intent: string;
  confidenceScore: number;
  routingDecision: string;
  escalationReason: string;
  citations: Array<{ documentName: string; section: string; pageNumber: number }>;
  safetyFlags: string[];
  latencyMs: number;
}

export const AgentHandoverPanel: React.FC<{ ticketId: number }> = ({ ticketId }) => {
  const [run, setRun] = useState<HandoverRun | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get(`/tickets/${ticketId}/agent-handover`)
      .then((res) => {
        if (active) setRun(res.data.handoverRun ?? null);
      })
      .catch(() => {
        if (active) setRun(null);
      });
    return () => {
      active = false;
    };
  }, [ticketId]);

  if (!run) return null;

  return (
    <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/25 p-4 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
        <span className="inline-flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5" />
          Autonomous Agent Handover
        </span>
        <span className="font-mono tabular-nums">
          {Math.round(run.confidenceScore * 100)}% conf · {run.routingDecision}
        </span>
      </div>
      {run.escalationReason && (
        <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
          {run.escalationReason}
        </p>
      )}
      {run.citations?.length > 0 && (
        <div className="pt-1 space-y-1">
          <p className="text-[11px] font-medium text-amber-900/80 dark:text-amber-300 flex items-center gap-1">
            <BookOpen className="h-3 w-3" />
            Retrieved Policy Citations
          </p>
          <div className="flex flex-wrap gap-1.5">
            {run.citations.map((c, idx) => (
              <span
                key={idx}
                className="rounded border border-amber-300/70 dark:border-amber-800 bg-white/70 dark:bg-slate-900/60 px-2 py-0.5 text-[10px] text-slate-700 dark:text-slate-300"
              >
                {c.documentName} · {c.section} (p.{c.pageNumber})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
