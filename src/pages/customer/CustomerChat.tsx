import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Plus,
  Search,
  Send,
  Paperclip,
  Mic,
  MicOff,
  Copy,
  ThumbsUp,
  ThumbsDown,
  Headphones,
  Pencil,
  Trash2,
  Check,
  X,
  Globe,
  Loader2,
  RotateCcw,
  BookOpen,
  Brain,
  FileText,
  ShieldCheck,
  Ticket,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { VoiceChatPanel } from '../../components/VoiceChatPanel.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { useWebSocket } from '../../hooks/useWebSocket.ts';
import { api, extractApiError, getAuthToken } from '../../lib/api.ts';
import type { AttachmentItem, ChatMessage, ConversationItem } from '../../types.ts';
import { formatRelativeTime } from '../../utils/resolveai-logic.ts';

interface CitationItem {
  documentId: number;
  documentName: string;
  section: string;
  pageNumber: number;
  score: number;
  snippet: string;
}

interface MemoryItem {
  id: number;
  memoryKey: string;
  memoryValue: string;
  memoryType: string;
  source: string;
  retentionDays: number;
  updatedAt: string;
}

interface CreatedTicketNotice {
  id: number;
  ticketCode: string;
  priority: string;
  reason: string;
  assignedAgentName: string | null;
}

const SUGGESTED_PROMPTS = [
  'Check status of my sandbox order ORD-4821',
  'Why is my refund delayed after the return scan?',
  'నా ఆర్డర్ ORD-4821 ఎప్పుడు డెలివరీ అవుతుంది?',
  'मेरा रिफंड अभी तक नहीं आया, ORD-5290 चेक करें',
];

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'te', label: 'తెలుగు (Telugu)' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'ta', label: 'தமிழ் (Tamil)' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
];

