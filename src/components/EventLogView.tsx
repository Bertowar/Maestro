import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { WorkflowEvent } from '../shared/workflowTypes.ts';

interface EventLogViewProps {
  events: WorkflowEvent[];
}

type SourceFilter = 'all' | WorkflowEvent['source'];

function sourceLabel(source: WorkflowEvent['source']): string {
  switch (source) {
    case 'antigravity':
      return 'Antigravity';
    case 'claude':
      return 'Claude';
    case 'markdown':
      return 'Arquivo .md';
    case 'approver':
      return 'Aprovador';
    case 'python_worker':
      return 'Python Local';
    default:
      return 'Orquestrador';
  }
}

function sourceTextClass(source: WorkflowEvent['source']): string {
  switch (source) {
    case 'antigravity':
      return 'text-teal-300';
    case 'claude':
      return 'text-amber-300';
    case 'approver':
      return 'text-emerald-400';
    case 'markdown':
      return 'text-blue-400';
    default:
      return 'text-slate-300';
  }
}

export function EventLogView({ events }: EventLogViewProps) {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((evt) => {
      if (sourceFilter !== 'all' && evt.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        evt.message.toLowerCase().includes(q) ||
        (evt.taskId || '').toLowerCase().includes(q) ||
        sourceLabel(evt.source).toLowerCase().includes(q)
      );
    });
  }, [events, sourceFilter, query]);

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl px-6 py-5">
        <h1 className="font-display text-xl font-semibold text-white">
          Registro de Eventos em Tempo Real
        </h1>
        <p className="mt-1 text-sm text-slate-300/90">
          Histórico auditável de leituras do arquivo{' '}
          <code className="font-mono text-xs text-blue-300">workflow.md</code>, disparos autônomos
          de prompts, progresso dos subagentes e decisões de aprovação.
        </p>
      </section>

      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-blue-400/15 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center flex-wrap gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg w-fit">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'markdown', label: 'Arquivo .md' },
                { id: 'antigravity', label: 'Antigravity' },
                { id: 'claude', label: 'Claude' },
                { id: 'approver', label: 'Aprovador' },
              ] as Array<{ id: SourceFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  sourceFilter === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-64">
            <Search
              className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar nos eventos..."
              aria-label="Buscar nos eventos"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-blue-400/15 bg-[#0B1120] text-xs font-medium text-slate-400">
                <th className="py-2.5 px-5 w-28">Horário</th>
                <th className="py-2.5 px-4 w-32">Origem</th>
                <th className="py-2.5 px-4 w-24">Tarefa</th>
                <th className="py-2.5 px-5">Descrição do evento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-400/10 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-5 text-center text-slate-400">
                    Nenhum evento encontrado para os filtros aplicados.
                  </td>
                </tr>
              ) : (
                filtered.map((evt) => (
                  <tr key={evt.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(evt.timestamp).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td
                      className={`py-3 px-4 font-semibold whitespace-nowrap ${sourceTextClass(evt.source)}`}
                    >
                      {sourceLabel(evt.source)}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                      {evt.taskId || '—'}
                    </td>
                    <td className="py-3 px-5 text-slate-200">{evt.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
