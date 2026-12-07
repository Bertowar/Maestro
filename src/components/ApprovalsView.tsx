import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Check,
  FileCheck2,
  FileWarning,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { TaskItem, WorkflowSnapshot } from '../shared/workflowTypes.ts';
import { formatAgentName } from './PipelineView.tsx';
import { ArtifactPreviewModal } from './ArtifactPreviewModal.tsx';

interface ApprovalsViewProps {
  snapshot: WorkflowSnapshot;
  busyAction: string | null;
  onApprove: (taskId: string, note: string, saveToContext?: boolean) => Promise<boolean>;
  onReject: (taskId: string, feedback: string) => Promise<boolean>;
  onToggleChecklist: (taskId: string, index: number, checked: boolean) => Promise<boolean>;
  onCheckAllChecklist: (taskId: string, checked?: boolean) => Promise<boolean>;
  onResolveEscalation: (
    taskId: string,
    action: 'reset_retry' | 'switch_agent_retry',
    note?: string,
  ) => Promise<boolean>;
  onBackToPipeline: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function ApprovalsView({
  snapshot,
  busyAction,
  onApprove,
  onReject,
  onToggleChecklist,
  onCheckAllChecklist,
  onResolveEscalation,
  onBackToPipeline,
}: ApprovalsViewProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [confirmAnswers, setConfirmAnswers] = useState<Record<string, Record<number, string>>>({});
  const [saveToContextMap, setSaveToContextMap] = useState<Record<string, boolean>>({});
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [feedbacks, setFeedbacks] = useState<Record<string, string>>({});
  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(null);

  const pendingTasks = snapshot.tasks.filter((t) => t.status === 'awaiting_approval');
  const approvedHistory = snapshot.tasks.filter((t) => t.approved);

  const buildApprovalNote = (task: TaskItem): string => {
    const parts: string[] = [];
    if (task.pendingConfirmations.length > 0) {
      const answersForTask = confirmAnswers[task.id] || {};
      task.pendingConfirmations.forEach((question, idx) => {
        const ans = (answersForTask[idx] || '').trim();
        if (ans) {
          parts.push(`Confirmação ${idx + 1} (${question}): ${ans}`);
        }
      });
    }
    const freeNote = (notes[task.id] || '').trim();
    if (freeNote) parts.push(freeNote);
    return parts.join(' | ');
  };

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Fila de Aprovação Humana
          </h1>
          <p className="mt-1 text-sm text-slate-300/90">
            Você controla os portões críticos do fluxo e responde pendências{' '}
            <code className="font-mono text-xs text-amber-300">[CONFIRMAR]</code> antes que a
            próxima IA local seja disparada.
          </p>
        </div>
        <div className="text-right shrink-0">
          <div
            className={`font-mono text-2xl font-semibold tabular-nums ${
              pendingTasks.length > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {pendingTasks.length}
          </div>
          <div className="text-xs text-slate-400">aguardando decisão</div>
        </div>
      </section>

      {pendingTasks.length === 0 ? (
        <section className="maestro-card rounded-xl p-12 text-center">
          <h2 className="font-display text-base font-semibold text-white">
            Nenhuma etapa bloqueada aguardando aprovação
          </h2>
          <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
            Quando Antigravity ou Claude concluir uma etapa com aprovação obrigatória, sinalizar{' '}
            <code className="font-mono text-xs text-slate-300">[CONFIRMAR]</code> ou faltar um
            artefato esperado, ela aparecerá aqui antes de avançar.
          </p>
          <button
            type="button"
            onClick={onBackToPipeline}
            className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
          >
            Voltar ao Painel do Fluxo
          </button>
        </section>
      ) : (
        <div className="space-y-5">
          {pendingTasks.map((task) => {
            const nextTasks = snapshot.tasks.filter((t) => t.dependsOn.includes(task.id));
            const isRejecting = rejectingId === task.id;
            const hasConfirmations = task.pendingConfirmations.length > 0;
            const hasChecklist = task.approvalChecklist.length > 0;
            const checklistDone = task.approvalChecklist.filter((i) => i.checked).length;
            const checklistIncomplete = hasChecklist && checklistDone < task.approvalChecklist.length;
            const artifactMissing =
              Boolean(task.expectedArtifact) &&
              (!task.artifactVerification?.exists || !task.artifactVerification.nonEmpty);
            const saveToContextChecked = saveToContextMap[task.id] ?? hasConfirmations;

            return (
              <article
                key={task.id}
                className="maestro-card rounded-xl overflow-hidden divide-y divide-blue-400/12"
              >
                <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-400 flex items-center flex-wrap gap-x-2">
                      <span className="font-mono font-semibold text-white">{task.id}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          task.agent === 'antigravity' ? 'text-teal-300' : 'text-amber-300'
                        }`}
                      >
                        {formatAgentName(task.agent)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{task.subagent}</span>
                      {task.profileId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-300">{task.profileId}.md</span>
                        </>
                      )}
                      {(task.attempts > 0 || task.escalated) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-semibold tabular-nums ${
                              task.escalated ? 'text-rose-300' : 'text-amber-300'
                            }`}
                          >
                            Tentativa {task.attempts}/{task.maxAttempts}
                          </span>
                        </>
                      )}
                      {task.securityAlerts.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-300">
                            {task.securityAlerts.length} alerta(s) segurança
                          </span>
                        </>
                      )}
                      {hasConfirmations && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-300">
                            {task.pendingConfirmations.length} item(ns) [CONFIRMAR]
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1 font-display text-base font-semibold text-white">
                      {task.title}
                    </h2>
                  </div>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap tabular-nums font-mono ${
                      task.escalated ? 'text-rose-300' : 'text-amber-300'
                    }`}
                  >
                    {task.escalated
                      ? `Escalonada (${task.attempts}/${task.maxAttempts})`
                      : `Aguardando aprovação · ${task.progress}%`}
                  </span>
                </div>

                {/* Human Escalation Banner */}
                {task.escalated && (
                  <div className="px-6 py-4 bg-[#210B10] space-y-3">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert
                        className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="text-xs font-semibold text-rose-200">
                          Limite de retentativas atingido ({task.attempts}/{task.maxAttempts}) —
                          Escalonamento humano
                        </h3>
                        <p className="mt-0.5 text-xs text-rose-200/80 leading-relaxed">
                          O orquestrador pausou novas tentativas automáticas para evitar loop e
                          proteger seu plano local. Escolha redirecionar a etapa para o outro agente
                          instalado ou zerar o contador de tentativas.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void onResolveEscalation(
                            task.id,
                            'switch_agent_retry',
                            notes[task.id] || '',
                          )
                        }
                        disabled={busyAction !== null}
                        className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        Trocar para {task.agent === 'antigravity' ? 'Claude' : 'Antigravity'} e
                        reenviar
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onResolveEscalation(task.id, 'reset_retry', notes[task.id] || '')
                        }
                        disabled={busyAction !== null}
                        className="px-4 py-2 text-xs font-medium text-slate-200 bg-[#0F1629] border border-blue-400/25 hover:bg-[#17223E] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        Zerar contador e tentar com {formatAgentName(task.agent)}
                      </button>
                    </div>
                  </div>
                )}

                {/* Secret & Sensitive Data Scanner Banner */}
                {task.securityAlerts.length > 0 && (
                  <div className="px-6 py-4 bg-[#210B10] space-y-3">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert
                        className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="text-xs font-semibold text-rose-200">
                          Filtro de Segredos e Dados Sensíveis ({task.securityAlerts.length}{' '}
                          detecção(ões))
                        </h3>
                        <p className="mt-0.5 text-xs text-rose-200/80 leading-relaxed">
                          Esta etapa foi retida automaticamente porque a saída ou artefato contém
                          padrões de credenciais, chaves privadas ou dados sensíveis. Recomendamos
                          clicar em &ldquo;Solicitar revisão&rdquo; para remover os dados reais
                          antes de avançar.
                        </p>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {task.securityAlerts.map((finding, idx) => (
                        <div
                          key={`${task.id}-sec-${idx}`}
                          className="px-3 py-2 bg-[#14070B] border border-rose-500/30 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-rose-200">{finding.label}</span>
                            <span className="mx-2 text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-slate-400">{finding.source}</span>
                          </div>
                          <code className="font-mono text-[11px] px-2 py-0.5 bg-rose-500/15 border border-rose-500/30 rounded text-rose-200 shrink-0">
                            {finding.maskedPreview}
                          </code>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Expected artifact disk verification bar */}
                {task.expectedArtifact && (
                  <div
                    className={`px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                      artifactMissing
                        ? 'bg-[#210B10] text-rose-200'
                        : 'bg-[#071F17] text-emerald-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {artifactMissing ? (
                        <FileWarning className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <FileCheck2
                          className="w-4 h-4 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-medium">
                        {artifactMissing
                          ? 'Artefato ausente no disco:'
                          : 'Artefato verificado no disco:'}
                      </span>
                      <code className="font-mono truncate text-white">{task.expectedArtifact}</code>
                      {!artifactMissing && task.artifactVerification && (
                        <span className="font-mono text-emerald-300 tabular-nums whitespace-nowrap">
                          · {formatBytes(task.artifactVerification.sizeBytes)}
                        </span>
                      )}
                    </div>

                    {!artifactMissing && (
                      <button
                        type="button"
                        onClick={() => setPreviewArtifactPath(task.expectedArtifact)}
                        className="font-semibold text-blue-300 hover:text-white whitespace-nowrap"
                      >
                        Inspecionar arquivo
                      </button>
                    )}
                  </div>
                )}

                {/* Automatic [CONFIRMAR] blocker section */}
                {hasConfirmations && (
                  <div className="px-6 py-4 bg-[#1C1609] space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="text-xs font-semibold text-amber-200">
                          Pendências [CONFIRMAR] detectadas automaticamente
                        </h3>
                        <p className="mt-0.5 text-xs text-amber-100/80 leading-relaxed">
                          O agente local preferiu não inventar informações. Responda abaixo para
                          injetar suas decisões no próximo prompt e destravar o fluxo.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {task.pendingConfirmations.map((question, idx) => (
                        <div key={`${task.id}-conf-${idx}`} className="space-y-1">
                          <label
                            htmlFor={`conf-${task.id}-${idx}`}
                            className="block text-xs font-medium text-amber-100"
                          >
                            {idx + 1}. {question}
                          </label>
                          <input
                            id={`conf-${task.id}-${idx}`}
                            type="text"
                            value={confirmAnswers[task.id]?.[idx] || ''}
                            onChange={(e) =>
                              setConfirmAnswers((prev) => ({
                                ...prev,
                                [task.id]: {
                                  ...(prev[task.id] || {}),
                                  [idx]: e.target.value,
                                },
                              }))
                            }
                            placeholder="Digite sua decisão objetiva para esta pergunta..."
                            className="w-full px-3 py-2 text-xs bg-[#0B101D] border border-amber-500/35 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                          />
                        </div>
                      ))}
                    </div>

                    <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={saveToContextChecked}
                        onChange={(e) =>
                          setSaveToContextMap((prev) => ({
                            ...prev,
                            [task.id]: e.target.checked,
                          }))
                        }
                        className="rounded border-amber-500/50 bg-[#0B101D] accent-blue-500"
                      />
                      <span>
                        Salvar estas respostas como fatos confirmados em{' '}
                        <code className="font-mono text-amber-100">workspace/context.md</code>{' '}
                        (compartilhado com todas as próximas etapas)
                      </span>
                    </label>
                  </div>
                )}

                {/* Interactive Approval Checklist */}
                {hasChecklist && (
                  <div className="px-6 py-4 bg-[#0B1120] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-white">
                        Antes de aprovar, confira ({checklistDone}/{task.approvalChecklist.length}{' '}
                        conferidos)
                      </h3>
                      <button
                        type="button"
                        onClick={() => void onCheckAllChecklist(task.id, checklistIncomplete)}
                        disabled={busyAction !== null}
                        className="text-xs font-medium text-blue-400 hover:text-blue-300 hover:underline whitespace-nowrap"
                      >
                        {checklistIncomplete ? 'Marcar todos' : 'Desmarcar todos'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {task.approvalChecklist.map((item, idx) => (
                        <label
                          key={`${task.id}-app-chk-${idx}`}
                          className="flex items-start gap-2.5 p-2.5 bg-[#0F1629] border border-blue-400/18 rounded-lg text-xs text-slate-200 cursor-pointer hover:border-blue-400/35"
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            disabled={busyAction !== null}
                            onChange={(e) =>
                              void onToggleChecklist(task.id, idx, e.target.checked)
                            }
                            className="mt-0.5 rounded border-blue-400/40 bg-[#080C17] accent-blue-500"
                          />
                          <span className={item.checked ? 'line-through text-slate-500' : ''}>
                            {item.text}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-blue-400/12">
                  <div className="lg:col-span-7 p-6 space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-300">
                      Entregável produzido por {formatAgentName(task.agent)}
                    </h3>
                    <pre className="p-4 text-xs font-mono text-slate-200 bg-[#080C17] border border-blue-400/15 rounded-lg whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
                      {task.output}
                    </pre>
                  </div>

                  <div className="lg:col-span-5 p-6 space-y-3 bg-[#0B1120]">
                    <h3 className="text-xs font-semibold text-slate-300">
                      {nextTasks.length > 1
                        ? `Próximas ${nextTasks.length} etapas em paralelo ao aprovar`
                        : 'Próxima etapa que será disparada ao aprovar'}
                    </h3>
                    {nextTasks.length > 0 ? (
                      <div className="space-y-3">
                        {nextTasks.map((nextTask) => (
                          <div
                            key={nextTask.id}
                            className="space-y-1.5 pb-3 last:pb-0 border-b last:border-b-0 border-blue-400/12"
                          >
                            <div className="text-xs text-slate-400 flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-semibold text-white">
                                {nextTask.id}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-500" aria-hidden="true" />
                              <span
                                className={`font-semibold ${
                                  nextTask.agent === 'antigravity'
                                    ? 'text-teal-300'
                                    : 'text-amber-300'
                                }`}
                              >
                                {formatAgentName(nextTask.agent)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{nextTask.subagent}</span>
                            </div>
                            <p className="text-sm font-medium text-white">{nextTask.title}</p>
                            <pre className="p-2.5 text-xs font-mono text-slate-300 bg-[#080C17] border border-blue-400/15 rounded-lg whitespace-pre-wrap leading-relaxed max-h-28 overflow-y-auto">
                              {nextTask.prompt}
                            </pre>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Esta é a etapa final do fluxo. Ao aprovar, o workflow será marcado como
                        totalmente concluído.
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 pt-1">
                      Um snapshot automático de <code className="font-mono">workflow.md</code> será
                      salvo em <code className="font-mono">workspace/snapshots/</code> antes da
                      liberação (rollback disponível).
                    </p>
                  </div>
                </div>

                <div className="px-6 py-4 bg-[#0D1324]">
                  {!isRejecting ? (
                    <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
                      <input
                        type="text"
                        value={notes[task.id] || ''}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [task.id]: e.target.value }))
                        }
                        placeholder="Observação adicional opcional (gravada em workflow.md e enviada ao próximo agente)..."
                        className="flex-1 px-3.5 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setRejectingId(task.id)}
                          disabled={busyAction !== null}
                          className="px-4 py-2 text-xs font-medium text-rose-200 bg-[#0F1629] border border-rose-500/35 hover:bg-rose-500/15 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Solicitar revisão
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const finalNote = buildApprovalNote(task);
                            const ok = await onApprove(task.id, finalNote, saveToContextChecked);
                            if (ok) {
                              setNotes((prev) => ({ ...prev, [task.id]: '' }));
                              setConfirmAnswers((prev) => ({ ...prev, [task.id]: {} }));
                            }
                          }}
                          disabled={busyAction !== null || artifactMissing || checklistIncomplete}
                          title={
                            artifactMissing
                              ? `Crie o arquivo ${task.expectedArtifact} antes de aprovar`
                              : checklistIncomplete
                                ? 'Conclua o checklist de conferência acima antes de aprovar'
                                : undefined
                          }
                          className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          {nextTasks.length > 1
                            ? `Aprovar e disparar ${nextTasks.map((n) => n.id).join(' + ')}`
                            : nextTasks.length === 1
                              ? `Aprovar e disparar ${nextTasks[0].id}`
                              : 'Aprovar conclusão final'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <textarea
                        rows={3}
                        value={feedbacks[task.id] || ''}
                        onChange={(e) =>
                          setFeedbacks((prev) => ({ ...prev, [task.id]: e.target.value }))
                        }
                        placeholder="Indique exatamente quais ajustes o agente local deve aplicar antes de reenviar para aprovação..."
                        className="w-full px-3.5 py-2.5 text-xs bg-[#080C17] border border-rose-500/40 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-400"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRejectingId(null)}
                          className="px-3.5 py-2 text-xs font-medium text-slate-400 hover:text-white"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await onReject(task.id, feedbacks[task.id] || '');
                            if (ok) {
                              setFeedbacks((prev) => ({ ...prev, [task.id]: '' }));
                              setRejectingId(null);
                            }
                          }}
                          disabled={busyAction !== null}
                          className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Reenviar para {formatAgentName(task.agent)}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {approvedHistory.length > 0 && (
        <section className="maestro-card rounded-xl overflow-hidden">
          <div className="px-6 py-3.5 border-b border-blue-400/15">
            <h2 className="text-xs font-semibold text-slate-300">
              Histórico de aprovações neste fluxo ({approvedHistory.length})
            </h2>
          </div>
          <div className="divide-y divide-blue-400/12">
            {approvedHistory.map((item) => (
              <div
                key={item.id}
                className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-white">{item.id}</span>
                  <span className="mx-2 text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-medium text-slate-200">{item.title}</span>
                  {item.approvalNote && (
                    <p className="mt-0.5 text-slate-400">{item.approvalNote}</p>
                  )}
                </div>
                <span className="text-emerald-400 font-medium whitespace-nowrap shrink-0">
                  Aprovada · {formatAgentName(item.agent)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <ArtifactPreviewModal
        artifactPath={previewArtifactPath}
        onClose={() => setPreviewArtifactPath(null)}
      />
    </div>
  );
}
