import React, { useState } from 'react';
import { Bot, Send } from 'lucide-react';
import api from '../services/api';

const EXAMPLES = [
  "What are today's critical maintenance issues?",
  'Which classrooms are currently available?',
  'Which rooms require inspection?',
  'Generate a weekly maintenance report.',
];

export default function AICommandCenterPage() {
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const send = async (text = message) => {
    const question = text.trim();
    if (!question) return;
    setMessages((items) => [...items, { role: 'user', content: question }]);
    setMessage('');
    setLoading(true);
    try {
      const { data } = await api.post('/ai/command', { message: question });
      setMessages((items) => [...items, { role: 'assistant', content: data.data?.answer || data.message }]);
    } catch (error) {
      setMessages((items) => [
        ...items,
        { role: 'assistant', content: error.response?.data?.message || 'The AI service is temporarily unavailable.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <aside className="card-enterprise p-4">
        <h3 className="mb-3 font-bold text-slate-900">Example questions</h3>
        <div className="space-y-2">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              className="w-full rounded-lg border px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
              onClick={() => send(example)}
              disabled={loading}
            >
              {example}
            </button>
          ))}
        </div>
      </aside>

      <section className="card-enterprise flex min-h-[600px] flex-col">
        <div className="flex items-center gap-2 border-b p-4">
          <Bot className="h-5 w-5 text-navy-700" />
          <h2 className="font-bold text-slate-900">AI Campus Command Center</h2>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 && (
            <p className="text-sm text-slate-500">Ask about campus availability, maintenance, staff, or reports.</p>
          )}
          {messages.map((item, index) => (
            <div key={index} className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-4 py-3 text-sm ${
                item.role === 'user' ? 'bg-navy-700 text-white' : 'bg-slate-100 text-slate-800'
              }`}>
                {item.content}
              </div>
            </div>
          ))}
          {loading && <div className="text-sm text-slate-500">Analyzing campus data...</div>}
        </div>
        <form className="flex gap-2 border-t p-4" onSubmit={(event) => { event.preventDefault(); send(); }}>
          <input
            className="input-field"
            placeholder="Ask CampusIQ..."
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={loading}>
            <Send className="h-4 w-4" />
          </button>
        </form>
      </section>
    </div>
  );
}
