import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Moon,
  Play,
  Square,
  Sun,
  Users,
} from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { authFetch, getAuthToken } from '../lib/firebase';
import type { ThemeMode } from '../hooks/useTheme';
import { SharedCodeEditor } from './SharedCodeEditor';
import { VideoCallPanel } from './VideoCallPanel';
import { SessionChat } from './SessionChat';
import {
  SUPPORTED_LANGUAGES,
  type ChatMessage,
  type CodeSnapshot,
  type ParticipantPresence,
  type SessionDetail,
  type SessionStatus,
  type SupportedLanguage,
  type UserProfile,
} from '../types';

interface SessionPreview {
  id: string;
  title: string;
  language: SupportedLanguage;
  status: SessionStatus;
  durationMinutes: number;
  mentorName: string;
  hasStudent: boolean;
}

interface SessionRoomProps {
  sessionId: string;
  profile: UserProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onBackToDashboard: () => void;
}

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SessionRoom({
  sessionId,
  profile,
  theme,
  onToggleTheme,
  onBackToDashboard,
}: SessionRoomProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [preview, setPreview] = useState<SessionPreview | null>(null);
  const [joining, setJoining] = useState(false);

  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [participants, setParticipants] = useState<ParticipantPresence[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [updatingLifecycle, setUpdatingLifecycle] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const latestCodeRef = useRef<string>('');

  const loadSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load session.');
      }
      if (data.authorized && data.session) {
        setSession(data.session);
        setPreview(null);
        latestCodeRef.current = data.session.codeContent ?? '';
      } else if (data.preview) {
        setPreview(data.preview);
        setSession(null);
      } else {
        throw new Error('Session data unavailable.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load session.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const isAuthorized = Boolean(session);
  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    let client: Socket | null = null;

    (async () => {
      try {
        await getAuthToken();
        if (!active) return;

        client = io(window.location.origin, {
          auth: (cb) => {
            getAuthToken()
              .then((freshToken) => cb({ token: freshToken }))
              .catch(() => cb({ token: '' }));
          },
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
        });

        client.on('connect', () => {
          setSocketConnected(true);
          client?.emit('session:join', { sessionId });
        });

        client.on('disconnect', () => {
          setSocketConnected(false);
        });

        client.on('presence:update', (list: ParticipantPresence[]) => {
          setParticipants(list);
        });

        client.on('chat:message', (msg: ChatMessage) => {
          setSession((prev) => {
            if (!prev) return prev;
            if (prev.messages.some((m) => m.id === msg.id)) return prev;
            return { ...prev, messages: [...prev.messages, msg] };
          });
        });

        client.on('editor:language', (payload: { language: SupportedLanguage }) => {
          setSession((prev) => (prev ? { ...prev, language: payload.language } : prev));
        });

        client.on('session:updated', (updated: SessionDetail) => {
          if (updated.status === 'ended') {
            latestCodeRef.current = updated.codeContent ?? latestCodeRef.current;
          }
          setSession((prev) => {
            if (!prev) return updated;
            const merged = new Map<number, ChatMessage>();
            for (const m of prev.messages) merged.set(m.id, m);
            for (const m of updated.messages) merged.set(m.id, m);
            return {
              ...updated,
              messages: Array.from(merged.values()).sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
              ),
            };
          });
        });

        client.on('session:snapshot', (snapshot: CodeSnapshot) => {
          setSession((prev) => {
            if (!prev) return prev;
            if (prev.snapshots.some((s) => s.id === snapshot.id)) return prev;
            return { ...prev, snapshots: [snapshot, ...prev.snapshots] };
          });
        });

        client.on('session:error', (payload: { message?: string }) => {
          if (payload?.message) {
            setError(payload.message);
          }
        });

        setSocket(client);
      } catch (err) {
        console.error('Socket initialization failed:', err);
      }
    })();

    return () => {
      active = false;
      if (client) {
        client.disconnect();
      }
      setSocket(null);
      setSocketConnected(false);
    };
  }, [isAuthorized, sessionId]);

  useEffect(() => {
    if (!session || session.status !== 'active' || !session.startedAt) {
      setRemainingSeconds(null);
      return;
    }
    const endMs = new Date(session.startedAt).getTime() + session.durationMinutes * 60 * 1000;
    const tick = () => {
      setRemainingSeconds(Math.max(0, Math.floor((endMs - Date.now()) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [session?.status, session?.startedAt, session?.durationMinutes]);

  // Live clock: Start button unlocks exactly at the scheduled time
  useEffect(() => {
    if (!session || session.status !== 'scheduled') return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session?.status]);

  const handleJoinSession = async () => {
    setJoining(true);
    setError(null);
    try {
      const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionId)}/join`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not join session.');
      }
      setSession(data.session);
      setPreview(null);
      latestCodeRef.current = data.session.codeContent ?? '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join session.');
    } finally {
      setJoining(false);
    }
  };

  const handleLifecycle = async (action: 'start' | 'end') => {
    setUpdatingLifecycle(true);
    setError(null);
    try {
      const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionId)}/${action}`, {
        method: 'POST',
        body: action === 'end' ? JSON.stringify({ code: latestCodeRef.current }) : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to ${action} session.`);
      }
      setSession(data.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} session.`);
    } finally {
      setUpdatingLifecycle(false);
    }
  };

  const handleLanguageChange = (language: SupportedLanguage) => {
    setSession((prev) => (prev ? { ...prev, language } : prev));
    socket?.emit('editor:language', { sessionId, language });
  };

  const handleSaveSnapshot = async (code: string) => {
    if (!session) return;
    const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionId)}/snapshots`, {
      method: 'POST',
      body: JSON.stringify({ language: session.language, code }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save snapshot.');
    }
    setSession((prev) => {
      if (!prev) return prev;
      if (prev.snapshots.some((s) => s.id === data.snapshot.id)) return prev;
      return { ...prev, snapshots: [data.snapshot, ...prev.snapshots] };
    });
  };

  const handleSendMessage = (content: string) => {
    socket?.emit('chat:send', { sessionId, content });
  };

  const handleCopyInviteLink = async () => {
    const url = `${window.location.origin}/session/${sessionId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 flex items-center justify-center">
        <div className="text-sm">Loading session room...</div>
      </div>
    );
  }

  if (preview && !session) {
    const langLabel =
      SUPPORTED_LANGUAGES.find((l) => l.value === preview.language)?.label ?? preview.language;
    const cannotJoin = preview.status === 'ended' || preview.hasStudent;

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col">
        <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Dashboard
          </button>
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {preview.id}
            </span>
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-6">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                1-on-1 Session Invite <span aria-hidden="true">·</span> {langLabel}{' '}
                <span aria-hidden="true">·</span> {preview.durationMinutes} min
              </p>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-1.5">
                {preview.title}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Hosted by {preview.mentorName}
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/70 text-sm text-red-700 dark:text-red-200">
                {error}
              </div>
            )}

            {preview.status === 'ended' ? (
              <div className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-300">
                This mentorship session has already ended.
              </div>
            ) : preview.hasStudent ? (
              <div className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-300">
                This 1-on-1 session already has both the mentor and student enrolled.
              </div>
            ) : (
              <button
                type="button"
                onClick={handleJoinSession}
                disabled={joining}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {joining ? 'Joining Session...' : 'Join 1-on-1 Session'}
              </button>
            )}

            {cannotJoin && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors cursor-pointer"
              >
                Return to Dashboard
              </button>
            )}
          </div>
        </main>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-6 space-y-4">
        <p className="text-base font-medium text-slate-900 dark:text-white">
          {error || 'Session not found.'}
        </p>
        <button
          type="button"
          onClick={onBackToDashboard}
          className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-sm text-white cursor-pointer"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const isMentorOwner = session.mentorId === profile.id;
  const isEnded = session.status === 'ended';
  const scheduledMs = session.scheduledAt ? new Date(session.scheduledAt).getTime() : null;
  const secondsToStart = scheduledMs !== null ? Math.ceil((scheduledMs - nowMs) / 1000) : 0;
  const tooEarly = session.status === 'scheduled' && secondsToStart > 0;
  const countdownText =
    secondsToStart >= 86400
      ? `${Math.floor(secondsToStart / 86400)}d ${Math.floor((secondsToStart % 86400) / 3600)}h`
      : formatTimer(secondsToStart);
  const scheduledLabel =
    scheduledMs !== null
      ? new Date(scheduledMs).toLocaleString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

  return (
    <div className="h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden transition-colors">
      {/* Compact Session Top Bar */}
      <header className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
            title="Back to Dashboard"
            aria-label="Back to Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {session.title}
              </h1>
              <span className="text-xs text-slate-500 font-mono shrink-0 hidden sm:inline">
                {session.id}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span
                className={
                  session.status === 'active'
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : session.status === 'scheduled'
                      ? 'text-amber-600 dark:text-amber-400 font-medium'
                      : 'text-slate-500 dark:text-slate-400 font-medium'
                }
              >
                {session.status === 'active'
                  ? 'Active'
                  : session.status === 'scheduled'
                    ? 'Scheduled'
                    : 'Ended'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">
                Mentor: {session.mentorName}
                {session.studentName ? ` / Student: ${session.studentName}` : ' / Awaiting student'}
              </span>
              {scheduledLabel && session.status === 'scheduled' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">Starts {scheduledLabel}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="hidden md:flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
            title={participants.map((p) => `${p.displayName} (${p.role})`).join(', ')}
          >
            <Users className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-mono tabular-nums">{participants.length}/2 online</span>
            {!socketConnected && (
              <span className="text-amber-600 dark:text-amber-400">(reconnecting)</span>
            )}
          </div>

          {remainingSeconds !== null && (
            <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>{formatTimer(remainingSeconds)}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {!isEnded && (
            <button
              type="button"
              onClick={handleCopyInviteLink}
              className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied Link
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </>
              )}
            </button>
          )}

          {isMentorOwner && session.status === 'scheduled' && (
            <button
              type="button"
              disabled={updatingLifecycle || tooEarly}
              title={tooEarly && scheduledLabel ? `Available at ${scheduledLabel}` : 'Start the session'}
              onClick={() => handleLifecycle('start')}
              className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {tooEarly
                ? secondsToStart > 3600
                  ? `Starts ${scheduledLabel}`
                  : `Starts in ${formatTimer(secondsToStart)}`
                : 'Start Session'}
            </button>
          )}

          {isMentorOwner && session.status === 'active' && (
            <button
              type="button"
              disabled={updatingLifecycle}
              onClick={() => handleLifecycle('end')}
              className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Square className="w-3 h-3" />
              End Session
            </button>
          )}
        </div>
      </header>

      {isEnded && (
        <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between gap-4 shrink-0">
          <span>
            This session has ended for both Mentor and Student. Editor, chat, and video are locked in
            read-only mode and this session cannot be restarted.
          </span>
          <button
            type="button"
            onClick={onBackToDashboard}
            className="px-3 py-1 rounded-md bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-medium shrink-0 cursor-pointer"
          >
            Back to Dashboard
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/70 border-b border-red-200 dark:border-red-800/80 text-xs text-red-700 dark:text-red-200 flex items-center justify-between shrink-0">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-600 dark:text-red-300 hover:text-red-900 dark:hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {session.status === 'scheduled' ? (
        <div className="flex-1 flex items-center justify-center p-6 overflow-auto">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5 text-center">
            <div className="mx-auto w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center">
              <Clock className="w-6 h-6 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Waiting Room
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{session.title}</p>
            </div>

            {scheduledLabel && (
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 px-4 py-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Scheduled for</div>
                <div className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {scheduledLabel}
                </div>
                {tooEarly && (
                  <div className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1.5">
                    Starts in {countdownText}
                  </div>
                )}
              </div>
            )}

            <p className="text-sm text-slate-600 dark:text-slate-400">
              {tooEarly
                ? 'The editor, chat and video call stay locked until the scheduled time.'
                : isMentorOwner
                  ? 'The scheduled time has arrived. Press Start Session to open the room for both of you.'
                  : 'The scheduled time has arrived. Waiting for the mentor to start the session. This page will open automatically.'}
            </p>

            <div className="flex items-center justify-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <Users className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-mono tabular-nums">{participants.length}/2 online</span>
            </div>

            {isMentorOwner && (
              <button
                type="button"
                disabled={updatingLifecycle || tooEarly}
                onClick={() => handleLifecycle('start')}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {tooEarly ? 'Start Session (locked until scheduled time)' : 'Start Session'}
              </button>
            )}
          </div>
        </div>
      ) : (
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <section className="flex-1 min-w-0 min-h-[360px] flex flex-col">
          <SharedCodeEditor
            sessionId={session.id}
            language={session.language}
            initialCode={session.codeContent}
            readOnly={isEnded}
            theme={theme}
            profile={profile}
            snapshots={session.snapshots}
            onLanguageChange={handleLanguageChange}
            onSaveSnapshot={handleSaveSnapshot}
            onCodeChange={(code) => {
              latestCodeRef.current = code;
            }}
          />
        </section>

        <aside className="w-full lg:w-[360px] xl:w-[390px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 flex flex-col min-h-0 shrink-0 max-h-[45vh] lg:max-h-none">
          <VideoCallPanel
            sessionId={session.id}
            socket={socket}
            disabled={isEnded || session.status !== 'active'}
            localName={profile.displayName}
          />
          <SessionChat
            messages={session.messages}
            currentUserId={profile.id}
            disabled={isEnded}
            onSendMessage={handleSendMessage}
          />
        </aside>
      </div>
      )}
    </div>
  );
}
