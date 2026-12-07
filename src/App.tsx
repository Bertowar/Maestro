import { useState } from 'react';
import { Menu, Pause, Play, Plus, X } from 'lucide-react';
import { useWorkflowSocket } from './hooks/useWorkflowSocket.ts';
import { Sidebar, type ActiveTab, type AdvancedSubTab } from './components/Sidebar.tsx';
import { PipelineView } from './components/PipelineView.tsx';
import { DeliverablesSchedulesView } from './components/DeliverablesSchedulesView.tsx';
import { PythonBridgeView } from './components/PythonBridgeView.tsx';
import { AdvancedHubView } from './components/AdvancedHubView.tsx';
import { NewRequestModal } from './components/NewRequestModal.tsx';

const TAB_LABELS: Record<ActiveTab, string> = {
  pipeline: 'Fluxo de Trabalho',
  deliverables: 'Entregas e Rotinas',
  python: 'Conectar PC (Python)',
  advanced: 'Avançado',
};

export default function App() {
  const {
    snapshot,
    wsState,
    errorMessage,
    clearError,
    busyAction,
    approveTask,
    rejectTask,
    dispatchTask,
    updateTaskProgress,
    saveMarkdown,
    saveContext,
    createProfile,
    updateProfile,
    deleteProfile,
    assignTaskProfile,
    toggleChecklistItem,
    checkAllChecklist,
    setConcurrency,
    setDraftMode,
    runSecurityAudit,
    packageDeliverable,
    deleteDeliverable,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    runScheduleNow,
    resolveEscalation,
    runSmokeTest,
    decomposeRequest,
    toggleAutoDispatch,
    advanceTestStep,
    createSnapshot,
    restoreSnapshot,
    resetSample,
  } = useWorkflowSocket();

  const [activeTab, setActiveTab] = useState<ActiveTab>('pipeline');
  const [advancedSubTab, setAdvancedSubTab] = useState<AdvancedSubTab>('context');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newRequestOpen, setNewRequestOpen] = useState(false);

  const openAdvanced = (sub: AdvancedSubTab) => {
    setAdvancedSubTab(sub);
    setActiveTab('advanced');
  };

  const pendingApprovalsCount =
    snapshot?.tasks.filter((t) => t.status === 'awaiting_approval').length ?? 0;
  const securityFindingsCount = snapshot?.securityFindings.length ?? 0;

  return (
    <div className="min-h-screen flex text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        pendingApprovalsCount={pendingApprovalsCount}
        securityFindingsCount={securityFindingsCount}
        wsState={wsState}
        worker={snapshot?.worker}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Minimal Top Bar: Clear location on left, single primary CTA on right */}
        <header className="h-16 bg-[#0A0F1D]/85 backdrop-blur-md border-b border-blue-400/15 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegação"
              className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-white rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="Localização atual" className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-display font-semibold text-white truncate">
                {TAB_LABELS[activeTab]}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {snapshot && activeTab === 'pipeline' && (
              <button
                type="button"
                onClick={() => void toggleAutoDispatch(!snapshot.metadata.autoDispatch)}
                disabled={busyAction !== null}
                title={
                  snapshot.metadata.autoDispatch
                    ? 'Pausar disparos automáticos entre agentes'
                    : 'Retomar disparos automáticos entre agentes'
                }
                className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#0F1629] border border-blue-400/20 hover:bg-[#16203A] hover:text-white disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {snapshot.metadata.autoDispatch ? (
                  <>
                    <Pause className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    Pausar
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Retomar
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setNewRequestOpen(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-[0_6px_18px_-6px_rgba(37,99,235,0.65)]"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Nova solicitação
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {errorMessage && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 bg-[#210B10] border border-rose-500/35 rounded-xl flex items-center justify-between gap-3 text-xs text-rose-200"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={clearError}
                aria-label="Dispensar aviso"
                className="text-rose-300 hover:text-white p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!snapshot ? (
            <div className="space-y-6" aria-busy="true" aria-label="Carregando fluxo">
              <div className="bg-[#0F1629] border border-blue-400/15 rounded-xl p-6 h-28 animate-pulse" />
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 bg-[#0F1629] border border-blue-400/15 rounded-xl p-6 h-96 animate-pulse" />
                <div className="xl:col-span-5 bg-[#0F1629] border border-blue-400/15 rounded-xl p-6 h-96 animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'pipeline' && (
                <PipelineView
                  snapshot={snapshot}
                  busyAction={busyAction}
                  onApprove={approveTask}
                  onReject={rejectTask}
                  onDispatch={dispatchTask}
                  onUpdateProgress={updateTaskProgress}
                  onAdvanceTestStep={advanceTestStep}
                  onSetConcurrency={setConcurrency}
                  onSetDraftMode={setDraftMode}
                  onAssignProfile={assignTaskProfile}
                  onToggleChecklist={toggleChecklistItem}
                  onCheckAllChecklist={checkAllChecklist}
                  onResolveEscalation={resolveEscalation}
                  onQuickDecompose={(objective) =>
                    decomposeRequest({
                      objective,
                      template: 'python_pipeline',
                      enableParallel: snapshot.metadata.maxParallelAgents >= 2,
                      requireApprovalOnArchitecture: true,
                      requireApprovalOnImplementation: false,
                      requireApprovalOnFinal: true,
                    })
                  }
                  onPackageDeliverable={async () => {
                    const ok = await packageDeliverable();
                    if (ok) setActiveTab('deliverables');
                    return ok;
                  }}
                  onOpenConnectPc={() => setActiveTab('python')}
                  onOpenContext={() => openAdvanced('context')}
                  onOpenProfiles={() => openAdvanced('profiles')}
                  onOpenDeliverables={() => setActiveTab('deliverables')}
                  onOpenNewRequest={() => setNewRequestOpen(true)}
                />
              )}

              {activeTab === 'deliverables' && (
                <DeliverablesSchedulesView
                  snapshot={snapshot}
                  busyAction={busyAction}
                  onSetDraftMode={setDraftMode}
                  onRunSecurityAudit={runSecurityAudit}
                  onPackageDeliverable={packageDeliverable}
                  onDeleteDeliverable={deleteDeliverable}
                  onCreateSchedule={createSchedule}
                  onUpdateSchedule={updateSchedule}
                  onDeleteSchedule={deleteSchedule}
                  onRunScheduleNow={runScheduleNow}
                  onOpenPipeline={() => setActiveTab('pipeline')}
                />
              )}

              {activeTab === 'python' && (
                <PythonBridgeView
                  worker={snapshot.worker}
                  rawMarkdown={snapshot.rawMarkdown}
                  rawContextMarkdown={snapshot.context.rawMarkdown}
                  smokeTest={snapshot.smokeTest}
                  busyAction={busyAction}
                  onRunSmokeTest={runSmokeTest}
                />
              )}

              {activeTab === 'advanced' && (
                <AdvancedHubView
                  snapshot={snapshot}
                  activeSubTab={advancedSubTab}
                  onSelectSubTab={setAdvancedSubTab}
                  busyAction={busyAction}
                  onSaveContext={saveContext}
                  onCreateProfile={createProfile}
                  onUpdateProfile={updateProfile}
                  onDeleteProfile={deleteProfile}
                  onSaveMarkdown={saveMarkdown}
                  onCreateSnapshot={createSnapshot}
                  onRestoreSnapshot={restoreSnapshot}
                  onResetSample={resetSample}
                />
              )}
            </>
          )}
        </main>
      </div>

      <NewRequestModal
        open={newRequestOpen}
        busy={busyAction === 'decompose'}
        onClose={() => setNewRequestOpen(false)}
        onSubmit={async (blueprint) => {
          const ok = await decomposeRequest(blueprint);
          if (ok) setActiveTab('pipeline');
          return ok;
        }}
      />
    </div>
  );
}
