import { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  FolderArchive,
  PackagePlus,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  DecomposeBlueprint,
  DeliverableBundle,
  ScheduleCadence,
  ScheduledRoutine,
  WorkflowSnapshot,
} from '../shared/workflowTypes.ts';
import { ArtifactPreviewModal } from './ArtifactPreviewModal.tsx';

interface DeliverablesSchedulesViewProps {
  snapshot: WorkflowSnapshot;
  busyAction: string | null;
  onSetDraftMode: (enabled: boolean) => Promise<boolean>;
  onRunSecurityAudit: () => Promise<boolean>;
  onPackageDeliverable: (label?: string) => Promise<boolean>;
  onDeleteDeliverable: (bundleId: string) => Promise<boolean>;
  onCreateSchedule: (payload: Partial<ScheduledRoutine>) => Promise<boolean>;
  onUpdateSchedule: (scheduleId: string, payload: Partial<ScheduledRoutine>) => Promise<boolean>;
  onDeleteSchedule: (scheduleId: string) => Promise<boolean>;
  onRunScheduleNow: (scheduleId: string) => Promise<boolean>;
  onOpenPipeline: () => void;
}

type SubTab = 'deliverables' | 'schedules' | 'security';

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const TEMPLATE_LABELS: Record<DecomposeBlueprint['template'], string> = {
  fullstack_feature: 'Feature Full-Stack (Antigravity + Claude)',
  python_pipeline: 'Pipeline Python + QA Local',
  refactor_audit: 'Refatoração e Auditoria Segura',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatCadence(routine: ScheduledRoutine): string {
  if (routine.cadence === 'daily') {
    return `Diária às ${routine.timeOfDay || '09:00'}`;
  }
  if (routine.cadence === 'weekly') {
    const day = WEEKDAYS[routine.dayOfWeek] ?? 'Segunda';
    return `Semanal (${day}) às ${routine.timeOfDay || '09:00'}`;
  }
  if (routine.cadence === 'interval_hours') {
    return `A cada ${routine.intervalHours || 6}h`;
  }
  return 'Disparo manual (1 clique)';
}

interface ScheduleFormState {
  id?: string;
  name: string;
  objective: string;
  template: DecomposeBlueprint['template'];
  cadence: ScheduleCadence;
  timeOfDay: string;
  dayOfWeek: number;
  intervalHours: number;
  enableParallel: boolean;
  draftMode: boolean;
  enabled: boolean;
}

const EMPTY_FORM: ScheduleFormState = {
  name: '',
  objective: '',
  template: 'python_pipeline',
  cadence: 'daily',
  timeOfDay: '09:00',
  dayOfWeek: 1,
  intervalHours: 6,
  enableParallel: true,
  draftMode: true,
  enabled: false,
};

export function DeliverablesSchedulesView({
  snapshot,
  busyAction,
  onSetDraftMode,
  onRunSecurityAudit,
  onPackageDeliverable,
  onDeleteDeliverable,
  onCreateSchedule,
  onUpdateSchedule,
  onDeleteSchedule,
  onRunScheduleNow,
  onOpenPipeline,
}: DeliverablesSchedulesViewProps) {
  const [subTab, setSubTab] = useState<SubTab>(() =>
    snapshot.securityFindings.length > 0 ? 'security' : 'deliverables',
  );
  const [packageLabel, setPackageLabel] = useState('');
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [confirmDeleteBundleId, setConfirmDeleteBundleId] = useState<string | null>(null);
  const [confirmDeleteScheduleId, setConfirmDeleteScheduleId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<ScheduleFormState>(EMPTY_FORM);

  const activeSchedulesCount = useMemo(
    () => snapshot.schedules.filter((s) => s.enabled).length,
    [snapshot.schedules],
  );

  const completedTasksCount = useMemo(
    () => snapshot.tasks.filter((t) => t.status === 'completed').length,
    [snapshot.tasks],
  );

  const handleDownloadSummary = async (bundle: DeliverableBundle) => {
    setDownloadingId(bundle.id);
    try {
      const res = await fetch(`/api/artifacts/read?path=${encodeURIComponent(bundle.summaryPath)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { content?: string };
      const text = data.content || '';
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${bundle.id}_RESUMO_EXECUTIVO.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingId(null);
    }
  };

  const openNewScheduleForm = () => {
    setFormState(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEditScheduleForm = (routine: ScheduledRoutine) => {
    setFormState({
      id: routine.id,
      name: routine.name,
      objective: routine.objective,
      template: routine.template,
      cadence: routine.cadence,
      timeOfDay: routine.timeOfDay || '09:00',
      dayOfWeek: routine.dayOfWeek ?? 1,
      intervalHours: routine.intervalHours || 6,
      enableParallel: routine.enableParallel,
      draftMode: routine.draftMode,
      enabled: routine.enabled,
    });
    setFormOpen(true);
  };

  const handleSaveSchedule = async () => {
    if (!formState.name.trim() || !formState.objective.trim()) return;
    const ok = formState.id
      ? await onUpdateSchedule(formState.id, formState)
      : await onCreateSchedule(formState);
    if (ok) {
      setFormOpen(false);
      setFormState(EMPTY_FORM);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Summary Card with 4-column unboxed metrics + segmented tabs */}
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-blue-400/15 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-semibold text-white">
              Entregas, Rotinas Locais e Segurança
            </h1>
            <p className="mt-1 text-sm text-slate-300/90">
              Empacote entregas prontas em{' '}
              <code className="font-mono text-xs text-blue-300">workspace/deliverables/</code>,
              agende fluxos recorrentes em{' '}
              <code className="font-mono text-xs text-blue-300">schedules.json</code> e proteja os
              agentes com Modo Rascunho e filtro automático de segredos.
            </p>
          </div>

          <div
            className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg self-start lg:self-auto shrink-0"
            role="tablist"
            aria-label="Seções de entregas e governança"
          >
            {(
              [
                { id: 'deliverables', label: `Entregas (${snapshot.deliverables.length})` },
                { id: 'schedules', label: `Agendador (${snapshot.schedules.length})` },
                {
                  id: 'security',
                  label:
                    snapshot.securityFindings.length > 0
                      ? `Segurança (${snapshot.securityFindings.length})`
                      : 'Segurança',
                },
              ] as Array<{ id: SubTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={subTab === tab.id}
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  subTab === tab.id ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-blue-400/12">
          <div className="px-6 py-4">
            <p className="text-xs text-slate-400">Pacotes empacotados</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                {snapshot.deliverables.length}
              </span>
              <span className="text-xs text-slate-400 font-mono">deliverables/</span>
            </div>
          </div>

          <div className="px-6 py-4">
            <p className="text-xs text-slate-400">Rotinas agendadas</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                {activeSchedulesCount}/{snapshot.schedules.length}
              </span>
              <span className="text-xs text-slate-400">ativas no PC</span>
            </div>
          </div>

          <div className="px-6 py-4">
            <p className="text-xs text-slate-400">Modo Rascunho</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span
                className={`font-display text-lg font-semibold ${
                  snapshot.metadata.draftMode ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {snapshot.metadata.draftMode ? 'Ativo (Seguro)' : 'Desativado'}
              </span>
              <button
                type="button"
                onClick={() => void onSetDraftMode(!snapshot.metadata.draftMode)}
                disabled={busyAction !== null}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 hover:underline whitespace-nowrap"
              >
                {snapshot.metadata.draftMode ? 'Desativar' : 'Ativar'}
              </button>
            </div>
          </div>

          <div className="px-6 py-4">
            <p className="text-xs text-slate-400">Auditoria de segredos</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span
                className={`font-mono text-2xl font-semibold tabular-nums ${
                  snapshot.securityFindings.length > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {snapshot.securityFindings.length}
              </span>
              <button
                type="button"
                onClick={() => void onRunSecurityAudit()}
                disabled={busyAction !== null}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 hover:underline whitespace-nowrap"
              >
                Auditar agora
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SUB-TAB 1: DELIVERABLE PACKAGING */}
      {subTab === 'deliverables' && (
        <div className="space-y-6">
          <section className="maestro-card rounded-xl p-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="min-w-0 flex-1 max-w-2xl">
                <h2 className="font-display text-base font-semibold text-white">
                  Empacotar entrega do fluxo atual
                </h2>
                <p className="mt-1 text-xs text-slate-300/90 leading-relaxed">
                  Gera uma pasta autocontida em{' '}
                  <code className="font-mono text-blue-300">workspace/deliverables/</code> contendo{' '}
                  <code className="font-mono text-blue-300">RESUMO_EXECUTIVO.md</code>, cópia do{' '}
                  <code className="font-mono text-blue-300">workflow.md</code>,{' '}
                  <code className="font-mono text-blue-300">context.md</code>, todos os artefatos
                  verificados no disco e{' '}
                  <code className="font-mono text-blue-300">manifest.json</code>. Fluxo atual:{' '}
                  <span className="font-mono font-medium text-white">
                    {completedTasksCount}/{snapshot.tasks.length} etapas concluídas
                  </span>
                  .
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                <input
                  type="text"
                  value={packageLabel}
                  onChange={(e) => setPackageLabel(e.target.value)}
                  placeholder="Rótulo opcional (ex: v1-release)..."
                  aria-label="Rótulo opcional do pacote de entrega"
                  className="px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400 sm:w-56"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await onPackageDeliverable(packageLabel);
                    if (ok) setPackageLabel('');
                  }}
                  disabled={busyAction !== null}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                  Empacotar entrega atual
                </button>
              </div>
            </div>
          </section>

          {snapshot.deliverables.length === 0 ? (
            <section className="maestro-card rounded-xl p-12 text-center">
              <FolderArchive className="w-8 h-8 text-slate-600 mx-auto" aria-hidden="true" />
              <h2 className="mt-3 font-display text-base font-semibold text-white">
                Nenhuma entrega empacotada ainda
              </h2>
              <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
                Clique em &ldquo;Empacotar entrega atual&rdquo; acima ou execute{' '}
                <code className="font-mono text-xs text-slate-300">
                  python orchestrator.py --package
                </code>{' '}
                no seu computador para consolidar o resumo executivo e todos os artefatos.
              </p>
            </section>
          ) : (
            <div className="space-y-4">
              {snapshot.deliverables.map((bundle) => {
                const confirmingDelete = confirmDeleteBundleId === bundle.id;
                return (
                  <article
                    key={bundle.id}
                    className="maestro-card rounded-xl overflow-hidden divide-y divide-blue-400/12"
                  >
                    <div className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-slate-400 flex items-center flex-wrap gap-x-2 gap-y-0.5">
                          <span className="font-mono font-semibold text-white">{bundle.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDateTime(bundle.createdAt)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {bundle.completedTasks}/{bundle.totalTasks} etapas
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              bundle.securityClean
                                ? 'text-emerald-400 font-medium'
                                : 'text-rose-400 font-semibold'
                            }
                          >
                            {bundle.securityClean
                              ? 'Auditoria limpa'
                              : `${bundle.securityFindingsCount} alerta(s) segurança`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{bundle.draftMode ? 'Modo Rascunho' : 'Modo Livre'}</span>
                        </div>
                        <h3 className="mt-1 font-display text-base font-semibold text-white">
                          {bundle.workflowTitle}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-400 font-mono truncate">
                          {bundle.folderPath}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewPath(bundle.summaryPath)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          Ler resumo
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadSummary(bundle)}
                          disabled={downloadingId === bundle.id}
                          className="px-3 py-1.5 text-xs font-medium text-blue-300 bg-blue-500/12 border border-blue-400/30 hover:bg-blue-500/20 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          Baixar .md
                        </button>
                        {!confirmingDelete ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBundleId(bundle.id)}
                            disabled={busyAction !== null}
                            aria-label={`Remover pacote ${bundle.id}`}
                            className="p-1.5 text-slate-400 hover:text-rose-400 rounded-md transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await onDeleteDeliverable(bundle.id);
                                if (ok) setConfirmDeleteBundleId(null);
                              }}
                              disabled={busyAction !== null}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md transition-colors whitespace-nowrap"
                            >
                              Confirmar exclusão
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBundleId(null)}
                              className="px-2 py-1 text-xs text-slate-400 hover:text-white"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="px-6 py-3.5 bg-[#0B1120]">
                      <div className="text-xs font-medium text-slate-400 mb-2">
                        Arquivos incluídos no pacote ({bundle.files.length})
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                        {bundle.files.map((file) => {
                          const shortName = file.relativePath.split('/').slice(-2).join('/');
                          return (
                            <button
                              key={file.relativePath}
                              type="button"
                              onClick={() => setPreviewPath(file.relativePath)}
                              className="text-left px-3 py-2 bg-[#0F1629] border border-blue-400/18 hover:border-blue-400/45 rounded-lg transition-colors flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-mono text-slate-200 truncate">{shortName}</span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                                {formatBytes(file.sizeBytes)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: LOCAL ROUTINE SCHEDULER */}
      {subTab === 'schedules' && (
        <div className="space-y-6">
          <section className="maestro-card rounded-xl px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-white">
                Agendador Local de Rotinas (workspace/schedules.json)
              </h2>
              <p className="mt-1 text-xs text-slate-300/90 leading-relaxed">
                O servidor verifica rotinas vencidas a cada 30 segundos (somente quando nenhuma
                etapa está em execução) e gera automaticamente um novo{' '}
                <code className="font-mono text-blue-300">workflow.md</code> para Antigravity e
                Claude locais.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewScheduleForm}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Nova rotina
            </button>
          </section>

          {formOpen && (
            <section className="maestro-card rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-white">
                  {formState.id ? 'Editar rotina agendada' : 'Criar nova rotina local'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setFormState(EMPTY_FORM);
                  }}
                  className="text-xs font-medium text-slate-400 hover:text-white"
                >
                  Fechar
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="sched-name" className="block text-xs font-medium text-slate-300">
                    Nome da rotina
                  </label>
                  <input
                    id="sched-name"
                    type="text"
                    value={formState.name}
                    onChange={(e) => setFormState((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Ex: Auditoria diária de regressão e segurança"
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="sched-template"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Modelo de fluxo
                  </label>
                  <select
                    id="sched-template"
                    value={formState.template}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        template: e.target.value as DecomposeBlueprint['template'],
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                  >
                    <option value="python_pipeline">{TEMPLATE_LABELS.python_pipeline}</option>
                    <option value="fullstack_feature">{TEMPLATE_LABELS.fullstack_feature}</option>
                    <option value="refactor_audit">{TEMPLATE_LABELS.refactor_audit}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sched-objective"
                  className="block text-xs font-medium text-slate-300"
                >
                  Objetivo enviado ao orquestrador
                </label>
                <textarea
                  id="sched-objective"
                  rows={3}
                  value={formState.objective}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, objective: e.target.value }))
                  }
                  placeholder="Descreva exatamente o que Antigravity e Claude devem executar nesta rotina..."
                  className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="sched-cadence"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Cadência
                  </label>
                  <select
                    id="sched-cadence"
                    value={formState.cadence}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        cadence: e.target.value as ScheduleCadence,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                  >
                    <option value="daily">Diária</option>
                    <option value="weekly">Semanal</option>
                    <option value="interval_hours">Intervalo em horas</option>
                    <option value="manual">Somente manual (1 clique)</option>
                  </select>
                </div>

                {(formState.cadence === 'daily' || formState.cadence === 'weekly') && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sched-time"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Horário local (HH:MM)
                    </label>
                    <input
                      id="sched-time"
                      type="time"
                      value={formState.timeOfDay}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, timeOfDay: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                    />
                  </div>
                )}

                {formState.cadence === 'weekly' && (
                  <div className="space-y-1.5">
                    <label htmlFor="sched-day" className="block text-xs font-medium text-slate-300">
                      Dia da semana
                    </label>
                    <select
                      id="sched-day"
                      value={formState.dayOfWeek}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, dayOfWeek: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                    >
                      {WEEKDAYS.map((day, idx) => (
                        <option key={day} value={idx}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {formState.cadence === 'interval_hours' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sched-interval"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Repetir a cada (horas)
                    </label>
                    <input
                      id="sched-interval"
                      type="number"
                      min={1}
                      max={168}
                      value={formState.intervalHours}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          intervalHours: Math.max(1, Math.min(168, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.enableParallel}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, enableParallel: e.target.checked }))
                    }
                    className="rounded border-blue-400/40 bg-[#080C17] accent-blue-500"
                  />
                  <span>Execução paralela (Antigravity + Claude)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.draftMode}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, draftMode: e.target.checked }))
                    }
                    className="rounded border-blue-400/40 bg-[#080C17] accent-blue-500"
                  />
                  <span>Forçar Modo Rascunho (seguro)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.enabled}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="rounded border-blue-400/40 bg-[#080C17] accent-blue-500"
                  />
                  <span>Ativar disparo automático no horário</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-blue-400/12">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setFormState(EMPTY_FORM);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-400 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  disabled={
                    busyAction !== null || !formState.name.trim() || !formState.objective.trim()
                  }
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
                >
                  {formState.id ? 'Salvar alterações' : 'Criar rotina'}
                </button>
              </div>
            </section>
          )}

          {snapshot.schedules.length === 0 ? (
            <section className="maestro-card rounded-xl p-12 text-center">
              <CalendarClock className="w-8 h-8 text-slate-600 mx-auto" aria-hidden="true" />
              <h3 className="mt-3 font-display text-base font-semibold text-white">
                Nenhuma rotina cadastrada
              </h3>
              <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
                Crie rotinas diárias, semanais ou sob demanda para disparar workflows recorrentes no
                Antigravity e Claude locais.
              </p>
            </section>
          ) : (
            <div className="maestro-card rounded-xl divide-y divide-blue-400/12">
              {snapshot.schedules.map((routine) => {
                const confirmingDelete = confirmDeleteScheduleId === routine.id;
                return (
                  <div
                    key={routine.id}
                    className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-slate-400 flex items-center flex-wrap gap-x-2 gap-y-0.5">
                        <span
                          className={`font-semibold ${
                            routine.enabled ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {routine.enabled ? 'Ativa' : 'Pausada'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-200">{formatCadence(routine)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{routine.enableParallel ? 'Paralelo (2)' : 'Sequencial (1)'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{routine.draftMode ? 'Modo Rascunho' : 'Modo Livre'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {routine.runCount} execução(ões)
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-white">{routine.name}</h3>
                      <p className="mt-0.5 text-xs text-slate-400 leading-relaxed line-clamp-2">
                        {routine.objective}
                      </p>
                      <div className="mt-1.5 text-[11px] text-slate-500 font-mono flex items-center flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                        <span>
                          Próxima: {routine.enabled ? formatDateTime(routine.nextRunAt) : 'pausada'}
                        </span>
                        <span>Última: {formatDateTime(routine.lastRunAt)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSchedule(routine.id, {
                            ...routine,
                            enabled: !routine.enabled,
                          })
                        }
                        disabled={busyAction !== null}
                        className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {routine.enabled ? 'Pausar' : 'Ativar'}
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await onRunScheduleNow(routine.id);
                          if (ok) onOpenPipeline();
                        }}
                        disabled={busyAction !== null}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        Executar agora
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditScheduleForm(routine)}
                        aria-label={`Editar rotina ${routine.name}`}
                        className="p-1.5 text-slate-400 hover:text-white rounded-md transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      {!confirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteScheduleId(routine.id)}
                          disabled={busyAction !== null}
                          aria-label={`Remover rotina ${routine.name}`}
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded-md transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await onDeleteSchedule(routine.id);
                              if (ok) setConfirmDeleteScheduleId(null);
                            }}
                            disabled={busyAction !== null}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md transition-colors whitespace-nowrap"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteScheduleId(null)}
                            className="px-2 py-1 text-xs text-slate-400 hover:text-white"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: SECURITY & GUARDRAILS */}
      {subTab === 'security' && (
        <div className="space-y-6">
          <section className="maestro-card rounded-xl divide-y divide-blue-400/12">
            <div className="px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0 max-w-2xl">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className={`w-4 h-4 shrink-0 ${
                      snapshot.metadata.draftMode ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-base font-semibold text-white">
                    Guardrail: Modo Rascunho (
                    <code className="font-mono text-xs text-blue-300">draft_mode</code>)
                  </h2>
                </div>
                <p className="mt-1.5 text-xs text-slate-300/90 leading-relaxed">
                  Quando ativo, o orquestrador Python e o servidor injetam automaticamente um
                  contrato não-destrutivo em cada prompt enviado ao Antigravity e ao Claude:
                  proíbe publicar conteúdo, enviar e-mails/mensagens externas, executar deploy,
                  dar <code className="font-mono text-blue-300">git push</code> ou apagar dados de
                  produção — exigindo apenas rascunhos e artefatos locais para sua aprovação.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onSetDraftMode(!snapshot.metadata.draftMode)}
                disabled={busyAction !== null}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  snapshot.metadata.draftMode
                    ? 'text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747]'
                    : 'text-white bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {snapshot.metadata.draftMode ? 'Desativar Modo Rascunho' : 'Ativar Modo Rascunho'}
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Filtro Automático de Segredos e Dados Sensíveis
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Escaneia continuamente <code className="font-mono text-slate-300">context.md</code>,
                    saídas das tarefas e{' '}
                    <code className="font-mono text-slate-300">workspace/artifacts/</code> atrás de
                    chaves PEM, chaves de API, tokens Bearer JWT, senhas hardcoded e CPFs. Qualquer
                    etapa com vazamento é retida automaticamente para sua revisão.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onRunSecurityAudit()}
                  disabled={busyAction !== null}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Auditar workspace agora
                </button>
              </div>

              {snapshot.securityFindings.length === 0 ? (
                <div className="p-5 bg-[#071F17] border border-emerald-500/35 rounded-xl flex items-start gap-3">
                  <CheckCircle2
                    className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="text-xs">
                    <p className="font-semibold text-emerald-200">
                      Workspace limpo — nenhum segredo ou dado sensível exposto
                    </p>
                    <p className="mt-0.5 text-emerald-200/80">
                      Nenhuma chave privada, API key, token JWT, senha literal ou CPF real foi
                      detectado em <code className="font-mono text-emerald-100">context.md</code>,{' '}
                      <code className="font-mono text-emerald-100">workflow.md</code> ou{' '}
                      <code className="font-mono text-emerald-100">workspace/artifacts/</code>.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="border border-rose-500/35 rounded-xl overflow-hidden divide-y divide-rose-500/20">
                  {snapshot.securityFindings.map((finding, idx) => (
                    <div
                      key={`${finding.ruleId}-${finding.source}-${idx}`}
                      className="px-4 py-3 bg-[#210B10] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <ShieldAlert
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-rose-200">{finding.label}</p>
                          <p className="mt-0.5 text-rose-200/75 font-mono truncate">
                            Origem: {finding.source}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono">
                        <span className="text-[11px] font-semibold text-rose-300">
                          {finding.severity === 'high' ? 'Alta' : 'Média'}
                        </span>
                        <code className="px-2 py-0.5 bg-[#14070B] border border-rose-500/30 rounded text-rose-200">
                          {finding.maskedPreview}
                        </code>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <ArtifactPreviewModal
        artifactPath={previewPath}
        onClose={() => setPreviewPath(null)}
      />
    </div>
  );
}
