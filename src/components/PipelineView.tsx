import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Eye,
  FileCheck2,
  FileText,
  FileWarning,
  GitBranch,
  List,
  Lock,
  LockOpen,
  PackagePlus,
  Play,
  PlugZap,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { AgentId, TaskItem, TaskStatus, WorkflowSnapshot } from '../shared/workflowTypes.ts';
import { ArtifactPreviewModal } from './ArtifactPreviewModal.tsx';
import {
  hasHumanGate,
  OrchestrationFlowMap,
  type SelectedNode,
} from './OrchestrationFlowMap.tsx';

interface PipelineViewProps {
  snapshot: WorkflowSnapshot;
  busyAction: string | null;
  onApprove: (taskId: string, note: string, saveToContext?: boolean) => Promise<boolean>;
  onReject: (taskId: string, feedback: string) => Promise<boolean>;
  onDispatch: (taskId: string) => Promise<boolean>;
  onUpdateProgress: (
    taskId: string,
    progress: number,
    status?: TaskStatus,
    output?: string,
  ) => Promise<boolean>;
  onAdvanceTestStep: (taskId?: string) => Promise<boolean>;
  onSetConcurrency: (maxParallelAgents: 1 | 2) => Promise<boolean>;
  onSetDraftMode: (enabled: boolean) => Promise<boolean>;
  onAssignProfile: (taskId: string, profileId: string, applyDefaults?: boolean) => Promise<boolean>;
  onToggleChecklist: (taskId: string, index: number, checked: boolean) => Promise<boolean>;
  onCheckAllChecklist: (taskId: string, checked?: boolean) => Promise<boolean>;
  onResolveEscalation: (
    taskId: string,
    action: 'reset_retry' | 'switch_agent_retry',
    note?: string,
  ) => Promise<boolean>;
  onPackageDeliverable: () => Promise<boolean>;
  onQuickDecompose: (objective: string) => Promise<boolean>;
  onOpenConnectPc: () => void;
  onOpenContext: () => void;
  onOpenProfiles: () => void;
  onOpenDeliverables: () => void;
  onOpenNewRequest: () => void;
}

type FilterMode = 'all' | 'awaiting_approval' | 'antigravity' | 'claude';
type ViewMode = 'map' | 'list';

export function formatAgentName(agent: AgentId): string {
  return agent === 'antigravity' ? 'Antigravity' : 'Claude';
}

export function getStatusLabel(status: TaskStatus): string {
  switch (status) {
    case 'completed':
      return 'Concluída';
    case 'running':
      return 'Em execução';
    case 'awaiting_approval':
      return 'Aguardando você';
    case 'queued':
      return 'Na fila';
    case 'rejected':
      return 'Em revisão';
    case 'error':
      return 'Erro';
    default:
      return 'Pendente';
  }
}

export function getStatusTextClass(status: TaskStatus): string {
  switch (status) {
    case 'completed':
      return 'text-emerald-400';
    case 'running':
      return 'text-blue-400';
    case 'awaiting_approval':
      return 'text-amber-300';
    case 'error':
    case 'rejected':
      return 'text-rose-400';
    default:
      return 'text-slate-400';
  }
}

export function getProgressBarClass(status: TaskStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-500';
    case 'running':
      return 'bg-blue-500';
    case 'awaiting_approval':
      return 'bg-amber-500';
    case 'error':
    case 'rejected':
      return 'bg-rose-500';
    default:
      return 'bg-slate-600';
  }
}

function getInitialSelectedNode(tasks: TaskItem[]): SelectedNode {
  const awaiting = tasks.find((t) => t.status === 'awaiting_approval');
  if (awaiting) return { kind: 'gate', taskId: awaiting.id };
  const running = tasks.find((t) => t.status === 'running');
  if (running) return { kind: 'task', taskId: running.id };
  if (tasks[0]) return { kind: 'task', taskId: tasks[0].id };
  return { kind: 'input' };
}