export const CustomerChat: React.FC = () => {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvo, setActiveConvo] = useState<ConversationItem | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [language, setLanguage] = useState(user?.language || 'en');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState('');
  const [streamingCitations, setStreamingCitations] = useState<CitationItem[]>([]);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [lastTicketNotice, setLastTicketNotice] = useState<CreatedTicketNotice | null>(null);
  const [remoteTypingName, setRemoteTypingName] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentItem[]>([]);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);

  // Side drawers for Phase 3 Memory & Summary
  const [drawerMode, setDrawerMode] = useState<'none' | 'memory' | 'summary'>('none');
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [loadingMemories, setLoadingMemories] = useState(false);
  const [summaryData, setSummaryData] = useState<{ summary: string; latestRun: Record<string, unknown> | null } | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadConversations = useCallback(async (q = '') => {
    setLoadingList(true);
    try {
      const res = await api.get('/conversations', { params: q ? { search: q } : {} });
      setConversations(res.data.conversations ?? []);
      return res.data.conversations as ConversationItem[];
    } catch (err) {
      pushToast(extractApiError(err), 'error');
      return [];
    } finally {
      setLoadingList(false);
    }
  }, [pushToast]);

  const loadMessages = useCallback(async (convoId: number) => {
    setLoadingMsgs(true);
    setFollowUps([]);
    setLastTicketNotice(null);
    try {
      const res = await api.get(`/conversations/${convoId}/messages`);
      setActiveConvo(res.data.conversation);
      const list = (res.data.messages ?? []) as ChatMessage[];
      setMessages(list);
      setLanguage(res.data.conversation.language || 'en');
      // Hydrate latest follow-up suggestions from last AI message metadata
      const lastAi = [...list].reverse().find((m) => m.senderRole === 'ai_demo');
      const meta = lastAi?.metadata as { followUpSuggestions?: string[]; createdTicket?: CreatedTicketNotice } | undefined;
      if (meta?.followUpSuggestions?.length) setFollowUps(meta.followUpSuggestions);
      if (meta?.createdTicket) setLastTicketNotice(meta.createdTicket);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoadingMsgs(false);
    }
  }, [pushToast]);

  const loadMemories = useCallback(async () => {
    setLoadingMemories(true);
    try {
      const res = await api.get('/memory');
      setMemories(res.data.memories ?? []);
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setLoadingMemories(false);
    }
  }, [pushToast]);

  const loadSummary = useCallback(async (convoId: number) => {
    try {
      const res = await api.get(`/agent-chat/${convoId}/summary`);
      setSummaryData({ summary: res.data.summary, latestRun: res.data.latestRun });
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  }, [pushToast]);

  // WebSocket live updates (idempotent deduplication by message ID)
  const { connected, send: wsSend } = useWebSocket((event, payload) => {
    if (event === 'message:created') {
      const incoming = payload as ChatMessage;
      if (activeConvo && incoming.conversationId === activeConvo.id) {
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        setRemoteTypingName(null);
      }
    } else if (event === 'typing:start') {
      const info = payload as { conversationId: number; fullName: string; userId: number };
      if (activeConvo && info.conversationId === activeConvo.id && info.userId !== user?.id) {
        setRemoteTypingName(info.fullName);
      }
    } else if (event === 'typing:stop') {
      setRemoteTypingName(null);
    } else if (event === 'conversation:updated') {
      const updated = payload as ConversationItem;
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)),
      );
      if (activeConvo && activeConvo.id === updated.id) {
        setActiveConvo((prev) => (prev ? { ...prev, ...updated } : prev));
      }
    }
  });

  useEffect(() => {
    const initialId = Number(searchParams.get('id'));
    loadConversations().then((list) => {
      if (initialId && list.some((c) => c.id === initialId)) {
        loadMessages(initialId);
      } else if (list.length > 0 && !activeConvo) {
        loadMessages(list[0].id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeConvo && connected) {
      wsSend({ event: 'join:conversation', conversationId: activeConvo.id });
      return () => {
        wsSend({ event: 'leave:conversation', conversationId: activeConvo.id });
      };
    }
  }, [activeConvo?.id, connected]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingContent, streamStatus, remoteTypingName]);

  const handleSearchChange = (val: string) => {
    setSearch(val);
    void loadConversations(val);
  };

  const handleNewConversation = async () => {
    try {
      const res = await api.post('/conversations', { language });
      const created = res.data.conversation as ConversationItem;
      setConversations((prev) => [created, ...prev]);
      setActiveConvo(created);
      setMessages([]);
      setFollowUps([]);
      setLastTicketNotice(null);
      setSearchParams({ id: String(created.id) });
      pushToast('Started a new conversation.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const runAgentStream = async (overrideText?: string, skipCustomerInsert = false) => {
    const content = (overrideText ?? draft).trim();
    if (!content || sending) return;

    setSending(true);
    if (!skipCustomerInsert) setDraft('');
    setStreamStatus('Initializing autonomous agent...');
    setStreamingContent('');
    setStreamingCitations([]);
    setFollowUps([]);

    try {
      let targetId = activeConvo?.id;
      if (!targetId) {
        const res = await api.post('/conversations', { title: content.slice(0, 56), language });
        const created = res.data.conversation as ConversationItem;
        setActiveConvo(created);
        setConversations((prev) => [created, ...prev]);
        targetId = created.id;
      }

      const token = getAuthToken();
      const resp = await fetch('/api/agent-chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          conversationId: targetId,
          content,
          language,
          attachmentIds: skipCustomerInsert ? [] : pendingAttachments.map((a) => a.id),
          skipCustomerInsert,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({ error: 'Unable to reach AI agent.' }));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      setPendingAttachments([]);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const rawEvent = buffer.slice(0, sepIndex).trim();
          buffer = buffer.slice(sepIndex + 2);
          sepIndex = buffer.indexOf('\n\n');
          if (!rawEvent) continue;

          const lines = rawEvent.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event:'));
          const dataLine = lines.find((l) => l.startsWith('data:'));
          const eventName = eventLine ? eventLine.replace('event:', '').trim() : 'message';
          const dataRaw = dataLine ? dataLine.replace('data:', '').trim() : '{}';

          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(dataRaw) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (eventName === 'user_message') {
            const um = payload.message as ChatMessage;
            const newTitle = payload.conversationTitle as string | undefined;
            setMessages((prev) => (prev.some((m) => m.id === um.id) ? prev : [...prev, um]));
            if (newTitle) {
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetId ? { ...c, title: newTitle, lastMessageAt: new Date().toISOString() } : c,
                ),
              );
              setActiveConvo((prev) => (prev ? { ...prev, title: newTitle } : prev));
            }
          } else if (eventName === 'status') {
            setStreamStatus(String(payload.label || 'Processing...'));
          } else if (eventName === 'citations') {
            setStreamingCitations((payload.citations as CitationItem[]) ?? []);
          } else if (eventName === 'token') {
            setStreamingContent((prev) => prev + String(payload.delta ?? ''));
          } else if (eventName === 'ticket_created') {
            const tk = payload.ticket as CreatedTicketNotice;
            setLastTicketNotice(tk);
            setActiveConvo((prev) => (prev ? { ...prev, status: 'escalated', channel: 'human_agent' } : prev));
            pushToast(`Escalation ticket ${tk.ticketCode} created automatically.`, 'info');
          } else if (eventName === 'agent_meta') {
            const aiMsg = payload.aiMessage as ChatMessage | undefined;
            if (aiMsg) {
              setMessages((prev) => (prev.some((m) => m.id === aiMsg.id) ? prev : [...prev, aiMsg]));
            }
            setStreamingContent('');
            setStreamingCitations([]);
            setFollowUps((payload.followUpSuggestions as string[]) ?? []);
            if (drawerMode === 'memory') void loadMemories();
            if (drawerMode === 'summary' && targetId) void loadSummary(targetId);
          } else if (eventName === 'error') {
            pushToast(String(payload.error || 'Agent error'), 'error');
          }
        }
      }
    } catch (err) {
      if (!skipCustomerInsert) setDraft(content);
      pushToast(extractApiError(err), 'error');
    } finally {
      setSending(false);
      setStreamStatus(null);
      setStreamingContent('');
      setStreamingCitations([]);
    }
  };

  const handleRegenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.senderRole === 'customer');
    if (lastUser) {
      void runAgentStream(lastUser.content, true);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await api.post('/uploads', formData);
      setPendingAttachments((prev) => [...prev, res.data.attachment]);
      pushToast(`Attached "${file.name}".`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast('Response copied to clipboard.', 'success');
    } catch {
      pushToast('Could not copy response.', 'error');
    }
  };

  const handleReaction = async (msgId: number, reaction: 'like' | 'dislike') => {
    const current = messages.find((m) => m.id === msgId)?.reaction;
    const next = current === reaction ? null : reaction;
    setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, reaction: next } : m)));
    try {
      await api.patch(`/messages/${msgId}/reaction`, { reaction: next });
    } catch {
      setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, reaction: current ?? null } : m)));
    }
  };

  const handleEscalate = async () => {
    if (!activeConvo) return;
    try {
      const res = await api.post(`/conversations/${activeConvo.id}/escalate`);
      setActiveConvo(res.data.conversation);
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvo.id ? { ...c, ...res.data.conversation } : c)),
      );
      if (res.data.systemMessage) {
        setMessages((prev) =>
          prev.some((m) => m.id === res.data.systemMessage.id) ? prev : [...prev, res.data.systemMessage],
        );
      }
      pushToast('Connected to human support queue.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDeleteMemory = async (memId: number) => {
    try {
      await api.delete(`/memory/${memId}`);
      setMemories((prev) => prev.filter((m) => m.id !== memId));
      pushToast('Memory entry removed.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleClearMemory = async () => {
    try {
      await api.delete('/memory');
      setMemories([]);
      pushToast('All your AI memory entries were deleted.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleRenameSubmit = async (id: number) => {
    const title = renameText.trim();
    if (!title) return;
    try {
      await api.patch(`/conversations/${id}`, { title });
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
      if (activeConvo?.id === id) setActiveConvo((prev) => (prev ? { ...prev, title } : prev));
      setRenamingId(null);
      pushToast('Conversation renamed.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmId) return;
    try {
      await api.delete(`/conversations/${deleteConfirmId}`);
      const remaining = conversations.filter((c) => c.id !== deleteConfirmId);
      setConversations(remaining);
      if (activeConvo?.id === deleteConfirmId) {
        if (remaining.length) {
          void loadMessages(remaining[0].id);
        } else {
          setActiveConvo(null);
          setMessages([]);
        }
      }
      setDeleteConfirmId(null);
      pushToast('Conversation deleted.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    }
  };

  const toggleDrawer = (mode: 'memory' | 'summary') => {
    if (drawerMode === mode) {
      setDrawerMode('none');
      return;
    }
    setDrawerMode(mode);
    if (mode === 'memory') void loadMemories();
    if (mode === 'summary' && activeConvo) void loadSummary(activeConvo.id);
  };

  return (
    <PortalLayout
      pageTitle="Autonomous AI Chat"
      pageSection={user?.role === 'customer' ? 'Customer Portal' : 'Chat Workbench'}
    >
      <div className="flex h-[calc(100vh-4rem)] overflow-hidden">
        {/* Conversation History Sidebar */}
        <aside className="hidden md:flex w-72 lg:w-76 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] shrink-0">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <button
              type="button"
              onClick={handleNewConversation}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-sm font-medium text-white transition-colors"
            >
              <Plus className="h-4 w-4" />
              New conversation
            </button>
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search conversations"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {loadingList ? (
              <div className="p-4 text-sm text-slate-500">Loading conversations...</div>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No matching conversations.
              </div>
            ) : (
              conversations.map((c) => {
                const isActive = activeConvo?.id === c.id;
                return (
                  <div
                    key={c.id}
                    className={`group px-3 py-3 transition-colors ${
                      isActive
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    {renamingId === c.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSubmit(c.id);
                          }}
                          aria-label="Rename conversation"
                          className="flex-1 min-w-0 rounded border border-blue-500 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                        />
                        <button type="button" onClick={() => handleRenameSubmit(c.id)} aria-label="Save name" className="text-emerald-600 p-1">
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => setRenamingId(null)} aria-label="Cancel rename" className="text-slate-400 p-1">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSearchParams({ id: String(c.id) });
                            void loadMessages(c.id);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {c.title}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            {c.channel === 'human_agent' ? 'Human Agent' : 'AI Agent'} · {formatRelativeTime(c.lastMessageAt)}
                          </p>
                        </button>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            aria-label={`Rename "${c.title}"`}
                            onClick={() => {
                              setRenamingId(c.id);
                              setRenameText(c.title);
                            }}
                            className="p-1 text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete "${c.title}"`}
                            onClick={() => setDeleteConfirmId(c.id)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Chat Thread */}
        <section className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-[#090D16]">
          {/* Chat Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623]">
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">
                {activeConvo?.title || 'Start a new conversation'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeConvo?.channel === 'human_agent'
                  ? 'Live human support handover active'
                  : 'Phase 4 Voice, Multilingual & Autonomous RAG Agent'}
                {connected ? ' · Live sync' : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => toggleDrawer('memory')}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  drawerMode === 'memory'
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                AI Memory
              </button>
              <button
                type="button"
                onClick={() => toggleDrawer('summary')}
                disabled={!activeConvo}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  drawerMode === 'summary'
                    ? 'border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Summary
              </button>
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                <Globe className="h-3.5 w-3.5 text-slate-400" />
                <select
                  id="chat-lang"
                  aria-label="Language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="bg-transparent text-xs font-medium focus:outline-none"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code} className="bg-white dark:bg-slate-900">
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              {user?.role === 'customer' && activeConvo?.channel !== 'human_agent' && (
                <button
                  type="button"
                  onClick={handleEscalate}
                  disabled={!activeConvo}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 hover:bg-violet-100 dark:hover:bg-violet-900/50 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300 transition-colors whitespace-nowrap"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  Human Agent
                </button>
              )}
            </div>
          </div>

          {/* Messages Viewport */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
            <div className="mx-auto max-w-3xl space-y-5">
              {lastTicketNotice && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-4 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                    <Ticket className="h-4 w-4 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">
                        Escalation Ticket {lastTicketNotice.ticketCode} Created ({lastTicketNotice.priority.toUpperCase()})
                      </p>
                      <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                        {lastTicketNotice.reason}
                        {lastTicketNotice.assignedAgentName ? ` Assigned to ${lastTicketNotice.assignedAgentName}.` : ''}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/customer/tickets"
                    className="text-xs font-semibold text-amber-900 dark:text-amber-200 underline shrink-0"
                  >
                    View tickets
                  </Link>
                </div>
              )}

              {loadingMsgs ? (
                <div className="flex items-center justify-center py-12 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading messages...
                </div>
              ) : messages.length === 0 ? (
                <div className="py-10 text-center">
                  <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
                    ResolveAI Autonomous Support
                  </h2>
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                    Ask about policies, returns, refunds, warranties, or your sandbox orders (e.g. <span className="font-mono">ORD-4821</span>). Responses cite grounded fictional demonstration policies and escalate automatically when needed.
                  </p>
                  <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                    {SUGGESTED_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => runAgentStream(prompt)}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] hover:border-blue-400 dark:hover:border-blue-500 p-4 text-sm text-slate-700 dark:text-slate-300 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isMine =
                    (user?.role === 'customer' && msg.senderRole === 'customer') ||
                    (user?.role !== 'customer' && msg.senderRole === 'agent');
                  const isSystem = msg.senderRole === 'system';
                  const meta = (msg.metadata ?? {}) as {
                    confidenceScore?: number;
                    routingDecision?: string;
                    citations?: CitationItem[];
                    safetyFlags?: string[];
                    provider?: string;
                    modelName?: string;
                    isLiveModel?: boolean;
                  };
                  const isLastAi =
                    !isMine &&
                    msg.senderRole === 'ai_demo' &&
                    idx === messages.length - 1;

                  if (isSystem) {
                    return (
                      <div key={msg.id} className="text-center">
                        <span className="text-xs text-slate-500 dark:text-slate-400">{msg.content}</span>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium">
                          {msg.senderRole === 'ai_demo'
                            ? meta.isLiveModel
                              ? `ResolveAI · ${meta.modelName || 'LLM'}`
                              : 'ResolveAI · Grounded Evidence'
                            : msg.senderName || msg.senderRole}
                        </span>
                        {typeof meta.confidenceScore === 'number' && (
                          <span className="font-mono tabular-nums text-[11px] rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 bg-white dark:bg-slate-900">
                            {Math.round(meta.confidenceScore * 100)}% · {meta.routingDecision || 'answer'}
                          </span>
                        )}
                        {meta.safetyFlags && meta.safetyFlags.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                            <ShieldCheck className="h-3 w-3" />
                            Protected
                          </span>
                        )}
                        <span className="tabular-nums">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                          isMine
                            ? 'bg-blue-600 text-white'
                            : msg.senderRole === 'ai_demo'
                              ? 'border border-violet-200 dark:border-violet-900/70 bg-white dark:bg-[#0F1623] text-slate-800 dark:text-slate-200'
                              : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {msg.content}
                      </div>

                      {/* Source Citations */}
                      {meta.citations && meta.citations.length > 0 && (
                        <div className="mt-2 max-w-[85%] rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-2.5 space-y-1.5">
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            <BookOpen className="h-3 w-3" />
                            Source Citations ({meta.citations.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {meta.citations.map((cit, ci) => (
                              <span
                                key={`${msg.id}-cit-${ci}`}
                                className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-300"
                                title={cit.snippet}
                              >
                                {cit.documentName} · {cit.section} (p.{cit.pageNumber})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {!isMine && (
                        <div className="mt-1.5 flex items-center gap-2 text-slate-400">
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.content)}
                            aria-label="Copy response"
                            className="hover:text-slate-700 dark:hover:text-slate-200 p-1"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!window.speechSynthesis) {
                                pushToast('Text-to-speech unavailable in this browser.', 'info');
                                return;
                              }
                              window.speechSynthesis.cancel();
                              const utter = new SpeechSynthesisUtterance(msg.content);
                              utter.lang =
                                language === 'te'
                                  ? 'te-IN'
                                  : language === 'hi'
                                    ? 'hi-IN'
                                    : language === 'ta'
                                      ? 'ta-IN'
                                      : language === 'es'
                                        ? 'es-ES'
                                        : language === 'fr'
                                          ? 'fr-FR'
                                          : language === 'de'
                                            ? 'de-DE'
                                            : 'en-US';
                              window.speechSynthesis.speak(utter);
                            }}
                            aria-label="Read response aloud"
                            className="hover:text-blue-600 dark:hover:text-blue-400 p-1"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReaction(msg.id, 'like')}
                            aria-label="Like response"
                            className={`p-1 transition-colors ${
                              msg.reaction === 'like'
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReaction(msg.id, 'dislike')}
                            aria-label="Dislike response"
                            className={`p-1 transition-colors ${
                              msg.reaction === 'dislike'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                          </button>
                          {isLastAi && (
                            <button
                              type="button"
                              onClick={handleRegenerate}
                              disabled={sending}
                              aria-label="Regenerate response"
                              className="inline-flex items-center gap-1 hover:text-blue-600 dark:hover:text-blue-400 p-1 text-xs"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Regenerate
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* Live Streaming Bubble */}
              {(streamingContent || streamStatus) && (
                <div className="flex flex-col items-start">
                  <div className="mb-1 flex items-center gap-2 text-xs text-blue-600 dark:text-blue-400">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{streamStatus || 'Streaming grounded answer...'}</span>
                  </div>
                  {streamingContent && (
                    <div className="max-w-[85%] rounded-2xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-[#0F1623] px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                      {streamingContent}
                    </div>
                  )}
                  {streamingCitations.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {streamingCitations.map((c, idx) => (
                        <span
                          key={`sc-${idx}`}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                        >
                          {c.documentName} · {c.section}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {remoteTypingName && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{remoteTypingName} is typing...</span>
                </div>
              )}

              {/* Follow-up Suggestions */}
              {!sending && followUps.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {followUps.map((fup) => (
                    <button
                      key={fup}
                      type="button"
                      onClick={() => runAgentStream(fup)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1623] hover:border-blue-400 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      {fup}
                    </button>
                  ))}
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>

          {/* Composer */}
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] px-4 sm:px-8 py-3">
            <div className="mx-auto max-w-3xl">
              {voicePanelOpen && (
                <VoiceChatPanel
                  language={language}
                  onLanguageDetected={(detected) => setLanguage(detected)}
                  onSendTranscript={(text) => {
                    void runAgentStream(text);
                  }}
                  latestAiReply={[...messages].reverse().find((m) => m.senderRole === 'ai_demo')?.content ?? null}
                  onClose={() => setVoicePanelOpen(false)}
                />
              )}
              {pendingAttachments.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                  {pendingAttachments.map((att) => (
                    <span key={att.id} className="inline-flex items-center gap-1.5">
                      <Paperclip className="h-3 w-3" />
                      {att.originalFilename}
                      <button
                        type="button"
                        aria-label={`Remove ${att.originalFilename}`}
                        onClick={() =>
                          setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                        }
                        className="text-slate-400 hover:text-rose-500"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 focus-within:ring-2 focus-within:ring-blue-600">
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={handleFileUpload}
                  className="hidden"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv,.md"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach file"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVoicePanelOpen((v) => !v);
                    if (listening) setListening(false);
                  }}
                  aria-label={voicePanelOpen ? 'Hide voice studio' : 'Open voice studio'}
                  title="Voice Interaction (EN / Telugu / Hindi / Tamil)"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    voicePanelOpen || listening
                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400'
                      : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (activeConvo && connected) {
                      wsSend({ event: 'typing:start', conversationId: activeConvo.id });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void runAgentStream();
                    }
                  }}
                  placeholder="Ask a question or order # (ORD-4821)..."
                  aria-label="Message input"
                  className="flex-1 resize-none bg-transparent py-2 text-sm focus:outline-none max-h-32 truncate"
                />
                <button
                  type="button"
                  disabled={sending || !draft.trim()}
                  onClick={() => runAgentStream()}
                  aria-label="Send message"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white transition-colors"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Optional Right Drawer: Customer Memory / Conversation Summary */}
        {drawerMode !== 'none' && (
          <aside className="w-80 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] flex flex-col shrink-0">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold">
                {drawerMode === 'memory' ? 'Your AI Memory' : 'Conversation Summary'}
              </h3>
              <button
                type="button"
                onClick={() => setDrawerMode('none')}
                aria-label="Close panel"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {drawerMode === 'memory' ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Strictly isolated to your account. Delete individual items or clear all saved AI memory anytime.
                </p>
                {loadingMemories ? (
                  <p className="text-xs text-slate-500">Loading memory...</p>
                ) : memories.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No saved memory items yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {memories.map((m) => (
                      <li
                        key={m.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3 space-y-1"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-mono font-medium text-blue-700 dark:text-blue-400 truncate">
                            {m.memoryKey}
                          </span>
                          <button
                            type="button"
                            aria-label={`Delete memory ${m.memoryKey}`}
                            onClick={() => handleDeleteMemory(m.id)}
                            className="text-slate-400 hover:text-rose-600 shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300">{m.memoryValue}</p>
                        <p className="text-[10px] text-slate-400 capitalize">
                          {m.memoryType.replace('_', ' ')} · {m.retentionDays}d retention
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                {memories.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearMemory}
                    className="w-full rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                  >
                    Clear all my AI memory
                  </button>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3">
                  <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
                    Current Summary
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {summaryData?.summary || 'Send a message to generate a live summary.'}
                  </p>
                </div>
                {summaryData?.latestRun && (
                  <div className="space-y-2 text-xs">
                    <p className="font-semibold text-slate-600 dark:text-slate-300">Latest Agent Run</p>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 font-mono text-[11px] tabular-nums">
                      <p>Intent: {String(summaryData.latestRun.intent ?? '-')}</p>
                      <p>Category: {String(summaryData.latestRun.category ?? '-')}</p>
                      <p>Priority: {String(summaryData.latestRun.priority ?? '-')}</p>
                      <p>Routing: {String(summaryData.latestRun.routingDecision ?? '-')}</p>
                      <p>Confidence: {Math.round(Number(summaryData.latestRun.confidenceScore ?? 0) * 100)}%</p>
                      <p>Latency: {Math.round(Number(summaryData.latestRun.latencyMs ?? 0))} ms</p>
                      <p>
                        Tokens: {Number(summaryData.latestRun.promptTokens ?? 0)} in /{' '}
                        {Number(summaryData.latestRun.completionTokens ?? 0)} out
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      {deleteConfirmId !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-convo-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <h3 id="del-convo-title" className="font-display text-base font-semibold">
              Delete conversation?
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              All messages in this thread will be permanently removed from PostgreSQL.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3.5 py-2 text-sm font-medium text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </PortalLayout>
  );
};
