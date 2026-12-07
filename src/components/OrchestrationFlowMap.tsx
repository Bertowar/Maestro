import { useMemo } from 'react';
import {
  Bot,
  CheckCircle2,
  Code2,
  FileCheck2,
  FileText,
  FlaskConical,
  GitFork,
  Layers,
  Lock,
  LockOpen,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { TaskItem, WorkflowSnapshot } from '../shared/workflowTypes.ts';
import { formatAgentName } from './PipelineView.tsx';

export type SelectedNode =
  | { kind: 'input' }
  | { kind: 'orchestrator' }
  | { kind: 'task'; taskId: string }
  | { kind: 'gate'; taskId: string }
  | { kind: 'artifact'; taskId: string };

interface OrchestrationFlowMapProps {
  snapshot: WorkflowSnapshot;
  tasks: TaskItem[];
  selectedNode: SelectedNode;
  onSelectNode: (node: SelectedNode) => void;
}

type NodeTone = 'emerald' | 'blue' | 'amber' | 'slate' | 'rose';

export function hasHumanGate(task: TaskItem): boolean {
  return (
    task.requiresApproval ||
    task.status === 'awaiting_approval' ||
    task.pendingConfirmations.length > 0 ||
    task.escalated ||
    task.securityAlerts.length > 0
  );
}

const TONE_CARD_STYLES: Record<
  NodeTone,
  {
    base: string;
    selected: string;
    badge: string;
    icon: string;
    stroke: string;
    bar: string;
  }
> = {
  emerald: {
    base: 'bg-[#071A15]/95 border-emerald-500/65 hover:border-emerald-400',
    selected: 'bg-[#09241D] border-emerald-400 ring-2 ring-emerald-400/35 shadow-[0_0_24px_rgba(16,185,129,0.18)]',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    icon: 'text-emerald-400',
    stroke: '#10b981',
    bar: 'bg-emerald-500',
  },
  blue: {
    base: 'bg-[#0B1730]/95 border-blue-500/75 hover:border-blue-400',
    selected: 'bg-[#0E2044] border-blue-400 ring-2 ring-blue-400/40 shadow-[0_0_24px_rgba(59,130,246,0.22)]',
    badge: 'bg-blue-500/18 text-blue-300 border-blue-400/40',
    icon: 'text-blue-400',
    stroke: '#3b82f6',
    bar: 'bg-blue-500',
  },
  amber: {
    base: 'bg-[#1D1609]/95 border-amber-500/75 hover:border-amber-400',
    selected: 'bg-[#261D0B] border-amber-400 ring-2 ring-amber-400/40 shadow-[0_0_24px_rgba(245,158,11,0.22)]',
    badge: 'bg-amber-500/18 text-amber-300 border-amber-500/40',
    icon: 'text-amber-400',
    stroke: '#f59e0b',
    bar: 'bg-amber-500',
  },
  rose: {
    base: 'bg-[#210B10]/95 border-rose-500/75 hover:border-rose-400',
    selected: 'bg-[#2B0E15] border-rose-400 ring-2 ring-rose-400/40 shadow-[0_0_24px_rgba(244,63,94,0.22)]',
    badge: 'bg-rose-500/18 text-rose-300 border-rose-500/40',
    icon: 'text-rose-400',
    stroke: '#f43f5e',
    bar: 'bg-rose-500',
  },
  slate: {
    base: 'bg-[#0D1426]/95 border-slate-600/55 hover:border-slate-400/70',
    selected: 'bg-[#131E38] border-blue-400/80 ring-2 ring-blue-400/30',
    badge: 'bg-slate-700/40 text-slate-300 border-slate-500/35',
    icon: 'text-slate-400',
    stroke: '#475569',
    bar: 'bg-slate-500',
  },
};

function getTaskTone(task: TaskItem): NodeTone {
  if (task.escalated || task.securityAlerts.length > 0 || task.status === 'error' || task.status === 'rejected') {
    return 'rose';
  }
  if (task.status === 'completed') return 'emerald';
  if (task.status === 'awaiting_approval') return 'amber';
  if (task.status === 'running') return 'blue';
  return 'slate';
}

function getTaskShortBadge(task: TaskItem): string {
  if (task.escalated || task.securityAlerts.length > 0) return 'Bloqueado';
  switch (task.status) {
    case 'completed':
      return 'Concluído';
    case 'running':
      return 'Executando';
    case 'awaiting_approval':
      return 'No Portão';
    case 'queued':
      return 'Na fila';
    case 'rejected':
      return 'Em ajuste';
    case 'error':
      return 'Erro';
    default:
      return 'Aguardando';
  }
}

function getGateState(task: TaskItem): { tone: NodeTone; badge: string; detail: string; unlocked: boolean } {
  if (task.securityAlerts.length > 0) {
    return {
      tone: 'rose',
      badge: 'Bloqueado',
      detail: `${task.securityAlerts.length} alerta(s) de segurança`,
      unlocked: false,
    };
  }
  if (task.escalated) {
    return {
      tone: 'rose',
      badge: 'Escalado',
      detail: 'Limite de tentativas atingido',
      unlocked: false,
    };
  }
  if (task.status === 'completed' || task.approved) {
    return {
      tone: 'emerald',
      badge: 'Liberado',
      detail: task.approvalNote ? 'Aprovado com nota' : 'Aprovado por você',
      unlocked: true,
    };
  }
  if (task.status === 'awaiting_approval') {
    const detail =
      task.pendingConfirmations.length > 0
        ? `${task.pendingConfirmations.length} pergunta(s) [CONFIRMAR]`
        : task.approvalChecklist.length > 0
          ? `Checklist ${task.approvalChecklist.filter((c) => c.checked).length}/${task.approvalChecklist.length}`
          : 'Clique para aprovar';
    return {
      tone: 'amber',
      badge: 'Aguardando',
      detail,
      unlocked: false,
    };
  }
  return {
    tone: 'slate',
    badge: 'Travado',
    detail: 'Libera após revisão humana',
    unlocked: false,
  };
}

function getArtifactState(task: TaskItem): {
  tone: NodeTone;
  badge: string;
  fileName: string;
  subtitle: string;
} {
  const fileName = task.expectedArtifact
    ? task.expectedArtifact.split('/').pop() || task.expectedArtifact
    : `Saída ${task.id}`;
  const verified = Boolean(task.artifactVerification?.exists && task.artifactVerification.nonEmpty);

  if (task.securityAlerts.length > 0 || task.escalated) {
    return {
      tone: 'rose',
      badge: 'Retido',
      fileName,
      subtitle: 'Aguardando correção',
    };
  }

  if (task.status === 'completed') {
    const sizeKb = task.artifactVerification?.sizeBytes
      ? `${(task.artifactVerification.sizeBytes / 1024).toFixed(1)} KB`
      : 'Registrado';
    return {
      tone: 'emerald',
      badge: verified ? 'Salvo' : 'Pronto',
      fileName,
      subtitle: task.expectedArtifact ? `${sizeKb} · verificado` : 'Salvo em workflow.md',
    };
  }

  if (task.status === 'awaiting_approval') {
    return {
      tone: verified ? 'amber' : 'slate',
      badge: verified ? 'Rascunho' : 'Travado',
      fileName,
      subtitle: verified ? 'Pronto para sua revisão' : 'Aguardando portão',
    };
  }

  if (task.status === 'running') {
    return {
      tone: 'blue',
      badge: 'Gerando',
      fileName,
      subtitle: task.expectedArtifact || 'Em construção pela IA',
    };
  }

  return {
    tone: 'slate',
    badge: 'Travado',
    fileName,
    subtitle: hasHumanGate(task) ? 'Travado até aprovar' : 'Aguardando etapa',
  };
}

function getTaskIcon(task: TaskItem) {
  const hay = `${task.subagent} ${task.title} ${task.profileId || ''}`.toLowerCase();
  if (hay.includes('segur') || hay.includes('audit') || hay.includes('revis')) {
    return ShieldCheck;
  }
  if (hay.includes('qa') || hay.includes('test') || hay.includes('pytest')) {
    return FlaskConical;
  }
  if (hay.includes('arquit') || hay.includes('escop') || hay.includes('plan')) {
    return Layers;
  }
  return Code2;
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const cx = x1 + (x2 - x1) * 0.52;
  return `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
}

// Deterministic pixel coordinates for zero-drift Bézier connectors
const TOP_HEADER = 52;
const ROW_H = 98;
const ROW_GAP = 16;
const CANVAS_W = 1208;

const COLS = {
  input: { x: 20, w: 186 },
  orchestrator: { x: 248, w: 200 },
  subagent: { x: 492, w: 216 },
  gate: { x: 752, w: 194 },
  artifact: { x: 990, w: 194 },
};

export function OrchestrationFlowMap({
  snapshot,
  tasks,
  selectedNode,
  onSelectNode,
}: OrchestrationFlowMapProps) {
  const layout = useMemo(() => {
    const rowCount = Math.max(tasks.length, 1);
    const totalRowsHeight = rowCount * ROW_H + (rowCount - 1) * ROW_GAP;
    const canvasH = Math.max(336, TOP_HEADER + totalRowsHeight + 28);
    const midTop = TOP_HEADER + Math.max(0, (totalRowsHeight - ROW_H) / 2);
    const midCenterY = midTop + ROW_H / 2;

    const rows = tasks.map((task, idx) => {
      const top = TOP_HEADER + idx * (ROW_H + ROW_GAP);
      const centerY = top + ROW_H / 2;
      return { task, top, centerY };
    });

    return { canvasH, midTop, midCenterY, rows };
  }, [tasks]);

  const completedCount = snapshot.tasks.filter((t) => t.status === 'completed').length;
  const runningCount = snapshot.tasks.filter((t) => t.status === 'running').length;
  const awaitingCount = snapshot.tasks.filter((t) => t.status === 'awaiting_approval').length;
  const dangerCount = snapshot.tasks.filter(
    (t) => t.escalated || t.securityAlerts.length > 0 || t.status === 'error',
  ).length;
  const allDone = snapshot.tasks.length > 0 && completedCount === snapshot.tasks.length;

  const orchTone: NodeTone =
    dangerCount > 0
      ? 'rose'
      : allDone
        ? 'emerald'
        : awaitingCount > 0
          ? 'amber'
          : runningCount > 0
            ? 'blue'
            : 'emerald';

  const orchBadge =
    dangerCount > 0
      ? 'Atenção'
      : allDone
        ? 'Concluído'
        : awaitingCount > 0
          ? 'No Portão'
          : runningCount > 0
            ? 'Ativo'
            : 'Pronto';

  const inputSelected = selectedNode.kind === 'input';
  const orchSelected = selectedNode.kind === 'orchestrator';

  return (
    <div className="flex flex-col">
      {/* Scrollable Node-Graph Blueprint Canvas */}
      <div className="overflow-x-auto maestro-canvas-grid relative">
        {tasks.length === 0 ? (
          <div className="py-16 px-6 text-center text-sm text-slate-400">
            Nenhuma etapa corresponde ao filtro atual.
          </div>
        ) : (
          <div
            className="relative select-none"
            style={{ width: CANVAS_W, height: layout.canvasH }}
          >
            {/* Column Headers (1. ENTRADA ... 5. ENTREGA) */}
            <div
              className="absolute top-3.5 text-[11px] font-semibold tracking-wider uppercase text-slate-400 text-center"
              style={{ left: COLS.input.x, width: COLS.input.w }}
            >
              1. Entrada
            </div>
            <div
              className="absolute top-3.5 text-[11px] font-semibold tracking-wider uppercase text-slate-400 text-center"
              style={{ left: COLS.orchestrator.x, width: COLS.orchestrator.w }}
            >
              2. Orquestrador
            </div>
            <div
              className="absolute top-3.5 text-[11px] font-semibold tracking-wider uppercase text-slate-400 text-center"
              style={{ left: COLS.subagent.x, width: COLS.subagent.w }}
            >
              3. Subagentes
            </div>
            <div
              className="absolute top-3.5 text-[11px] font-semibold tracking-wider uppercase text-amber-400 text-center"
              style={{ left: COLS.gate.x, width: COLS.gate.w }}
            >
              4. Seu Portão (HITL)
            </div>
            <div
              className="absolute top-3.5 text-[11px] font-semibold tracking-wider uppercase text-slate-400 text-center"
              style={{ left: COLS.artifact.x, width: COLS.artifact.w }}
            >
              5. Entrega (.md)
            </div>

            {/* Subtle Vertical Column Dividers */}
            {[227, 470, 730, 968].map((xLine) => (
              <div
                key={`div-${xLine}`}
                aria-hidden="true"
                className="absolute top-2 bottom-2 w-px bg-blue-400/[0.06] pointer-events-none"
                style={{ left: xLine }}
              />
            ))}

            {/* SVG Cubic Bézier Edges + Port Pins */}
            <svg
              width={CANVAS_W}
              height={layout.canvasH}
              className="absolute inset-0 pointer-events-none"
              aria-hidden="true"
            >
              {/* Col 1 -> Col 2 */}
              {(() => {
                const x1 = COLS.input.x + COLS.input.w;
                const y1 = layout.midCenterY;
                const x2 = COLS.orchestrator.x;
                const y2 = layout.midCenterY;
                const stroke = TONE_CARD_STYLES.emerald.stroke;
                return (
                  <g>
                    <path
                      d={bezierPath(x1, y1, x2, y2)}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={2}
                      strokeOpacity={0.85}
                    />
                    <circle cx={x1} cy={y1} r={3.5} fill={stroke} />
                    <circle cx={x2} cy={y2} r={3.5} fill={stroke} />
                  </g>
                );
              })()}

              {/* Per-Row Edges: Col 2 -> Col 3 -> Col 4 -> Col 5 */}
              {layout.rows.map(({ task, centerY }) => {
                const taskTone = getTaskTone(task);
                const taskStroke = TONE_CARD_STYLES[taskTone].stroke;
                const gate = hasHumanGate(task);
                const gateState = getGateState(task);
                const gateStroke = TONE_CARD_STYLES[gateState.tone].stroke;
                const artifactState = getArtifactState(task);
                const artifactStroke = TONE_CARD_STYLES[artifactState.tone].stroke;

                const orchX = COLS.orchestrator.x + COLS.orchestrator.w;
                const subLeft = COLS.subagent.x;
                const subRight = COLS.subagent.x + COLS.subagent.w;
                const gateLeft = COLS.gate.x;
                const gateRight = COLS.gate.x + COLS.gate.w;
                const artLeft = COLS.artifact.x;

                return (
                  <g key={`edges-${task.id}`}>
                    {/* Col 2 -> Col 3 */}
                    <path
                      d={bezierPath(orchX, layout.midCenterY, subLeft, centerY)}
                      fill="none"
                      stroke={taskStroke}
                      strokeWidth={task.status === 'running' ? 2.4 : 2}
                      strokeOpacity={taskTone === 'slate' ? 0.55 : 0.85}
                    />
                    <circle cx={orchX} cy={layout.midCenterY} r={3.5} fill={TONE_CARD_STYLES[orchTone].stroke} />
                    <circle cx={subLeft} cy={centerY} r={3.5} fill={taskStroke} />

                    {gate ? (
                      <>
                        {/* Col 3 -> Col 4 (Gate) */}
                        <path
                          d={bezierPath(subRight, centerY, gateLeft, centerY)}
                          fill="none"
                          stroke={gateStroke}
                          strokeWidth={2}
                          strokeOpacity={gateState.tone === 'slate' ? 0.55 : 0.88}
                        />
                        <circle cx={subRight} cy={centerY} r={3.5} fill={taskStroke} />
                        <circle cx={gateLeft} cy={centerY} r={3.5} fill={gateStroke} />

                        {/* Col 4 (Gate) -> Col 5 (Artifact) */}
                        <path
                          d={bezierPath(gateRight, centerY, artLeft, centerY)}
                          fill="none"
                          stroke={artifactStroke}
                          strokeWidth={2}
                          strokeDasharray={gateState.unlocked ? undefined : '5 4'}
                          strokeOpacity={artifactState.tone === 'slate' ? 0.5 : 0.88}
                        />
                        <circle cx={gateRight} cy={centerY} r={3.5} fill={gateStroke} />
                        <circle cx={artLeft} cy={centerY} r={3.5} fill={artifactStroke} />
                      </>
                    ) : (
                      <>
                        {/* Direct pass-through Col 3 -> Col 5 (no human gate) */}
                        <path
                          d={bezierPath(subRight, centerY, artLeft, centerY)}
                          fill="none"
                          stroke={artifactStroke}
                          strokeWidth={2}
                          strokeDasharray="6 4"
                          strokeOpacity={artifactState.tone === 'slate' ? 0.5 : 0.82}
                        />
                        <circle cx={subRight} cy={centerY} r={3.5} fill={taskStroke} />
                        <circle cx={artLeft} cy={centerY} r={3.5} fill={artifactStroke} />
                      </>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* NODE 1: Entrada (User Request) */}
            <button
              type="button"
              onClick={() => onSelectNode({ kind: 'input' })}
              style={{
                left: COLS.input.x,
                top: layout.midTop,
                width: COLS.input.w,
                height: ROW_H,
              }}
              className={`absolute rounded-xl border p-3 text-left transition-all flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-400 ${
                inputSelected ? TONE_CARD_STYLES.emerald.selected : TONE_CARD_STYLES.emerald.base
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold text-white truncate">Demanda</span>
                </div>
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap shrink-0 ${TONE_CARD_STYLES.emerald.badge}`}
                >
                  Recebido
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-200 truncate">
                {snapshot.metadata.title}
              </p>
              <p className="text-[10px] text-slate-400 truncate font-mono">
                context.md · {snapshot.tasks.length} etapa(s)
              </p>
            </button>

            {/* NODE 2: Orquestrador Python */}
            <button
              type="button"
              onClick={() => onSelectNode({ kind: 'orchestrator' })}
              style={{
                left: COLS.orchestrator.x,
                top: layout.midTop,
                width: COLS.orchestrator.w,
                height: ROW_H,
              }}
              className={`absolute rounded-xl border p-3 text-left transition-all flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-400 ${
                orchSelected
                  ? TONE_CARD_STYLES[orchTone].selected
                  : TONE_CARD_STYLES[orchTone].base
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GitFork
                    className={`w-3.5 h-3.5 shrink-0 ${TONE_CARD_STYLES[orchTone].icon}`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-white truncate">Orquestrador</span>
                </div>
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap shrink-0 ${TONE_CARD_STYLES[orchTone].badge}`}
                >
                  {orchBadge}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate">
                Python Local · {snapshot.worker.connected ? 'PC Online' : 'Simulação'}
              </p>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 font-mono tabular-nums">
                <span className="truncate">
                  {snapshot.metadata.maxParallelAgents >= 2 ? 'Até 2 paralelas' : '1 por vez'}
                </span>
                <span className="text-slate-200 shrink-0">
                  {completedCount}/{snapshot.tasks.length}
                </span>
              </div>
            </button>

            {/* ROWS: Col 3 (Subagentes), Col 4 (Portão HITL), Col 5 (Entrega) */}
            {layout.rows.map(({ task, top }) => {
              const taskTone = getTaskTone(task);
              const taskStyle = TONE_CARD_STYLES[taskTone];
              const TaskIcon = getTaskIcon(task);
              const isTaskSelected =
                selectedNode.kind === 'task' && selectedNode.taskId === task.id;

              const gate = hasHumanGate(task);
              const gateState = getGateState(task);
              const gateStyle = TONE_CARD_STYLES[gateState.tone];
              const isGateSelected =
                selectedNode.kind === 'gate' && selectedNode.taskId === task.id;

              const artifactState = getArtifactState(task);
              const artifactStyle = TONE_CARD_STYLES[artifactState.tone];
              const isArtifactSelected =
                selectedNode.kind === 'artifact' && selectedNode.taskId === task.id;

              return (
                <div key={`row-${task.id}`}>
                  {/* Col 3: Subagent Task Node */}
                  <button
                    type="button"
                    onClick={() => onSelectNode({ kind: 'task', taskId: task.id })}
                    style={{
                      left: COLS.subagent.x,
                      top,
                      width: COLS.subagent.w,
                      height: ROW_H,
                    }}
                    className={`absolute rounded-xl border p-3 text-left transition-all flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-400 ${
                      isTaskSelected ? taskStyle.selected : taskStyle.base
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <TaskIcon
                          className={`w-3.5 h-3.5 shrink-0 ${taskStyle.icon}`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold text-white truncate">
                          {task.id} · {task.title}
                        </span>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap shrink-0 ${taskStyle.badge}`}
                      >
                        {getTaskShortBadge(task)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300 truncate">
                      <Bot className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                      <span
                        className={
                          task.agent === 'antigravity'
                            ? 'text-teal-300 font-medium shrink-0'
                            : 'text-amber-300 font-medium shrink-0'
                        }
                      >
                        {formatAgentName(task.agent)}
                      </span>
                      <span className="text-slate-500" aria-hidden="true">
                        ·
                      </span>
                      <span className="truncate text-slate-400">{task.subagent}</span>
                    </div>

                    {/* Individual Progress Bar */}
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1 bg-slate-800/90 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-transform duration-200 origin-left ${taskStyle.bar}`}
                          style={{ transform: `scaleX(${task.progress / 100})` }}
                        />
                      </div>
                      <span className="font-mono text-[10px] text-slate-300 tabular-nums shrink-0">
                        {task.progress}%
                      </span>
                    </div>
                  </button>

                  {/* Col 4: Human Gate Node OR Quiet Auto Pass-through */}
                  {gate ? (
                    <button
                      type="button"
                      onClick={() => onSelectNode({ kind: 'gate', taskId: task.id })}
                      style={{
                        left: COLS.gate.x,
                        top,
                        width: COLS.gate.w,
                        height: ROW_H,
                      }}
                      className={`absolute rounded-xl border p-3 text-left transition-all flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-400 ${
                        isGateSelected ? gateStyle.selected : gateStyle.base
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {gateState.tone === 'rose' ? (
                            <ShieldAlert
                              className="w-3.5 h-3.5 text-rose-400 shrink-0"
                              aria-hidden="true"
                            />
                          ) : gateState.unlocked ? (
                            <LockOpen
                              className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Lock
                              className={`w-3.5 h-3.5 shrink-0 ${gateStyle.icon}`}
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-mono text-xs font-semibold text-white truncate">
                            APR-{task.id}
                          </span>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap shrink-0 ${gateStyle.badge}`}
                        >
                          {gateState.badge}
                        </span>
                      </div>

                      <p className="text-[11px] font-medium text-slate-200 truncate">
                        Portão Humano
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">{gateState.detail}</p>
                    </button>
                  ) : (
                    <div
                      style={{
                        left: COLS.gate.x + 34,
                        top: top + ROW_H / 2 - 12,
                        width: COLS.gate.w - 68,
                      }}
                      className="absolute h-6 rounded-md bg-[#0B1120]/95 border border-slate-700/60 flex items-center justify-center text-[10px] font-medium text-slate-400 pointer-events-none"
                    >
                      Automático
                    </div>
                  )}

                  {/* Col 5: Delivery / Artifact Node */}
                  <button
                    type="button"
                    onClick={() => onSelectNode({ kind: 'artifact', taskId: task.id })}
                    style={{
                      left: COLS.artifact.x,
                      top,
                      width: COLS.artifact.w,
                      height: ROW_H,
                    }}
                    className={`absolute rounded-xl border p-3 text-left transition-all flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-400 ${
                      isArtifactSelected ? artifactStyle.selected : artifactStyle.base
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {artifactState.tone === 'emerald' ? (
                          <FileCheck2
                            className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : artifactState.tone === 'rose' ? (
                          <ShieldAlert
                            className="w-3.5 h-3.5 text-rose-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <FileText
                            className={`w-3.5 h-3.5 shrink-0 ${artifactStyle.icon}`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-mono text-xs font-semibold text-white truncate">
                          {artifactState.fileName}
                        </span>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap shrink-0 ${artifactStyle.badge}`}
                      >
                        {artifactState.badge}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-300 truncate">{artifactState.subtitle}</p>
                    <div className="flex items-center gap-1 text-[10px] text-slate-400 truncate">
                      {artifactState.tone === 'emerald' && (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate font-mono">
                        {task.expectedArtifact || `workflow.md#${task.id}`}
                      </span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Status Color Legend Footer (matching reference screenshot) */}
      <div className="px-5 py-2.5 bg-[#080C17] border-t border-blue-400/15 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Concluído</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-blue-500" aria-hidden="true" />
            <span>Executando</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-amber-500" aria-hidden="true" />
            <span>Pausado no Portão (HITL)</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-slate-500" aria-hidden="true" />
            <span>Travado até Aprovar</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-rose-500" aria-hidden="true" />
            <span>Bloqueado</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-500 hidden sm:inline">
          Clique em qualquer nó para inspecionar e decidir
        </span>
      </div>
    </div>
  );
}
