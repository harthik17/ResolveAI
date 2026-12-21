import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  X,
  Volume2,
  VolumeX,
  Play,
  Pause,
  StopCircle,
  Send,
  Globe,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { useToast } from '../context/ToastContext.tsx';

interface VoiceChatPanelProps {
  language: string;
  onLanguageDetected: (lang: string) => void;
  onSendTranscript: (text: string) => void;
  latestAiReply: string | null;
  onClose: () => void;
}

const BCP47_MAP: Record<string, string> = {
  en: 'en-US',
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
};

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5];

type BrowserSpeechRec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    results: ArrayLike<{ isFinal?: boolean; 0: { transcript: string } }>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
};

export const VoiceChatPanel: React.FC<VoiceChatPanelProps> = ({
  language,
  onLanguageDetected,
  onSendTranscript,
  latestAiReply,
  onClose,
}) => {
  const { pushToast } = useToast();

  const [permissionState, setPermissionState] = useState<'idle' | 'granted' | 'denied'>('idle');
  const [recording, setRecording] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [detectedInfo, setDetectedInfo] = useState<{
    label: string;
    primaryLanguage: string;
    isMixedLanguage: boolean;
    entities: string[];
  } | null>(null);
  const [detecting, setDetecting] = useState(false);

  // TTS controls
  const [ttsState, setTtsState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [ttsSpeed, setTtsSpeed] = useState(1);
  const [muted, setMuted] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const recRef = useRef<BrowserSpeechRec | null>(null);

  const cleanupAudio = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      recRef.current?.stop();
    } catch {
      // ignore already-stopped recognition
    }
    recRef.current = null;
    if (streamRef.current) {
      // Zero audio retention: immediately release microphone tracks without storing blobs
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cleanupAudio();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const drawFlatWave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();
  };

  useEffect(() => {
    if (!recording) drawFlatWave();
  }, [recording]);

  const startRecording = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        pushToast('Microphone capture is unavailable in this browser. Type or paste your transcript below.', 'info');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setPermissionState('granted');
      streamRef.current = stream;
      setDurationSec(0);
      setRecording(true);

      // Real-time waveform analyzer (ephemeral memory only)
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const bufferLen = analyser.frequencyBinCount;
      const dataArr = new Uint8Array(bufferLen);

      const renderWave = () => {
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            analyser.getByteTimeDomainData(dataArr);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#2563EB';
            ctx.beginPath();
            const sliceWidth = canvas.width / bufferLen;
            let x = 0;
            for (let i = 0; i < bufferLen; i++) {
              const v = dataArr[i] / 128.0;
              const y = (v * canvas.height) / 2;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
              x += sliceWidth;
            }
            ctx.lineTo(canvas.width, canvas.height / 2);
            ctx.stroke();
          }
        }
        rafRef.current = requestAnimationFrame(renderWave);
      };
      renderWave();

      timerRef.current = window.setInterval(() => {
        setDurationSec((s) => s + 1);
      }, 1000);

      // Start Speech-to-Text via Web Speech API (server Python mirror uses faster-whisper int8)
      const win = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRec;
        webkitSpeechRecognition?: new () => BrowserSpeechRec;
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (SpeechRec) {
        const rec = new SpeechRec();
        rec.lang = BCP47_MAP[language] || 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (event) => {
          let combined = '';
          for (let i = 0; i < event.results.length; i++) {
            combined += event.results[i][0].transcript;
          }
          setTranscript(combined.trim());
        };
        rec.onerror = () => {
          // Keep audio waveform active even if browser STT hits network limit
        };
        rec.onend = () => {
          recRef.current = null;
        };
        rec.start();
        recRef.current = rec;
      } else {
        pushToast('Waveform active. Browser speech recognition is unavailable — edit transcript manually or use local faster-whisper service.', 'info');
      }
    } catch {
      setPermissionState('denied');
      setRecording(false);
      cleanupAudio();
      pushToast('Microphone permission denied. Allow mic access in browser settings or edit transcript manually.', 'error');
    }
  };

  const stopRecording = () => {
    setRecording(false);
    cleanupAudio();
  };

  const cancelRecording = () => {
    setRecording(false);
    cleanupAudio();
    setTranscript('');
    setDurationSec(0);
    setDetectedInfo(null);
  };

  const handleDetectLanguage = async () => {
    const clean = transcript.trim();
    if (!clean) return;
    setDetecting(true);
    try {
      const res = await api.post('/voice/detect-language', { text: clean });
      setDetectedInfo({
        label: res.data.label,
        primaryLanguage: res.data.primaryLanguage,
        isMixedLanguage: Boolean(res.data.isMixedLanguage),
        entities: res.data.entities ?? [],
      });
      onLanguageDetected(res.data.primaryLanguage);
      pushToast(`Detected language: ${res.data.label}${res.data.isMixedLanguage ? ' (mixed)' : ''}.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setDetecting(false);
    }
  };

  const handleSend = () => {
    const clean = transcript.trim();
    if (!clean) return;
    if (recording) stopRecording();
    onSendTranscript(clean);
    setTranscript('');
    setDurationSec(0);
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handlePlayTts = () => {
    if (!latestAiReply) {
      pushToast('Send a message first to hear the AI reply spoken aloud.', 'info');
      return;
    }
    if (!window.speechSynthesis) {
      pushToast('Text-to-speech is unavailable in this browser.', 'info');
      return;
    }
    if (ttsState === 'paused') {
      window.speechSynthesis.resume();
      setTtsState('playing');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(latestAiReply);
    utter.lang = BCP47_MAP[language] || 'en-US';
    utter.rate = ttsSpeed;
    utter.volume = muted ? 0 : 1;
    utter.onend = () => setTtsState('idle');
    utter.onerror = () => setTtsState('idle');
    setTtsState('playing');
    window.speechSynthesis.speak(utter);
  };

  const handlePauseTts = () => {
    if (window.speechSynthesis && ttsState === 'playing') {
      window.speechSynthesis.pause();
      setTtsState('paused');
    }
  };

  const handleStopTts = () => {
    window.speechSynthesis?.cancel();
    setTtsState('idle');
  };

  return (
    <div className="mb-3 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-slate-900/90 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <Mic className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <span>Voice Interaction Workbench</span>
          <span className="font-mono tabular-nums text-[11px] font-normal text-slate-500">
            {formatDuration(durationSec)}
          </span>
          {permissionState === 'denied' && (
            <span className="text-[11px] text-rose-600 dark:text-rose-400">Mic blocked</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Audio never stored
          </span>
          <button
            type="button"
            onClick={() => {
              cleanupAudio();
              onClose();
            }}
            aria-label="Close voice panel"
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Live Waveform & Record Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <canvas
          ref={canvasRef}
          width={360}
          height={44}
          className="h-11 flex-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#090D16]"
        />
        <div className="flex items-center gap-1.5 shrink-0">
          {!recording ? (
            <button
              type="button"
              onClick={startRecording}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-semibold text-white"
            >
              <Mic className="h-3.5 w-3.5" />
              Record
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-2 text-xs font-semibold text-white"
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </button>
          )}
          <button
            type="button"
            onClick={cancelRecording}
            disabled={!recording && !transcript}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs font-medium disabled:opacity-40"
          >
            Cancel
          </button>
        </div>
      </div>

      {/* Editable Transcription */}
      <div className="space-y-2">
        <textarea
          rows={2}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="Transcript appears here as you speak (EN / తెలుగు / हिन्दी / தமிழ்). You can edit before sending..."
          aria-label="Editable voice transcript"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDetectLanguage}
              disabled={!transcript.trim() || detecting}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-40"
            >
              {detecting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Globe className="h-3 w-3" />}
              Detect Language
            </button>
            {detectedInfo && (
              <span className="text-[11px] text-slate-600 dark:text-slate-300">
                Detected: <strong>{detectedInfo.label}</strong>
                {detectedInfo.isMixedLanguage ? ' (mixed)' : ''}
                {detectedInfo.entities.length > 0 ? ` · Preserved: ${detectedInfo.entities.join(', ')}` : ''}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleSend}
            disabled={!transcript.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Send className="h-3.5 w-3.5" />
            Send to AI Chat
          </button>
        </div>
      </div>

      {/* Text-to-Speech Playback Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 font-medium mr-1">Read reply:</span>
          {ttsState === 'playing' ? (
            <button
              type="button"
              onClick={handlePauseTts}
              aria-label="Pause response audio"
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1"
            >
              <Pause className="h-3 w-3" /> Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={handlePlayTts}
              aria-label="Play response audio"
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1"
            >
              <Play className="h-3 w-3" /> {ttsState === 'paused' ? 'Resume' : 'Play'}
            </button>
          )}
          <button
            type="button"
            onClick={handleStopTts}
            disabled={ttsState === 'idle'}
            aria-label="Stop response audio"
            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 disabled:opacity-40"
          >
            <StopCircle className="h-3 w-3" /> Stop
          </button>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute TTS' : 'Mute TTS'}
            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-500" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500">Speed</span>
          <select
            aria-label="TTS speed"
            value={ttsSpeed}
            onChange={(e) => setTtsSpeed(Number(e.target.value))}
            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 font-mono"
          >
            {SPEED_OPTIONS.map((sp) => (
              <option key={sp} value={sp}>
                {sp}x
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
