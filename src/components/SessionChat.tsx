import React, { useEffect, useRef, useState } from 'react';
import { Code, Send } from 'lucide-react';
import type { ChatMessage } from '../types';

interface SessionChatProps {
  messages: ChatMessage[];
  currentUserId: number;
  disabled: boolean;
  onSendMessage: (content: string) => void;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderMessageContent(content: string) {
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
      const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\n/, '');
      return (
        <pre
          key={idx}
          className="mt-1.5 p-2.5 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre"
        >
          <code>{inner}</code>
        </pre>
      );
    }
    if (!part) return null;
    return (
      <span key={idx} className="whitespace-pre-wrap break-words">
        {part}
      </span>
    );
  });
}

export function SessionChat({
  messages,
  currentUserId,
  disabled,
  onSendMessage,
}: SessionChatProps) {
  const [input, setInput] = useState('');
  const [isCodeMode, setIsCodeMode] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || disabled) return;
    const payload = isCodeMode ? `\`\`\`\n${trimmed}\n\`\`\`` : trimmed;
    onSendMessage(payload);
    setInput('');
    setIsCodeMode(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !isCodeMode) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200">Session Chat</h2>
        <span className="text-xs text-slate-500 font-mono tabular-nums">
          {messages.filter((m) => !m.isSystem).length} messages
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6">
            No messages yet. Discuss code or share snippets here.
          </p>
        ) : (
          messages.map((msg) => {
            if (msg.isSystem) {
              return (
                <div
                  key={msg.id}
                  className="text-xs text-slate-500 dark:text-slate-400 py-1.5 border-y border-slate-200 dark:border-slate-800/60 flex items-baseline justify-between gap-2"
                >
                  <span>{msg.content}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    {formatMessageTime(msg.createdAt)}
                  </span>
                </div>
              );
            }

            const isOwn = msg.senderId === currentUserId;
            return (
              <div key={msg.id} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span
                      className={`font-medium truncate ${
                        isOwn
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {msg.senderName}
                    </span>
                    <span className="text-slate-500 capitalize shrink-0">{msg.senderRole}</span>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    {formatMessageTime(msg.createdAt)}
                  </span>
                </div>
                <div
                  className={`text-sm leading-relaxed rounded-lg px-3 py-2 ${
                    isOwn
                      ? 'bg-blue-50 dark:bg-blue-600/15 border border-blue-200 dark:border-blue-500/20 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800/80 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {renderMessageContent(msg.content)}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0"
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={disabled}
            onClick={() => setIsCodeMode((prev) => !prev)}
            className={`px-2 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
              isCodeMode
                ? 'bg-blue-50 dark:bg-blue-600/20 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-500/40'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Code className="w-3.5 h-3.5" />
            {isCodeMode ? 'Code Snippet Mode' : 'Code Snippet'}
          </button>
          {isCodeMode && (
            <span className="text-[11px] text-slate-500">Click Send to post snippet</span>
          )}
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={isCodeMode ? 3 : 1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            placeholder={
              disabled
                ? 'Session has ended'
                : isCodeMode
                  ? 'Paste code snippet...'
                  : 'Type a message...'
            }
            maxLength={3900}
            className={`flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 resize-none focus:outline-none focus:border-blue-500 disabled:opacity-50 ${
              isCodeMode ? 'font-mono text-xs' : ''
            }`}
          />
          <button
            type="submit"
            disabled={disabled || !input.trim()}
            className="p-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors shrink-0 cursor-pointer"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
