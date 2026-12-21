import React from 'react';

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded-md bg-slate-200/75 dark:bg-slate-800/80 ${className}`} />
);

export const CardSkeleton: React.FC<{ lines?: number }> = ({ lines = 3 }) => (
  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
    <SkeletonBlock className="h-4 w-1/3" />
    {Array.from({ length: lines }).map((_, idx) => (
      <SkeletonBlock key={idx} className={`h-3.5 ${idx === lines - 1 ? 'w-2/3' : 'w-full'}`} />
    ))}
  </div>
);

export function priorityTextClass(priority: string): string {
  switch (priority) {
    case 'critical':
      return 'text-rose-600 dark:text-rose-400 font-semibold';
    case 'high':
      return 'text-amber-600 dark:text-amber-400 font-medium';
    case 'medium':
      return 'text-blue-600 dark:text-blue-400 font-medium';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function statusTextClass(status: string): string {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'text-emerald-600 dark:text-emerald-400 font-medium';
    case 'escalated':
      return 'text-rose-600 dark:text-rose-400 font-medium';
    case 'in_progress':
      return 'text-blue-600 dark:text-blue-400 font-medium';
    case 'waiting_customer':
      return 'text-violet-600 dark:text-violet-400 font-medium';
    default:
      return 'text-slate-700 dark:text-slate-300 font-medium';
  }
}

export function emotionTextClass(emotion: string): string {
  switch (emotion) {
    case 'angry':
      return 'text-rose-600 dark:text-rose-400 font-medium';
    case 'frustrated':
      return 'text-amber-600 dark:text-amber-400 font-medium';
    case 'worried':
      return 'text-orange-600 dark:text-orange-400 font-medium';
    case 'sad':
      return 'text-indigo-600 dark:text-indigo-400 font-medium';
    case 'confused':
      return 'text-violet-600 dark:text-violet-400 font-medium';
    case 'happy':
    case 'satisfied':
      return 'text-emerald-600 dark:text-emerald-400 font-medium';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}
