import { Activity, BookOpen, FileCode2, Users } from 'lucide-react';
import type { GlobalContextSections, WorkflowSnapshot } from '../shared/workflowTypes.ts';
import type { AdvancedSubTab } from './Sidebar.tsx';
import { ContextView } from './ContextView.tsx';
import { ProfilesView, type SaveProfilePayload } from './ProfilesView.tsx';
import { MarkdownSyncView } from './MarkdownSyncView.tsx';
import { EventLogView } from './EventLogView.tsx';

interface AdvancedHubViewProps {
  snapshot: WorkflowSnapshot;
  activeSubTab: AdvancedSubTab;
  onSelectSubTab: (sub: AdvancedSubTab) => void;
  busyAction: string | null;
  onSaveContext: (payload: {
    markdown?: string;
    sections?: GlobalContextSections;
  }) => Promise<boolean>;
  onCreateProfile: (payload: SaveProfilePayload) => Promise<boolean>;
  onUpdateProfile: (profileId: string, payload: SaveProfilePayload) => Promise<boolean>;
  onDeleteProfile: (profileId: string) => Promise<boolean>;
  onSaveMarkdown: (markdown: string) => Promise<boolean>;
  onCreateSnapshot: (label: string) => Promise<boolean>;
  onRestoreSnapshot: (snapshotId: string) => Promise<boolean>;
  onResetSample: () => Promise<boolean>;
}

const SUB_TABS: Array<{
  id: AdvancedSubTab;
  label: string;
  icon: typeof BookOpen;
}> = [
  { id: 'context', label: 'Contexto Global', icon: BookOpen },
  { id: 'profiles', label: 'Perfis (.md)', icon: Users },
  { id: 'markdown', label: 'workflow.md', icon: FileCode2 },
  { id: 'events', label: 'Eventos', icon: Activity },
];

export function AdvancedHubView({
  snapshot,
  activeSubTab,
  onSelectSubTab,
  busyAction,
  onSaveContext,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
  onSaveMarkdown,
  onCreateSnapshot,
  onRestoreSnapshot,
  onResetSample,
}: AdvancedHubViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold text-white">
            Configurações Avançadas e Arquivos Markdown
          </h1>
          <p className="text-xs text-slate-400">
            Ajuste o contexto compartilhado, edite perfis de subagentes ou inspecione o arquivo{' '}
            <code className="font-mono text-slate-300">workflow.md</code> diretamente.
          </p>
        </div>

        <div
          className="flex items-center flex-wrap gap-1 p-1 bg-[#0F1629] border border-blue-400/20 rounded-xl w-fit shrink-0"
          role="tablist"
          aria-label="Seções avançadas"
        >
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectSubTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeSubTab === 'context' && (
        <ContextView
          contextDoc={snapshot.context}
          busyAction={busyAction}
          onSaveContext={onSaveContext}
        />
      )}

      {activeSubTab === 'profiles' && (
        <ProfilesView
          profiles={snapshot.profiles}
          tasks={snapshot.tasks}
          busyAction={busyAction}
          onCreateProfile={onCreateProfile}
          onUpdateProfile={onUpdateProfile}
          onDeleteProfile={onDeleteProfile}
        />
      )}

      {activeSubTab === 'markdown' && (
        <MarkdownSyncView
          snapshot={snapshot}
          busyAction={busyAction}
          onSaveMarkdown={onSaveMarkdown}
          onCreateSnapshot={onCreateSnapshot}
          onRestoreSnapshot={onRestoreSnapshot}
          onResetSample={onResetSample}
        />
      )}

      {activeSubTab === 'events' && <EventLogView events={snapshot.events} />}
    </div>
  );
}
