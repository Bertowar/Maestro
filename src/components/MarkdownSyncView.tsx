import { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Check, Copy, History, Lock, RotateCcw, Save } from 'lucide-react';
import { parseWorkflowMarkdown } from '../shared/markdownCodec.ts';
import type { WorkflowSnapshot } from '../shared/workflowTypes.ts';
import { formatAgentName, getStatusLabel, getStatusTextClass } from './PipelineView.tsx';

interface MarkdownSyncViewProps {
  snapshot: WorkflowSnapshot;
  busyAction: string | null;
  onSaveMarkdown: (markdown: string) => Promise<boolean>;
  onCreateSnapshot: (label: string) => Promise<boolean>;
  onRestoreSnapshot: (snapshotId: string) => Promise<boolean>;
  onResetSample: () => Promise<boolean>;
}

export function MarkdownSyncView({
  snapshot,
  busyAction,
  onSaveMarkdown,
  onCreateSnapshot,
  onRestoreSnapshot,
  onResetSample,
}: MarkdownSyncViewProps) {
  const [draft, setDraft] = useState(snapshot.rawMarkdown);
  const [copied, setCopied] = useState(false);
  const [rightTab, setRightTab] = useState<'parsed' | 'snapshots'>('snapshots');
  const [snapshotLabel, setSnapshotLabel] = useState('');

  const isDirty = draft !== snapshot.rawMarkdown;

  useEffect(() => {
    setDraft(snapshot.rawMarkdown);
  }, [snapshot.rawMarkdown, snapshot.fileHash]);

  const parsedPreview = useMemo(() => parseWorkflowMarkdown(draft), [draft]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-400 font-mono">
              {snapshot.markdownPath} · sha256:{snapshot.fileHash.slice(0, 10)}
            </p>
            <h1 className="mt-1 font-display text-xl font-semibold text-white">
              Controle via Arquivo Markdown, Lock e Snapshots
            </h1>
            <p className="mt-1 text-sm text-slate-300/90">
              Toda leitura e escrita usa lock exclusivo (
              <code className="font-mono text-xs text-blue-300">.workflow.lock</code>) e grava
              snapshots automáticos em{' '}
              <code className="font-mono text-xs text-blue-300">workspace/snapshots/</code> antes de
              aprovações e edições para rollback seguro.
            </p>
          </div>

          <div className="flex items-center flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copiar .md
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void onResetSample()}
              disabled={busyAction !== null}
              className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Restaurar exemplo
            </button>

            <button
              type="button"
              onClick={() => void onSaveMarkdown(draft)}
              disabled={!isDirty || busyAction !== null}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              Salvar em workflow.md
            </button>
          </div>
        </div>

        {/* File Lock Status Bar */}
        <div className="px-6 py-3 bg-[#0B1120] border-t border-blue-400/15 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span className="font-mono text-slate-200">{snapshot.lockStatus.lockPath}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                snapshot.lockStatus.locked
                  ? 'text-amber-300 font-medium'
                  : 'text-emerald-400 font-medium'
              }
            >
              {snapshot.lockStatus.locked
                ? `Em uso (${snapshot.lockStatus.owner || 'processo'})`
                : 'Livre para escrita concorrente'}
            </span>
          </div>
          <div className="font-mono tabular-nums text-slate-400">
            {snapshot.lockStatus.acquisitions} aquisições · {snapshot.lockStatus.contentions}{' '}
            contenções resolvidas · {snapshot.snapshots.length} snapshots salvos
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 maestro-card rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-blue-400/15 flex items-center justify-between text-xs">
            <span className="font-mono font-medium text-slate-200">workspace/workflow.md</span>
            <span className={isDirty ? 'text-amber-300 font-medium' : 'text-emerald-400 font-medium'}>
              {isDirty ? 'Alterações não salvas' : 'Sincronizado com disco'}
            </span>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            aria-label="Editor do arquivo workspace/workflow.md"
            className="w-full h-[640px] p-5 font-mono text-xs leading-relaxed text-slate-100 bg-[#070A13] focus:outline-none resize-y"
          />
        </section>

        <section className="xl:col-span-5 maestro-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-blue-400/15 flex items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg">
              <button
                type="button"
                onClick={() => setRightTab('snapshots')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  rightTab === 'snapshots'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Snapshots ({snapshot.snapshots.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('parsed')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  rightTab === 'parsed'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Leitura ({parsedPreview.tasks.length})
              </button>
            </div>
          </div>

          {rightTab === 'snapshots' ? (
            <div className="divide-y divide-blue-400/12">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await onCreateSnapshot(snapshotLabel);
                  if (ok) setSnapshotLabel('');
                }}
                className="p-4 bg-[#0B1120] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  placeholder="Rótulo do checkpoint (opcional)..."
                  aria-label="Rótulo do checkpoint"
                  className="flex-1 px-3 py-1.5 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                />
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  Criar snapshot
                </button>
              </form>

              <div className="max-h-[560px] overflow-y-auto divide-y divide-blue-400/12">
                {snapshot.snapshots.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    Nenhum snapshot registrado ainda.
                  </div>
                ) : (
                  snapshot.snapshots.map((snap) => {
                    const isCurrent = snap.hash === snapshot.fileHash;
                    return (
                      <div
                        key={snap.id}
                        className="px-5 py-3.5 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center flex-wrap gap-x-2 text-slate-400">
                            <span className="font-mono font-semibold text-white">{snap.id}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {new Date(snap.createdAt).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {snap.completedCount}/{snap.totalCount} concluídas
                            </span>
                          </div>
                          <p className="text-slate-200 font-medium leading-snug">{snap.reason}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            sha256:{snap.hash.slice(0, 10)}
                            {snap.taskId ? ` · etapa ${snap.taskId}` : ''}
                          </p>
                        </div>

                        <div className="shrink-0 pt-0.5">
                          {isCurrent ? (
                            <span className="text-emerald-400 font-semibold whitespace-nowrap">
                              Versão atual
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onRestoreSnapshot(snap.id)}
                              disabled={busyAction !== null}
                              className="px-2.5 py-1 text-xs font-medium text-blue-300 bg-blue-500/12 border border-blue-400/30 hover:bg-blue-500/20 disabled:opacity-50 rounded-md transition-colors flex items-center gap-1 whitespace-nowrap"
                            >
                              <History className="w-3 h-3" aria-hidden="true" />
                              Restaurar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-blue-400/12 max-h-[600px] overflow-y-auto">
              <div className="px-5 py-3.5 text-xs space-y-1">
                <div className="text-slate-400">Configuração do fluxo</div>
                <div className="font-medium text-white">
                  {parsedPreview.metadata.autoDispatch ? 'Autônomo ativo' : 'Autônomo pausado'} ·
                  até {parsedPreview.metadata.maxParallelAgents} agentes em paralelo
                </div>
              </div>

              {parsedPreview.tasks.map((task) => (
                <div key={task.id} className="px-5 py-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-white">
                      {task.id} · {formatAgentName(task.agent)}
                    </span>
                    <span
                      className={`font-semibold tabular-nums font-mono ${getStatusTextClass(task.status)}`}
                    >
                      {getStatusLabel(task.status)} ({task.progress}%)
                    </span>
                  </div>
                  <p className="text-slate-200 font-medium">{task.title}</p>
                  <p className="text-slate-400">
                    {task.subagent}
                    {task.parallelGroup ? ` · paralelo: ${task.parallelGroup}` : ''}
                    {task.requiresApproval
                      ? task.approved
                        ? ' · Aprovada'
                        : ' · Requer aprovação'
                      : ' · Handoff direto'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
