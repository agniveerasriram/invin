import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bot, RotateCcw, Send, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ROLE_LABELS } from '@shared/rbac';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

interface AssistantCard {
  title: string;
  rows: Array<{ label: string; value: string }>;
}

interface AssistantLink {
  label: string;
  to: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  cards?: AssistantCard[];
  links?: AssistantLink[];
}

interface InventoryAssistantProps {
  onNavigateDone?: () => void;
}

function renderBoldText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function InventoryAssistant({ onNavigateDone }: InventoryAssistantProps) {
  const { user, announce } = useAuth();
  const navigate = useNavigate();

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hi${user ? ` ${user.name}` : ''}! I am your Invin Inventory AI Assistant (${user ? ROLE_LABELS[user.role] : 'Workspace'} scope). Ask me anything about live stock levels, SKUs, barcodes, warehouse bins, reorder alerts, orders, transfers, or inventory analytics.`,
    },
  ]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    apiRequest<{ suggestions: string[] }>('/api/assistant/suggestions')
      .then((d) => setSuggestions(d.suggestions || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const sendQuestion = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy) return;

    setError(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setBusy(true);

    try {
      const reply = await apiRequest<{
        answer: string;
        cards?: AssistantCard[];
        links?: AssistantLink[];
      }>('/api/assistant/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          history: nextHistory
            .filter((m) => m.id !== 'welcome')
            .slice(-8)
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const botMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: reply.answer,
        cards: reply.cards,
        links: reply.links,
      };
      setMessages((prev) => [...prev, botMsg]);
      announce('Inventory assistant replied.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant request failed');
    } finally {
      setBusy(false);
    }
  };

  const resetChat = () => {
    setError(null);
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        content: `Conversation cleared. Ask any question about live inventory for your ${user ? ROLE_LABELS[user.role] : ''} workspace.`,
      },
    ]);
  };

  return (
    <div className="assistant-shell">
      <div className="assistant-toolbar">
        <span className="badge badge-info">
          <Sparkles size={13} aria-hidden="true" /> Live PostgreSQL Inventory Context
        </span>
        <button type="button" className="btn btn-sm" onClick={resetChat}>
          <RotateCcw size={13} aria-hidden="true" /> Clear Chat
        </button>
      </div>

      {suggestions.length > 0 ? (
        <div className="assistant-suggestions" aria-label="Suggested inventory questions">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => sendQuestion(s)}
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className="assistant-thread"
        role="log"
        aria-label="Inventory AI conversation"
        aria-live="polite"
      >
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`assistant-msg ${msg.role === 'user' ? 'assistant-msg-user' : 'assistant-msg-bot'}`}
          >
            <div className="assistant-msg-head">
              {msg.role === 'assistant' ? (
                <span className="flex-row">
                  <Bot size={15} aria-hidden="true" /> <strong>Inventory AI</strong>
                </span>
              ) : (
                <strong>You</strong>
              )}
            </div>

            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{renderBoldText(msg.content)}</p>

            {msg.cards?.map((card) => (
              <div key={card.title} className="assistant-data-card">
                <div className="assistant-data-title">{card.title}</div>
                <dl className="assistant-dl">
                  {card.rows.map((r, i) => (
                    <div key={`${r.label}-${i}`} className="assistant-dl-row">
                      <dt>{r.label}</dt>
                      <dd>{r.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}

            {msg.links && msg.links.length > 0 ? (
              <div className="flex-row" style={{ marginBlockStart: '0.55rem' }}>
                {msg.links.map((lk) => (
                  <button
                    key={lk.to}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      onNavigateDone?.();
                      navigate(lk.to);
                    }}
                  >
                    {lk.label} <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}

        {busy ? (
          <div className="assistant-msg assistant-msg-bot">
            <span className="hint">Querying live inventory records...</span>
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {error ? (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      ) : null}

      <form
        className="assistant-form"
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
      >
        <label htmlFor="ai-assistant-input" className="visually-hidden">
          Ask the inventory AI assistant
        </label>
        <input
          id="ai-assistant-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
              e.preventDefault();
            }
          }}
          placeholder="Ask about SKUs, low stock, warehouse bins, POs/SOs, or valuation..."
          autoFocus
          disabled={busy}
          style={{ flex: 1 }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !input.trim()}>
          <Send size={15} aria-hidden="true" /> Send
        </button>
      </form>
    </div>
  );
}
