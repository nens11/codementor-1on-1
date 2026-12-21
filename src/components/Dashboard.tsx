import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Link2,
  LogOut,
  Moon,
  Plus,
  Search,
  Sun,
  UserCog,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import {
  SUPPORTED_LANGUAGES,
  type SessionStatus,
  type SessionSummary,
  type SupportedLanguage,
  type UserProfile,
} from '../types';

interface DashboardProps {
  profile: UserProfile;
  sessions: SessionSummary[];
  loading: boolean;
  error: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onCreateSession: (params: {
    title: string;
    language: SupportedLanguage;
    durationMinutes: number;
    scheduledAt: string;
  }) => Promise<SessionSummary>;
  onOpenSession: (sessionId: string) => void;
  onEditRole: () => void;
  onSignOut: () => Promise<void>;
}

const DURATION_OPTIONS = [30, 45, 60, 90];

function extractSessionId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/session\/([a-zA-Z0-9_-]+)/);
  if (match) return match[1];
  return trimmed;
}

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultScheduleValue(): string {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  d.setSeconds(0, 0);
  return toLocalInputValue(d);
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusMeta(status: SessionStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'active':
      return { label: 'Active', colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'scheduled':
      return { label: 'Scheduled', colorClass: 'text-amber-600 dark:text-amber-400' };
    case 'ended':
      return { label: 'Ended', colorClass: 'text-slate-500 dark:text-slate-400' };
  }
}

export function Dashboard({
  profile,
  sessions,
  loading,
  error,
  theme,
  onToggleTheme,
  onCreateSession,
  onOpenSession,
  onEditRole,
  onSignOut,
}: DashboardProps) {
  const [filter, setFilter] = useState<'all' | SessionStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newLanguage, setNewLanguage] = useState<SupportedLanguage>('javascript');
  const [newDuration, setNewDuration] = useState<number>(45);
  const [newScheduledAt, setNewScheduledAt] = useState<string>(defaultScheduleValue());
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (filter !== 'all' && s.status !== filter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.mentorName.toLowerCase().includes(q) ||
        (s.studentName ?? '').toLowerCase().includes(q) ||
        s.language.toLowerCase().includes(q)
      );
    });
  }, [sessions, filter, searchQuery]);

  const counts = useMemo(() => {
    let active = 0;
    let scheduled = 0;
    let ended = 0;
    for (const s of sessions) {
      if (s.status === 'active') active++;
      else if (s.status === 'scheduled') scheduled++;
      else ended++;
    }
    return { total: sessions.length, active, scheduled, ended };
  }, [sessions]);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // A full invite link from another site (for example the live site while this is localhost):
    // open it on its own site, because each site has its own database.
    try {
      const pasted = new URL(joinInput.trim());
      if (
        /^\/session\/[a-zA-Z0-9_-]+\/?$/.test(pasted.pathname) &&
        pasted.origin !== window.location.origin
      ) {
        window.location.assign(pasted.toString());
        return;
      }
    } catch {
      // Not a full link: treat it as a room ID below.
    }

    const id = extractSessionId(joinInput);
    if (!id || !/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      setJoinError('Enter a valid session link or room ID.');
      return;
    }
    setJoinError(null);
    onOpenSession(id);
  };

  const handleCopyLink = async (sessionId: string) => {
    const url = `${window.location.origin}/session/${sessionId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(sessionId);
      setTimeout(() => setCopiedId((prev) => (prev === sessionId ? null : prev)), 2000);
    } catch {
      // Clipboard fallback ignored if blocked by browser policy
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (trimmed.length < 3) {
      setCreateError('Session title must be at least 3 characters.');
      return;
    }
    const picked = new Date(newScheduledAt);
    if (!newScheduledAt || Number.isNaN(picked.getTime())) {
      setCreateError('Please choose the date and time for the session.');
      return;
    }
    if (picked.getTime() < Date.now() - 60 * 1000) {
      setCreateError('Session time cannot be in the past.');
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      const created = await onCreateSession({
        title: trimmed,
        language: newLanguage,
        durationMinutes: newDuration,
        scheduledAt: picked.toISOString(),
      });
      setShowCreateModal(false);
      setNewTitle('');
      onOpenSession(created.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create session.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      {/* Top Bar Contract: Brand | Nav Links | Primary Action */}
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 shrink-0">
          <Code2 className="w-5 h-5 text-blue-600 dark:text-blue-500" />
          <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            CodeMentor 1-on-1
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === 'all'
                ? 'text-slate-900 dark:text-white font-medium'
                : 'hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Sessions
          </button>
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === 'active'
                ? 'text-slate-900 dark:text-white font-medium'
                : 'hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Active
          </button>
          <button
            type="button"
            onClick={onEditRole}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Role ({profile.role === 'mentor' ? 'Admin · Mentor' : 'User · Student'})
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign Out
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {profile.role === 'mentor' ? (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Session
            </button>
          ) : (
            <button
              type="button"
              onClick={onEditRole}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCog className="w-4 h-4" />
              Switch Role
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 lg:px-10 py-8 space-y-8">
        {/* Workspace Header + Join by Link */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800/80">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {profile.displayName} <span aria-hidden="true">·</span>{' '}
              {profile.role === 'mentor' ? 'Admin (Mentor)' : 'User (Student)'}{' '}
              <span aria-hidden="true">·</span> {profile.email}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
              Mentorship Sessions
            </h1>
          </div>

          <form onSubmit={handleJoinSubmit} className="w-full lg:w-auto flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 lg:w-80">
                <Link2 className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => {
                    setJoinInput(e.target.value);
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="Paste session link or room ID..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
              >
                Join
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            {joinError && <p className="text-xs text-red-600 dark:text-red-400">{joinError}</p>}
          </form>
        </section>

        {/* Compact Summary Row */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800/80 rounded-lg px-4 py-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Sessions</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-white font-mono tabular-nums mt-1">
              {counts.total}
            </div>
          </div>
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800/80 rounded-lg px-4 py-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active Now</div>
            <div className="text-xl font-semibold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-1">
              {counts.active}
            </div>
          </div>
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800/80 rounded-lg px-4 py-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Scheduled</div>
            <div className="text-xl font-semibold text-amber-600 dark:text-amber-400 font-mono tabular-nums mt-1">
              {counts.scheduled}
            </div>
          </div>
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800/80 rounded-lg px-4 py-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Completed</div>
            <div className="text-xl font-semibold text-slate-700 dark:text-slate-300 font-mono tabular-nums mt-1">
              {counts.ended}
            </div>
          </div>
        </section>

        {error && (
          <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/70 text-sm text-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        {/* Filter & Search Toolbar */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 self-start">
              {(['all', 'active', 'scheduled', 'ended'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    filter === tab
                      ? 'bg-slate-900 text-white dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, room ID, participant..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Sessions Table */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800/80 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-12 rounded-lg bg-slate-200/70 dark:bg-slate-800/50 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredSessions.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <p className="text-base font-medium text-slate-900 dark:text-white">
                  {sessions.length === 0
                    ? 'No mentorship sessions yet'
                    : 'No sessions match this filter'}
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  {profile.role === 'mentor'
                    ? 'Create a 1-on-1 session to generate a shareable room link with Monaco Editor, live chat, and WebRTC video.'
                    : 'Ask your mentor for a session link or room ID and paste it above to join your 1-on-1 session.'}
                </p>
                {profile.role === 'mentor' && sessions.length === 0 && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(true)}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Schedule First Session
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Session</th>
                      <th className="py-3 px-4">Language</th>
                      <th className="py-3 px-4">Participants</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Duration</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-sm">
                    {filteredSessions.map((session) => {
                      const statusMeta = getStatusMeta(session.status);
                      const langLabel =
                        SUPPORTED_LANGUAGES.find((l) => l.value === session.language)?.label ??
                        session.language;
                      return (
                        <tr
                          key={session.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {session.title}
                            </div>
                            <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                              {session.id} <span aria-hidden="true">·</span>{' '}
                              {formatDate(session.scheduledAt ?? session.createdAt)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {langLabel}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="text-slate-800 dark:text-slate-200">
                              {session.mentorName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {session.studentName
                                ? `Student: ${session.studentName}`
                                : 'Waiting for student'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className={`font-medium ${statusMeta.colorClass}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {session.durationMinutes} min
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              {session.status !== 'ended' && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(session.id)}
                                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-xs text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                                  title="Copy shareable session link"
                                >
                                  {copiedId === session.id ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      Copy Link
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenSession(session.id)}
                                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                  session.status === 'ended'
                                    ? 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                                }`}
                              >
                                {session.status === 'ended' ? 'View Read-Only' : 'Open Room'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Mobile account actions */}
        <div className="md:hidden flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800/80 text-sm text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={onEditRole}
            className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            Role: {profile.role === 'mentor' ? 'Admin (Mentor)' : 'User (Student)'}
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </main>

      {/* Create Session Modal (Mentor only) */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 dark:bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-session-heading"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2
                id="create-session-heading"
                className="text-lg font-semibold text-slate-900 dark:text-white"
              >
                Schedule 1-on-1 Session
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/70 text-sm text-red-700 dark:text-red-200">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="session-title"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Session Topic
                </label>
                <input
                  id="session-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., React Hooks & Async Patterns"
                  maxLength={120}
                  required
                  className="w-full px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label
                  htmlFor="session-time"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Date &amp; Time (your device time)
                </label>
                <input
                  id="session-time"
                  type="datetime-local"
                  value={newScheduledAt}
                  min={toLocalInputValue(new Date())}
                  onChange={(e) => setNewScheduledAt(e.target.value)}
                  required
                  className="w-full px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="session-lang"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Language
                  </label>
                  <select
                    id="session-lang"
                    value={newLanguage}
                    onChange={(e) => setNewLanguage(e.target.value as SupportedLanguage)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.value} value={lang.value}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="session-duration"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Duration
                  </label>
                  <select
                    id="session-duration"
                    value={newDuration}
                    onChange={(e) => setNewDuration(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                  >
                    {DURATION_OPTIONS.map((mins) => (
                      <option key={mins} value={mins}>
                        {mins} minutes
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition-colors cursor-pointer"
                >
                  {creating ? 'Creating...' : 'Create & Enter Room'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
