import React, { useEffect, useState } from 'react';
import { Clock, Globe, Gauge, Loader2, ShieldCheck } from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { useToast } from '../context/ToastContext.tsx';

interface MemoryTimelineData {
  unresolvedCount: number;
  repeatedCategories: { category: string; count: number }[];
  successfulSolutions: string[];
  failedSolutions: string[];
  recentFeedback: { rating: number; comment: string; isResolved: boolean; createdAt: string }[];
}

interface CalibrationData {
  calibration: {
    sampleCount: number;
    brierScore: number | null;
    driftStatus: string;
  };
  totalSimulations: number;
  labelledOutcomes: number;
}

export const AgentPhase4Extras: React.FC<{
  customerId: number;
  ticketText: string;
}> = ({ customerId, ticketText }) => {
  const { pushToast } = useToast();
  const [timeline, setTimeline] = useState<MemoryTimelineData | null>(null);
  const [cal, setCal] = useState<CalibrationData | null>(null);
  const [targetLang, setTargetLang] = useState('en');
  const [translated, setTranslated] = useState<{
    text: string;
    entitiesPreserved: boolean;
    missingEntities: string[];
  } | null>(null);
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    setTranslated(null);
    api
      .get(`/phase4/memory/timeline/${customerId}`)
      .then((res) => setTimeline(res.data))
      .catch(() => setTimeline(null));
    api
      .get('/phase4/simulator/calibration')
      .then((res) => setCal(res.data))
      .catch(() => setCal(null));
  }, [customerId]);

  const handleTranslate = async () => {
    setTranslating(true);
    try {
      const res = await api.post('/voice/translate', {
        text: ticketText,
        targetLanguage: targetLang,
      });
      setTranslated({
        text: res.data.translatedText,
        entitiesPreserved: Boolean(res.data.entitiesPreserved),
        missingEntities: res.data.missingEntities ?? [],
      });
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setTranslating(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Multilingual Agent Translation */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-display text-xs font-semibold flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-blue-600" />
            Multilingual Translate
          </h4>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Target translation language"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-[11px]"
            >
              <option value="en">English</option>
              <option value="te">తెలుగు (TE)</option>
              <option value="hi">हिन्दी (HI)</option>
              <option value="ta">தமிழ் (TA)</option>
            </select>
            <button
              type="button"
              disabled={translating}
              onClick={handleTranslate}
              className="rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-2 py-1 text-[11px] font-medium text-white"
            >
              {translating ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Translate'}
            </button>
          </div>
        </div>
        {translated && (
          <div className="rounded-lg bg-slate-50 dark:bg-slate-900 p-2.5 text-xs space-y-1">
            <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{translated.text}</p>
            <p className="text-[11px] flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3 w-3" />
              {translated.entitiesPreserved
                ? 'Order IDs, amounts & codes preserved'
                : `Check entities: ${translated.missingEntities.join(', ')}`}
            </p>
          </div>
        )}
      </div>

      {/* Customer Memory Timeline */}
      {timeline && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4 space-y-2 text-xs">
          <h4 className="font-display text-xs font-semibold flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-violet-600" />
            Customer Memory Timeline
          </h4>
          <p className="text-slate-600 dark:text-slate-300 tabular-nums">
            Unresolved tickets: <strong>{timeline.unresolvedCount}</strong>
            {timeline.repeatedCategories.length > 0
              ? ` · Repeat: ${timeline.repeatedCategories.map((c) => `${c.category} (${c.count})`).join(', ')}`
              : ''}
          </p>
          {timeline.failedSolutions.length > 0 && (
            <p className="text-rose-600 dark:text-rose-400">
              Previously failed: {timeline.failedSolutions.slice(0, 2).join('; ')}
            </p>
          )}
          {timeline.successfulSolutions.length > 0 && (
            <p className="text-emerald-600 dark:text-emerald-400">
              Worked before: {timeline.successfulSolutions.slice(0, 2).join('; ')}
            </p>
          )}
        </div>
      )}

      {/* Simulator Calibration & Drift Readout */}
      {cal && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-4 text-xs space-y-1">
          <h4 className="font-display text-xs font-semibold flex items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5 text-blue-600" />
            Simulator Calibration
          </h4>
          <p className="text-slate-600 dark:text-slate-300 font-mono tabular-nums">
            Status: <span className="uppercase">{cal.calibration.driftStatus}</span> · Brier:{' '}
            {cal.calibration.brierScore ?? 'N/A'} ({cal.labelledOutcomes}/{cal.totalSimulations} labelled)
          </p>
        </div>
      )}
    </div>
  );
};
