import React, { useEffect, useRef, useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { MonacoBinding } from 'y-monaco';
import { Bookmark, Check, History, RotateCcw, X } from 'lucide-react';
import { getAuthToken } from '../lib/firebase';
import type { ThemeMode } from '../hooks/useTheme';
import {
  SUPPORTED_LANGUAGES,
  type CodeSnapshot,
  type SupportedLanguage,
  type UserProfile,
} from '../types';

// Configure Monaco locally via Vite workers (no external CDN dependency)
self.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    if (label === 'json') return new jsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};
loader.config({ monaco });

interface SharedCodeEditorProps {
  sessionId: string;
  language: SupportedLanguage;
  initialCode: string;
  readOnly: boolean;
  theme: ThemeMode;
  profile: UserProfile;
  snapshots: CodeSnapshot[];
  onLanguageChange: (language: SupportedLanguage) => void;
  onSaveSnapshot: (code: string) => Promise<void>;
  onCodeChange: (code: string) => void;
}

interface RemoteEditorUser {
  clientId: number;
  name: string;
  role: string;
  color: string;
}

function formatSnapshotTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function SharedCodeEditor({
  sessionId,
  language,
  initialCode,
  readOnly,
  theme,
  profile,
  snapshots,
  onLanguageChange,
  onSaveSnapshot,
  onCodeChange,
}: SharedCodeEditorProps) {
  const [editorReady, setEditorReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'connected' | 'disconnected'>(
    'connecting',
  );
  const [remoteUsers, setRemoteUsers] = useState<RemoteEditorUser[]>([]);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotSaved, setSnapshotSaved] = useState(false);
  const [showSnapshots, setShowSnapshots] = useState(false);

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const bindingRef = useRef<MonacoBinding | null>(null);
  const onCodeChangeRef = useRef(onCodeChange);
  onCodeChangeRef.current = onCodeChange;

  const handleEditorDidMount: OnMount = (editor) => {
    editorRef.current = editor;
    setEditorReady(true);
  };

  useEffect(() => {
    if (!editorReady || !editorRef.current) return;
    const editor = editorRef.current;
    const model = editor.getModel();
    if (!model) return;

    if (readOnly) {
      setRemoteUsers([]);
      setSyncStatus('disconnected');
      if (initialCode && model.getValue() !== initialCode) {
        model.setValue(initialCode);
      }
      return;
    }

    let cancelled = false;
    let ydoc: Y.Doc | null = null;
    let provider: WebsocketProvider | null = null;
    let binding: MonacoBinding | null = null;

    (async () => {
      try {
        const token = await getAuthToken();
        if (cancelled) return;

        ydoc = new Y.Doc();
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProtocol}//${window.location.host}/yjs`;

        provider = new WebsocketProvider(wsUrl, sessionId, ydoc, {
          params: { token },
        });

        const yText = ydoc.getText('monaco');
        const userColor = profile.role === 'mentor' ? '#3B82F6' : '#10B981';

        provider.awareness.setLocalState({
          user: {
            name: profile.displayName,
            role: profile.role ?? 'student',
            color: userColor,
          },
        });

        provider.on('status', (event: { status: 'connected' | 'disconnected' | 'connecting' }) => {
          setSyncStatus(event.status);
        });

        const updateAwarenessUsers = () => {
          if (!provider) return;
          const localClientId = provider.awareness.clientID;
          const list: RemoteEditorUser[] = [];
          provider.awareness.getStates().forEach((state, clientId) => {
            if (clientId === localClientId) return;
            const u = state?.user as { name?: string; role?: string; color?: string } | undefined;
            if (u?.name) {
              list.push({
                clientId,
                name: u.name,
                role: u.role ?? 'participant',
                color: u.color ?? '#10B981',
              });
            }
          });
          setRemoteUsers(list);
        };

        provider.awareness.on('change', updateAwarenessUsers);
        updateAwarenessUsers();

        const attachBinding = () => {
          if (cancelled || binding || !provider || !ydoc) return;
          binding = new MonacoBinding(yText, model, new Set([editor]), provider.awareness);
          bindingRef.current = binding;
          onCodeChangeRef.current(yText.toString());
        };

        if (provider.synced) {
          attachBinding();
        } else {
          provider.once('sync', (isSynced: boolean) => {
            if (isSynced) attachBinding();
          });
        }

        yText.observe(() => {
          onCodeChangeRef.current(yText.toString());
        });

        ydocRef.current = ydoc;
        providerRef.current = provider;
      } catch (err) {
        console.error('Failed to connect Yjs CRDT editor:', err);
        setSyncStatus('disconnected');
      }
    })();

    return () => {
      cancelled = true;
      binding?.destroy();
      provider?.destroy();
      ydoc?.destroy();
      bindingRef.current = null;
      providerRef.current = null;
      ydocRef.current = null;
    };
  }, [editorReady, sessionId, readOnly, initialCode, profile.displayName, profile.role]);

  const handleSaveCurrentSnapshot = async () => {
    const code = ydocRef.current
      ? ydocRef.current.getText('monaco').toString()
      : editorRef.current?.getValue() ?? initialCode;
    setSavingSnapshot(true);
    try {
      await onSaveSnapshot(code);
      setSnapshotSaved(true);
      setTimeout(() => setSnapshotSaved(false), 2000);
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleRestoreSnapshot = (snapshot: CodeSnapshot) => {
    if (readOnly) return;
    const ydoc = ydocRef.current;
    if (ydoc) {
      const yText = ydoc.getText('monaco');
      ydoc.transact(() => {
        yText.delete(0, yText.length);
        yText.insert(0, snapshot.code);
      });
    } else if (editorRef.current) {
      editorRef.current.setValue(snapshot.code);
    }
    setShowSnapshots(false);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-[#0B0F17] relative">
      {/* Editor Toolbar */}
      <div className="h-11 px-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F1521] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <label htmlFor="editor-language-select" className="sr-only">
            Programming Language
          </label>
          <select
            id="editor-language-select"
            value={language}
            disabled={readOnly}
            onChange={(e) => onLanguageChange(e.target.value as SupportedLanguage)}
            className="px-2.5 py-1 rounded-md bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500 disabled:opacity-50"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>
                {lang.label}
              </option>
            ))}
          </select>

          <span className="text-xs text-slate-500 hidden sm:inline">
            {readOnly
              ? 'Read-only (session ended)'
              : syncStatus === 'connected'
                ? 'Synced via Yjs CRDT'
                : syncStatus === 'connecting'
                  ? 'Connecting editor...'
                  : 'Reconnecting...'}
          </span>

          {remoteUsers.length > 0 && (
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 pl-3">
              {remoteUsers.map((u) => (
                <span key={u.clientId} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: u.color }}
                  />
                  <span>{u.name} editing</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!readOnly && (
            <button
              type="button"
              onClick={handleSaveCurrentSnapshot}
              disabled={savingSnapshot}
              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {snapshotSaved ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Saved
                </>
              ) : (
                <>
                  <Bookmark className="w-3.5 h-3.5" />
                  Save Snapshot
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSnapshots((prev) => !prev)}
            className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              showSnapshots
                ? 'bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
                : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Snapshots ({snapshots.length})
          </button>
        </div>
      </div>

      {/* Monaco Editor Surface */}
      <div className="flex-1 min-h-0 relative">
        <Editor
          height="100%"
          theme={theme === 'dark' ? 'vs-dark' : 'light'}
          language={language}
          defaultValue={initialCode}
          onMount={handleEditorDidMount}
          options={{
            readOnly,
            fontSize: 14,
            fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
            fontLigatures: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            padding: { top: 14, bottom: 14 },
            lineNumbersMinChars: 3,
            wordWrap: 'on',
          }}
        />

        {/* Snapshots Overlay Drawer */}
        {showSnapshots && (
          <div className="absolute top-0 right-0 bottom-0 w-80 bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 z-20 flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Code Snapshots
              </h3>
              <button
                type="button"
                onClick={() => setShowSnapshots(false)}
                className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close snapshots"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/80">
              {snapshots.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">
                  No snapshots saved yet. Click Save Snapshot to record a checkpoint in PostgreSQL.
                </p>
              ) : (
                snapshots.map((snap) => (
                  <div key={snap.id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {snap.savedByName}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatSnapshotTime(snap.createdAt)}
                      </span>
                    </div>
                    <pre className="p-2 rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 max-h-24 overflow-hidden whitespace-pre-wrap">
                      {snap.code.slice(0, 220)}
                    </pre>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => handleRestoreSnapshot(snap)}
                        className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore into editor
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