export function PipelineView({
  snapshot,
  busyAction,
  onApprove,
  onReject,
  onDispatch,
  onUpdateProgress,
  onAdvanceTestStep,
  onSetConcurrency,
  onSetDraftMode,
  onAssignProfile,
  onToggleChecklist,
  onCheckAllChecklist,
  onResolveEscalation,
  onPackageDeliverable,
  onQuickDecompose,
  onOpenConnectPc,
  onOpenContext,
  onOpenProfiles,
  onOpenDeliverables,
  onOpenNewRequest,
}: PipelineViewProps) {
  const [quickDemand, setQuickDemand] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('map');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedNode, setSelectedNode] = useState<SelectedNode>(() =>
    getInitialSelectedNode(snapshot.tasks),
  );

  // Inspector states
  const [approvalNote, setApprovalNote] = useState('');
  const [confirmAnswers, setConfirmAnswers] = useState<Record<number, string>>({});
  const [saveNoteToContext, setSaveNoteToContext] = useState(true);
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState('');
  const [technicalOpen, setTechnicalOpen] = useState(false);
  const [manualEditorOpen, setManualEditorOpen] = useState(false);
  const [manualProgress, setManualProgress] = useState(50);
  const [manualOutput, setManualOutput] = useState('');
  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(null);

  // Auto-loaded inline .md preview for artifact node (and expandable in task/gate)
  const [inlinePreviewContent, setInlinePreviewContent] = useState<string | null>(null);
  const [inlinePreviewLoading, setInlinePreviewLoading] = useState(false);
  const [inlinePreviewError, setInlinePreviewError] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const total = snapshot.tasks.length;
    const completed = snapshot.tasks.filter((t) => t.status === 'completed').length;
    const awaitingTasks = snapshot.tasks.filter((t) => t.status === 'awaiting_approval');
    const runningTasks = snapshot.tasks.filter((t) => t.status === 'running');
    const overallProgress =
      total === 0
        ? 0
        : Math.round(snapshot.tasks.reduce((sum, t) => sum + t.progress, 0) / total);

    return {
      total,
      completed,
      awaitingTasks,
      runningTasks,
      overallProgress,
      allDone: total > 0 && completed === total,
    };
  }, [snapshot.tasks]);

  const filteredTasks = useMemo(() => {
    return snapshot.tasks.filter((task) => {
      if (filter === 'antigravity' && task.agent !== 'antigravity') return false;
      if (filter === 'claude' && task.agent !== 'claude') return false;
      if (filter === 'awaiting_approval' && task.status !== 'awaiting_approval') return false;
      return true;
    });
  }, [snapshot.tasks, filter]);

  // Keep selected node valid when workflow changes (e.g., after decomposing a new demand)
  const activeTask: TaskItem | null = useMemo(() => {
    if (
      selectedNode.kind === 'task' ||
      selectedNode.kind === 'gate' ||
      selectedNode.kind === 'artifact'
    ) {
      return snapshot.tasks.find((t) => t.id === selectedNode.taskId) || snapshot.tasks[0] || null;
    }
    return null;
  }, [selectedNode, snapshot.tasks]);

  const activeArtifactExists = Boolean(
    activeTask?.expectedArtifact && activeTask.artifactVerification?.exists,
  );

  // Load artifact .md preview automatically when inspecting an Artifact node or Gate node with a file
  useEffect(() => {
    const shouldFetch =
      (selectedNode.kind === 'artifact' || selectedNode.kind === 'gate') &&
      Boolean(activeTask?.expectedArtifact) &&
      activeArtifactExists;

    if (!shouldFetch || !activeTask?.expectedArtifact) {
      setInlinePreviewContent(null);
      setInlinePreviewError(null);
      return;
    }

    let active = true;
    setInlinePreviewLoading(true);
    setInlinePreviewError(null);

    fetch(`/api/artifacts/read?path=${encodeURIComponent(activeTask.expectedArtifact)}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || 'Não foi possível ler o arquivo.');
        if (active) setInlinePreviewContent(String(body.content || ''));
      })
      .catch((err) => {
        if (active) {
          setInlinePreviewError(err instanceof Error ? err.message : 'Erro ao ler arquivo.');
        }
      })
      .finally(() => {
        if (active) setInlinePreviewLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedNode.kind, activeTask?.expectedArtifact, activeArtifactExists, snapshot.fileHash]);

  const nextDependentTasks = useMemo(() => {
    if (!activeTask) return [];
    return snapshot.tasks.filter((t) => t.dependsOn.includes(activeTask.id));
  }, [activeTask, snapshot.tasks]);

  const handleSelectNode = (node: SelectedNode) => {
    setSelectedNode(node);
    setRejectMode(false);
    setConfirmAnswers({});
    setManualEditorOpen(false);
    if (node.kind === 'task' || node.kind === 'gate' || node.kind === 'artifact') {
      const t = snapshot.tasks.find((item) => item.id === node.taskId);
      if (t) {
        setManualProgress(t.progress);
        setManualOutput(t.output === '_Ainda sem saída registrada._' ? '' : t.output);
      }
    }
  };

  const handleQuickDemandSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = quickDemand.trim();
    if (!text) return;
    const ok = await onQuickDecompose(text);
    if (ok) {
      setQuickDemand('');
      setSelectedNode({ kind: 'orchestrator' });
    }
  };

  const buildApprovalNote = (task: TaskItem): string => {
    const parts: string[] = [];
    if (task.pendingConfirmations.length > 0) {
      task.pendingConfirmations.forEach((question, idx) => {
        const ans = (confirmAnswers[idx] || '').trim();
        if (ans) parts.push(`Confirmação ${idx + 1} (${question}): ${ans}`);
      });
    }
    const free = approvalNote.trim();
    if (free) parts.push(free);
    return parts.join(' | ');
  };

  const firstAwaiting = metrics.awaitingTasks[0] || null;
  const hasSecurityAlert = snapshot.securityFindings.length > 0;

  const activeTaskReadyToApprove =
    activeTask !== null &&
    activeTask.status === 'awaiting_approval' &&
    !activeTask.escalated &&
    activeTask.securityAlerts.length === 0 &&
    activeTask.pendingConfirmations.length === 0 &&
    activeTask.approvalChecklist.every((i) => i.checked) &&
    (!activeTask.expectedArtifact ||
      (Boolean(activeTask.artifactVerification?.exists) &&
        Boolean(activeTask.artifactVerification?.nonEmpty)));

  return (
    <div className="space-y-4">
      {/* 1. Top Inline Demand Bar (matches reference screenshot) */}
      <form
        onSubmit={handleQuickDemandSubmit}
        className="maestro-card rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center gap-3"
      >
        <div className="flex items-center gap-2 shrink-0">
          <Zap className="w-4 h-4 text-blue-400 shrink-0" aria-hidden="true" />
          <label htmlFor="quick-demand-input" className="text-xs font-semibold text-slate-200 whitespace-nowrap">
            Demanda:
          </label>
        </div>

        <input
          id="quick-demand-input"
          type="text"
          value={quickDemand}
          onChange={(e) => setQuickDemand(e.target.value)}
          placeholder="Ex.: Criar módulo Python com testes pytest e relatório de auditoria..."
          disabled={busyAction !== null}
          className="flex-1 min-w-0 px-3.5 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
        />

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={busyAction !== null || quickDemand.trim().length < 3}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            {busyAction === 'decompose' ? 'Criando fluxo...' : 'Disparar no Fluxo'}
          </button>
          <button
            type="button"
            onClick={onOpenNewRequest}
            className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#0B1120] border border-blue-400/20 hover:text-white hover:border-blue-400/40 rounded-lg transition-colors whitespace-nowrap"
          >
            Opções
          </button>
        </div>
      </form>

      {/* 2. Compact Controls & Status Strip */}
      <section className="maestro-card rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {/* Quick Mode Controls */}
          <div className="flex items-center gap-1.5">
            <div
              className="flex items-center gap-0.5 p-0.5 bg-[#080C17] border border-blue-400/18 rounded-lg"
              role="group"
              aria-label="Execução das IAs"
            >
              <button
                type="button"
                onClick={() => void onSetConcurrency(2)}
                disabled={busyAction !== null}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  snapshot.metadata.maxParallelAgents >= 2
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                2 IAs juntas
              </button>
              <button
                type="button"
                onClick={() => void onSetConcurrency(1)}
                disabled={busyAction !== null}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  snapshot.metadata.maxParallelAgents <= 1
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                1 por vez
              </button>
            </div>

            <button
              type="button"
              onClick={() => void onSetDraftMode(!snapshot.metadata.draftMode)}
              disabled={busyAction !== null}
              className={`px-2.5 py-1.5 text-[11px] font-medium border rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                snapshot.metadata.draftMode
                  ? 'text-emerald-200 bg-[#071F17] border-emerald-500/35'
                  : 'text-amber-200 bg-[#1C1609] border-amber-500/35'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {snapshot.metadata.draftMode ? 'Modo Rascunho' : 'Modo Livre'}
            </button>

            <button
              type="button"
              onClick={onOpenConnectPc}
              className={`px-2.5 py-1.5 text-[11px] font-medium border rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                snapshot.worker.connected
                  ? 'text-emerald-200 bg-[#071F17] border-emerald-500/30'
                  : 'text-slate-300 bg-[#0B1120] border-blue-400/18 hover:text-white hover:border-blue-400/35'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  snapshot.worker.connected ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
                aria-hidden="true"
              />
              {snapshot.worker.connected ? 'PC Conectado' : 'Conectar PC'}
            </button>
          </div>

          <span className="hidden lg:inline text-slate-700" aria-hidden="true">
            |
          </span>

          {/* Progress summary */}
          <div className="flex items-center gap-2.5">
            <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-transform duration-200 origin-left ${
                  metrics.allDone ? 'bg-emerald-500' : 'bg-blue-500'
                }`}
                style={{ transform: `scaleX(${metrics.overallProgress / 100})` }}
              />
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
              {metrics.completed}/{metrics.total} prontas · {metrics.overallProgress}%
            </span>
          </div>
        </div>

        {/* Contextual Next Action Button */}
        <div className="flex items-center gap-2 shrink-0">
          {hasSecurityAlert ? (
            <button
              type="button"
              onClick={onOpenDeliverables}
              className="px-3.5 py-1.5 text-xs font-semibold text-rose-100 bg-rose-600 hover:bg-rose-500 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              {snapshot.securityFindings.length} alerta(s) de segurança
            </button>
          ) : firstAwaiting ? (
            <button
              type="button"
              onClick={() => handleSelectNode({ kind: 'gate', taskId: firstAwaiting.id })}
              className="px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Abrir Portão APR-{firstAwaiting.id}
            </button>
          ) : metrics.allDone ? (
            <button
              type="button"
              onClick={() => void onPackageDeliverable()}
              disabled={busyAction !== null}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
              Empacotar Entrega (.md)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onAdvanceTestStep()}
              disabled={busyAction !== null}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Simular próximo passo
            </button>
          )}
        </div>
      </section>

      {/* 3. Main 2-Column Visual Workspace: Horizontal Node Map (Left 8) + Contextual Inspector (Right 4) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: Visual 5-Column Map Card */}
        <section className="xl:col-span-8 maestro-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-blue-400/15 flex flex-wrap items-center justify-between gap-2.5 bg-[#0B1120]">
            <div className="min-w-0">
              <h1 className="font-display text-sm font-semibold text-white truncate">
                Mapa Visual — {snapshot.metadata.title}
              </h1>
              <p className="text-[11px] text-slate-400 truncate">
                Núcleo local coordenando Antigravity e Claude via workflow.md
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                className="flex items-center gap-0.5 p-0.5 bg-[#080C17] border border-blue-400/15 rounded-lg"
                role="group"
                aria-label="Modo de visualização"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors flex items-center gap-1 whitespace-nowrap ${
                    viewMode === 'map'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <GitBranch className="w-3 h-3" aria-hidden="true" />
                  Mapa
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors flex items-center gap-1 whitespace-nowrap ${
                    viewMode === 'list'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List className="w-3 h-3" aria-hidden="true" />
                  Lista
                </button>
              </div>

              <div className="flex items-center gap-0.5 p-0.5 bg-[#080C17] border border-blue-400/15 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'Todas' },
                    { id: 'awaiting_approval', label: 'Portões' },
                    { id: 'antigravity', label: 'Antigravity' },
                    { id: 'claude', label: 'Claude' },
                  ] as Array<{ id: FilterMode; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      filter === tab.id
                        ? 'bg-[#172342] text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {viewMode === 'map' ? (
            <OrchestrationFlowMap
              snapshot={snapshot}
              tasks={filteredTasks}
              selectedNode={selectedNode}
              onSelectNode={handleSelectNode}
            />
          ) : (
            <div className="divide-y divide-blue-400/12">
              {filteredTasks.length === 0 ? (
                <div className="px-6 py-12 text-center text-sm text-slate-400">
                  Nenhuma etapa corresponde ao filtro atual.
                </div>
              ) : (
                filteredTasks.map((task) => {
                  const isSelected = activeTask?.id === task.id;
                  return (
                    <div
                      key={task.id}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        handleSelectNode({
                          kind: task.status === 'awaiting_approval' ? 'gate' : 'task',
                          taskId: task.id,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectNode({
                            kind: task.status === 'awaiting_approval' ? 'gate' : 'task',
                            taskId: task.id,
                          });
                        }
                      }}
                      className={`px-5 py-3.5 transition-colors cursor-pointer ${
                        isSelected ? 'bg-blue-500/12' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs text-slate-400">
                            <span className="font-mono font-semibold text-white">{task.id}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                task.agent === 'antigravity'
                                  ? 'text-teal-300 font-medium'
                                  : 'text-amber-300 font-medium'
                              }
                            >
                              {formatAgentName(task.agent)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{task.subagent}</span>
                          </div>
                          <h3 className="mt-0.5 text-sm font-semibold text-white truncate">
                            {task.title}
                          </h3>
                        </div>

                        <div className="text-right shrink-0">
                          <div className={`text-xs font-semibold ${getStatusTextClass(task.status)}`}>
                            {getStatusLabel(task.status)}
                          </div>
                          <div className="font-mono text-xs text-slate-400 tabular-nums">
                            {task.progress}%
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 h-1.5 bg-slate-800/90 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-transform duration-200 origin-left ${getProgressBarClass(task.status)}`}
                          style={{ transform: `scaleX(${task.progress / 100})` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* RIGHT: Contextual Node Inspector (adapts to whichever column/node is clicked) */}
        <aside className="xl:col-span-4 maestro-card rounded-xl overflow-hidden">
          {/* MODE 1: INPUT NODE */}
          {selectedNode.kind === 'input' && (
            <div className="p-5 space-y-4">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                  Etapa 1 · Entrada
                </span>
                <h2 className="mt-2.5 font-display text-base font-semibold text-white">
                  {snapshot.metadata.title}
                </h2>
                <p className="mt-1 text-xs text-slate-400 font-mono">
                  {snapshot.metadata.workflowId} · {snapshot.tasks.length} etapa(s)
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-[#0B1120] border border-blue-400/15 space-y-1.5 text-xs">
                <div className="font-semibold text-slate-200">Objetivo da Demanda</div>
                <p className="text-slate-300 leading-relaxed">
                  {snapshot.metadata.objective || 'Nenhum objetivo registrado.'}
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-[#0B1120] border border-blue-400/15 space-y-1.5 text-xs">
                <div className="font-semibold text-slate-200">Contexto Global (context.md)</div>
                <p className="text-slate-400 leading-relaxed line-clamp-4">
                  {snapshot.context.sections.rulesAndConventions ||
                    snapshot.context.sections.objective ||
                    'Regras fixas compartilhadas com Antigravity e Claude.'}
                </p>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={onOpenContext}
                  className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                >
                  Editar Contexto Global
                </button>
                <button
                  type="button"
                  onClick={onOpenNewRequest}
                  className="w-full px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1120] border border-blue-400/20 hover:border-blue-400/40 rounded-lg transition-colors"
                >
                  Nova solicitação com opções avançadas
                </button>
              </div>
            </div>
          )}

          {/* MODE 2: ORCHESTRATOR NODE */}
          {selectedNode.kind === 'orchestrator' && (
            <div className="p-5 space-y-4">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md bg-blue-500/15 text-blue-300 border border-blue-400/35">
                  Etapa 2 · Orquestrador Local
                </span>
                <h2 className="mt-2.5 font-display text-base font-semibold text-white">
                  Orquestrador Python
                </h2>
                <p className="mt-1 text-xs text-slate-400 font-mono">
                  {snapshot.worker.connected
                    ? 'Worker conectado via WebSocket'
                    : 'Modo local (sem worker conectado)'}
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-[#0B1120] border border-blue-400/15 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Agente 1</span>
                  <span className="font-mono text-teal-300">
                    {snapshot.worker.adapters.antigravity || 'Antigravity local'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Agente 2</span>
                  <span className="font-mono text-amber-300">
                    {snapshot.worker.adapters.claude || 'Claude local'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Hash workflow.md</span>
                  <span className="font-mono text-slate-200">
                    {snapshot.fileHash.slice(0, 12)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Progresso geral</span>
                  <span className="font-mono text-white tabular-nums">
                    {metrics.completed}/{metrics.total} ({metrics.overallProgress}%)
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => void onAdvanceTestStep()}
                  disabled={busyAction !== null || metrics.allDone}
                  className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Simular avanço do fluxo
                </button>
                <button
                  type="button"
                  onClick={onOpenConnectPc}
                  className="w-full px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1120] border border-blue-400/20 hover:border-blue-400/40 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                >
                  <PlugZap className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                  {snapshot.worker.connected ? 'Ver conexão do PC' : 'Conectar Python no PC'}
                </button>
              </div>
            </div>
          )}

          {/* MODE 3: SUBAGENT TASK NODE */}
          {selectedNode.kind === 'task' && activeTask && (
            <div className="divide-y divide-blue-400/12">
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md bg-blue-500/15 text-blue-300 border border-blue-400/35">
                    Etapa 3 · Subagente
                  </span>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${getStatusTextClass(activeTask.status)}`}
                  >
                    {getStatusLabel(activeTask.status)} · {activeTask.progress}%
                  </span>
                </div>

                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    {activeTask.id} · {activeTask.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    <span
                      className={
                        activeTask.agent === 'antigravity'
                          ? 'text-teal-300 font-semibold'
                          : 'text-amber-300 font-semibold'
                      }
                    >
                      {formatAgentName(activeTask.agent)}
                    </span>{' '}
                    · {activeTask.subagent}
                  </p>
                </div>

                <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-transform duration-200 origin-left ${getProgressBarClass(activeTask.status)}`}
                    style={{ transform: `scaleX(${activeTask.progress / 100})` }}
                  />
                </div>

                {/* Quick Jump Buttons to Gate / Artifact */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {hasHumanGate(activeTask) && (
                    <button
                      type="button"
                      onClick={() => handleSelectNode({ kind: 'gate', taskId: activeTask.id })}
                      className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                        activeTask.status === 'awaiting_approval'
                          ? 'bg-amber-400 text-amber-950 hover:bg-amber-300'
                          : 'bg-[#0B1120] text-slate-200 border border-blue-400/20 hover:border-blue-400/40'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Portão APR-{activeTask.id}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSelectNode({ kind: 'artifact', taskId: activeTask.id })}
                    className="flex-1 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0B1120] border border-blue-400/20 hover:border-blue-400/40 rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                    Ver Entrega
                  </button>
                </div>
              </div>

              {/* Task Output */}
              <div className="p-5 space-y-2">
                <h3 className="text-xs font-semibold text-slate-300">Saída da IA local</h3>
                <pre className="p-3 text-xs font-mono text-slate-200 bg-[#080C17] border border-blue-400/15 rounded-lg whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                  {activeTask.output}
                </pre>
              </div>

              {/* Collapsed Technical Controls */}
              <div>
                <button
                  type="button"
                  onClick={() => setTechnicalOpen((prev) => !prev)}
                  aria-expanded={technicalOpen}
                  className="w-full px-5 py-3 bg-[#0B1120] hover:bg-[#0E162B] transition-colors flex items-center justify-between gap-2 text-xs font-medium text-slate-400 hover:text-slate-200"
                >
                  <span>Detalhes técnicos (perfil, prompt e ajuste manual)</span>
                  {technicalOpen ? (
                    <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {technicalOpen && (
                  <div className="divide-y divide-blue-400/12 border-t border-blue-400/12">
                    <div className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                      <select
                        aria-label="Perfil do subagente"
                        value={activeTask.profileId || ''}
                        disabled={busyAction !== null}
                        onChange={(e) =>
                          void onAssignProfile(activeTask.id, e.target.value, false)
                        }
                        className="min-w-0 flex-1 px-2.5 py-1.5 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                      >
                        <option value="">Sem perfil vinculado</option>
                        {snapshot.profiles.map((prof) => (
                          <option key={prof.id} value={prof.id}>
                            {prof.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={onOpenProfiles}
                        className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
                      >
                        Perfis
                      </button>
                    </div>

                    <div className="px-5 py-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-300">Prompt</span>
                        <button
                          type="button"
                          onClick={() => void onDispatch(activeTask.id)}
                          disabled={busyAction !== null}
                          className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1 whitespace-nowrap"
                        >
                          <Send className="w-3 h-3" aria-hidden="true" />
                          Reenviar
                        </button>
                      </div>
                      <pre className="p-2.5 text-[11px] font-mono text-slate-300 bg-[#080C17] border border-blue-400/15 rounded-lg whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto">
                        {activeTask.prompt}
                      </pre>
                    </div>

                    <div className="px-5 py-3.5 space-y-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setManualProgress(activeTask.progress);
                          setManualOutput(
                            activeTask.output === '_Ainda sem saída registrada._'
                              ? ''
                              : activeTask.output,
                          );
                          setManualEditorOpen((prev) => !prev);
                        }}
                        className="text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                        {manualEditorOpen ? 'Fechar ajuste manual' : 'Editar progresso manualmente'}
                      </button>

                      {manualEditorOpen && (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-xs text-slate-400">
                            <span>Progresso</span>
                            <span className="font-mono font-semibold text-white tabular-nums">
                              {manualProgress}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={manualProgress}
                            onChange={(e) => setManualProgress(Number(e.target.value))}
                            className="w-full accent-blue-500"
                          />
                          <textarea
                            rows={3}
                            value={manualOutput}
                            onChange={(e) => setManualOutput(e.target.value)}
                            placeholder="Saída retornada pela IA local..."
                            className="w-full p-2.5 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const status: TaskStatus =
                                manualProgress >= 100
                                  ? 'completed'
                                  : manualProgress > 0
                                    ? 'running'
                                    : 'pending';
                              const ok = await onUpdateProgress(
                                activeTask.id,
                                manualProgress,
                                status,
                                manualOutput,
                              );
                              if (ok) setManualEditorOpen(false);
                            }}
                            disabled={busyAction !== null}
                            className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg"
                          >
                            Salvar progresso
                          </button>
                        </div>
                      )}
                    </div>

                    {nextDependentTasks.length > 0 && (
                      <div className="px-5 py-3 bg-[#080C17]/60 space-y-1.5 text-xs">
                        <div className="text-slate-400">Libera na sequência:</div>
                        {nextDependentTasks.map((nextTask) => (
                          <button
                            key={nextTask.id}
                            type="button"
                            onClick={() => handleSelectNode({ kind: 'task', taskId: nextTask.id })}
                            className="w-full flex items-center justify-between gap-2 text-left text-slate-200 hover:text-blue-300"
                          >
                            <span className="truncate flex items-center gap-1.5">
                              <span className="font-mono text-white">{nextTask.id}</span>
                              <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                              <span className="truncate">{nextTask.title}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODE 4: HUMAN GATE NODE (HITL) */}
          {selectedNode.kind === 'gate' && activeTask && (
            <div className="divide-y divide-blue-400/12">
              <div className="p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md border ${
                      activeTask.securityAlerts.length > 0 || activeTask.escalated
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                        : activeTask.status === 'completed' || activeTask.approved
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : activeTask.status === 'awaiting_approval'
                            ? 'bg-amber-500/18 text-amber-300 border-amber-500/40'
                            : 'bg-slate-700/40 text-slate-300 border-slate-500/35'
                    }`}
                  >
                    Etapa 4 · Portão Humano (HITL)
                  </span>
                </div>

                <h2 className="font-display text-base font-semibold text-white">
                  APR-{activeTask.id} · {activeTask.title}
                </h2>
                <p className="text-xs text-slate-400">
                  Subagente:{' '}
                  <span className="text-slate-200 font-medium">
                    {formatAgentName(activeTask.agent)} ({activeTask.subagent})
                  </span>
                </p>
              </div>

              {/* Security Alert */}
              {activeTask.securityAlerts.length > 0 && (
                <div className="p-5 bg-[#210B10] space-y-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-rose-200">
                        Dado sensível detectado ({activeTask.securityAlerts.length})
                      </div>
                      <p className="mt-0.5 text-rose-200/80">
                        Peça ajuste ao agente para remover segredos antes de liberar.
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-1.5">
                    {activeTask.securityAlerts.map((alert, idx) => (
                      <li
                        key={`${alert.ruleId}-${idx}`}
                        className="px-2.5 py-1.5 bg-[#15070B] border border-rose-500/30 rounded-lg flex items-center justify-between gap-2"
                      >
                        <span className="text-rose-200 truncate">{alert.label}</span>
                        <code className="font-mono text-[11px] text-rose-300 shrink-0">
                          {alert.maskedPreview}
                        </code>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Escalation */}
              {activeTask.escalated && (
                <div className="p-5 bg-[#210B10] space-y-3 text-xs">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-rose-200">
                        Limite de tentativas ({activeTask.attempts}/{activeTask.maxAttempts})
                      </div>
                      <p className="mt-0.5 text-rose-200/80">
                        Troque a IA local ou reinicie as tentativas para destravar este portão.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void onResolveEscalation(activeTask.id, 'switch_agent_retry')
                      }
                      disabled={busyAction !== null}
                      className="w-full px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg flex items-center justify-center gap-1.5"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      Trocar para {activeTask.agent === 'antigravity' ? 'Claude' : 'Antigravity'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResolveEscalation(activeTask.id, 'reset_retry')}
                      disabled={busyAction !== null}
                      className="w-full px-3 py-2 text-xs font-medium text-slate-200 bg-[#0F1629] border border-blue-400/25 rounded-lg"
                    >
                      Tentar novamente
                    </button>
                  </div>
                </div>
              )}

              {/* Active Decision Controls (Awaiting Approval) */}
              {activeTask.status === 'awaiting_approval' && !activeTask.escalated && (
                <div className="p-5 bg-[#1C1609]/80 space-y-3.5">
                  {activeTask.pendingConfirmations.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                        Responda para liberar:
                      </div>
                      {activeTask.pendingConfirmations.map((question, idx) => (
                        <div key={`q-${idx}`} className="space-y-1">
                          <label className="block text-xs text-amber-100">
                            {idx + 1}. {question}
                          </label>
                          <input
                            type="text"
                            value={confirmAnswers[idx] || ''}
                            onChange={(e) =>
                              setConfirmAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                            }
                            placeholder="Sua resposta..."
                            className="w-full px-3 py-2 text-xs bg-[#0B101D] border border-amber-500/35 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                          />
                        </div>
                      ))}
                      <label className="flex items-center gap-2 text-[11px] text-amber-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveNoteToContext}
                          onChange={(e) => setSaveNoteToContext(e.target.checked)}
                          className="rounded accent-blue-500"
                        />
                        <span>Salvar resposta no context.md</span>
                      </label>
                    </div>
                  )}

                  {activeTask.approvalChecklist.length > 0 && (
                    <div className="p-3 rounded-lg bg-[#0F1629]/90 border border-blue-400/18 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">Antes de aprovar, confira</span>
                        <button
                          type="button"
                          onClick={() =>
                            void onCheckAllChecklist(
                              activeTask.id,
                              !activeTask.approvalChecklist.every((i) => i.checked),
                            )
                          }
                          disabled={busyAction !== null}
                          className="text-[11px] font-medium text-blue-400 hover:text-blue-300"
                        >
                          {activeTask.approvalChecklist.every((i) => i.checked)
                            ? 'Desmarcar'
                            : 'Marcar todos'}
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {activeTask.approvalChecklist.map((item, idx) => (
                          <label
                            key={`${activeTask.id}-chk-${idx}`}
                            className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={item.checked}
                              disabled={busyAction !== null}
                              onChange={(e) =>
                                void onToggleChecklist(activeTask.id, idx, e.target.checked)
                              }
                              className="mt-0.5 rounded accent-blue-500"
                            />
                            <span className={item.checked ? 'line-through text-slate-500' : ''}>
                              {item.text}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeTaskReadyToApprove && (
                    <div className="px-3 py-2 rounded-lg bg-[#071F17] border border-emerald-500/35 flex items-center gap-2 text-xs text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Tudo conferido — pronto para liberar.</span>
                    </div>
                  )}

                  {!rejectMode ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={approvalNote}
                        onChange={(e) => setApprovalNote(e.target.value)}
                        placeholder="Nota opcional para a próxima etapa..."
                        className="w-full px-3 py-2 text-xs bg-[#0B101D] border border-amber-500/30 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const finalNote = buildApprovalNote(activeTask);
                            const ok = await onApprove(
                              activeTask.id,
                              finalNote,
                              activeTask.pendingConfirmations.length > 0 && saveNoteToContext,
                            );
                            if (ok) {
                              setApprovalNote('');
                              setConfirmAnswers({});
                            }
                          }}
                          disabled={
                            busyAction !== null ||
                            (activeTask.approvalChecklist.length > 0 &&
                              !activeTask.approvalChecklist.every((i) => i.checked)) ||
                            (Boolean(activeTask.expectedArtifact) &&
                              (!activeTask.artifactVerification?.exists ||
                                !activeTask.artifactVerification.nonEmpty))
                          }
                          className="flex-1 px-3.5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Aprovar e liberar
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectMode(true)}
                          disabled={busyAction !== null}
                          className="px-3.5 py-2.5 text-xs font-medium text-rose-200 bg-[#0F1629] border border-rose-500/35 hover:bg-rose-500/15 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Pedir ajuste
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <textarea
                        rows={3}
                        value={rejectFeedback}
                        onChange={(e) => setRejectFeedback(e.target.value)}
                        placeholder="Explique o que a IA deve corrigir..."
                        className="w-full px-3 py-2 text-xs bg-[#0B101D] border border-rose-500/40 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-400"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await onReject(activeTask.id, rejectFeedback);
                            if (ok) {
                              setRejectFeedback('');
                              setRejectMode(false);
                            }
                          }}
                          disabled={busyAction !== null}
                          className="flex-1 px-3 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Devolver ao {formatAgentName(activeTask.agent)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectMode(false)}
                          className="px-3 py-2 text-xs text-slate-300 hover:text-white"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Already Approved / Released Gate */}
              {(activeTask.status === 'completed' || activeTask.approved) && (
                <div className="p-5 space-y-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-[#071F17] border border-emerald-500/35 space-y-1">
                    <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                      <LockOpen className="w-3.5 h-3.5" />
                      Portão liberado por você
                    </div>
                    <p className="text-emerald-100/80 leading-relaxed">
                      Esta etapa foi aprovada e o fluxo prosseguiu de forma determinística no
                      workflow.md.
                    </p>
                  </div>

                  {activeTask.approvalNote && (
                    <div className="p-3 rounded-lg bg-[#0B1120] border border-blue-400/15">
                      <span className="font-semibold text-slate-200 block mb-0.5">Sua nota:</span>
                      <span className="text-slate-300">{activeTask.approvalNote}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => handleSelectNode({ kind: 'artifact', taskId: activeTask.id })}
                    className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                  >
                    Ver Entrega (.md)
                  </button>
                </div>
              )}

              {/* Locked Gate (Waiting for Subagent to finish) */}
              {activeTask.status !== 'awaiting_approval' &&
                activeTask.status !== 'completed' &&
                !activeTask.approved &&
                !activeTask.escalated && (
                  <div className="p-5 space-y-3 text-xs">
                    <div className="p-3.5 rounded-lg bg-[#0B1120] border border-slate-600/40 text-slate-300 leading-relaxed">
                      Este portão será aberto automaticamente assim que{' '}
                      <strong className="text-white">{formatAgentName(activeTask.agent)}</strong>{' '}
                      concluir a etapa <span className="font-mono text-white">{activeTask.id}</span>.
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectNode({ kind: 'task', taskId: activeTask.id })}
                      className="w-full px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1120] border border-blue-400/20 hover:border-blue-400/40 rounded-lg transition-colors"
                    >
                      Inspecionar Subagente {activeTask.id}
                    </button>
                  </div>
                )}

              {/* Quick Preview of Output right inside the Gate Inspector */}
              {activeTask.expectedArtifact && activeArtifactExists && (
                <div className="p-5 space-y-2 bg-[#0B1120]">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-200 truncate">
                      Prévia: {activeTask.expectedArtifact.split('/').pop()}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewArtifactPath(activeTask.expectedArtifact)}
                      className="text-blue-400 hover:text-blue-300 flex items-center gap-1 shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Tela cheia
                    </button>
                  </div>
                  <div className="rounded-lg bg-[#070B14] border border-blue-400/18 p-3 max-h-40 overflow-y-auto">
                    {inlinePreviewLoading ? (
                      <p className="font-mono text-[11px] text-slate-400">Carregando...</p>
                    ) : inlinePreviewError ? (
                      <p className="font-mono text-[11px] text-rose-400">{inlinePreviewError}</p>
                    ) : (
                      <pre className="font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {inlinePreviewContent || activeTask.output}
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MODE 5: ARTIFACT / DELIVERY NODE */}
          {selectedNode.kind === 'artifact' && activeTask && (
            <div className="p-5 space-y-4">
              <div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md border ${
                    activeTask.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-blue-500/15 text-blue-300 border-blue-400/35'
                  }`}
                >
                  Etapa 5 · Entrega (.md)
                </span>
                <h2 className="mt-2.5 font-display text-base font-semibold text-white truncate">
                  {activeTask.expectedArtifact
                    ? activeTask.expectedArtifact.split('/').pop()
                    : `Saída ${activeTask.id}`}
                </h2>
                <p className="mt-0.5 text-xs font-mono text-slate-400 truncate">
                  {activeTask.expectedArtifact || `workflow.md#${activeTask.id}`}
                </p>
              </div>

              {/* Status Banner (mirrors reference's clean boxed cards) */}
              <div className="p-3.5 rounded-lg bg-[#0B1120] border border-blue-400/18 text-xs text-slate-300 leading-relaxed flex items-start gap-2.5">
                {activeArtifactExists ? (
                  <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <FileWarning className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                )}
                <div>
                  {activeArtifactExists
                    ? 'Arquivo salvo no disco e verificado pelo orquestrador local.'
                    : activeTask.status === 'completed'
                      ? 'Saída concluída e registrada diretamente no workflow.md.'
                      : 'Entrega aguardando conclusão da etapa e liberação do portão humano.'}
                </div>
              </div>

              {/* Deterministic Receipt Box */}
              <div className="p-3.5 rounded-lg bg-[#0B1120] border border-blue-400/18 space-y-1.5 text-xs">
                <div className="font-semibold text-white">Registro Determinístico</div>
                <div className="font-mono text-[11px] text-slate-300 space-y-0.5">
                  <div>
                    <span className="text-slate-500">Etapa:</span> {activeTask.id} (
                    {formatAgentName(activeTask.agent)})
                  </div>
                  <div>
                    <span className="text-slate-500">Hash workflow.md:</span>{' '}
                    {snapshot.fileHash.slice(0, 14)}
                  </div>
                  {activeTask.artifactVerification?.sizeBytes ? (
                    <div>
                      <span className="text-slate-500">Tamanho:</span>{' '}
                      {(activeTask.artifactVerification.sizeBytes / 1024).toFixed(2)} KB
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Inline .md File Content Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-300">Conteúdo da entrega</span>
                  {activeArtifactExists && activeTask.expectedArtifact && (
                    <button
                      type="button"
                      onClick={() => setPreviewArtifactPath(activeTask.expectedArtifact)}
                      className="text-blue-400 hover:text-blue-300 flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Tela cheia
                    </button>
                  )}
                </div>
                <div className="rounded-lg bg-[#070B14] border border-blue-400/18 p-3 max-h-48 overflow-y-auto">
                  {inlinePreviewLoading ? (
                    <p className="font-mono text-[11px] text-slate-400">Carregando arquivo...</p>
                  ) : inlinePreviewError ? (
                    <p className="font-mono text-[11px] text-rose-400">{inlinePreviewError}</p>
                  ) : (
                    <pre className="font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {inlinePreviewContent || activeTask.output}
                    </pre>
                  )}
                </div>
              </div>

              {/* Bottom Actions (matches reference's stacked clean buttons) */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => void onPackageDeliverable()}
                  disabled={busyAction !== null}
                  className="w-full px-3.5 py-2 text-xs font-medium text-slate-100 bg-[#0B1120] border border-blue-400/25 hover:border-blue-400/50 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                >
                  <PackagePlus className="w-3.5 h-3.5 text-blue-400" />
                  Empacotar Entrega Final (.md)
                </button>
                {hasHumanGate(activeTask) ? (
                  <button
                    type="button"
                    onClick={() => handleSelectNode({ kind: 'gate', taskId: activeTask.id })}
                    className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-[#172342] hover:bg-[#1E2E57] rounded-lg transition-colors"
                  >
                    Voltar ao Portão APR-{activeTask.id}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSelectNode({ kind: 'task', taskId: activeTask.id })}
                    className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-[#172342] hover:bg-[#1E2E57] rounded-lg transition-colors"
                  >
                    Voltar ao Subagente {activeTask.id}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Fallback when no tasks exist */}
          {!activeTask &&
            selectedNode.kind !== 'input' &&
            selectedNode.kind !== 'orchestrator' && (
              <div className="p-8 text-center space-y-3">
                <Cpu className="w-7 h-7 text-blue-400 mx-auto" />
                <p className="text-xs text-slate-400">
                  Digite uma demanda acima e clique em <strong>Disparar no Fluxo</strong> para
                  iniciar.
                </p>
              </div>
            )}
        </aside>
      </div>

      <ArtifactPreviewModal
        artifactPath={previewArtifactPath}
        onClose={() => setPreviewArtifactPath(null)}
      />
    </div>
  );
}
