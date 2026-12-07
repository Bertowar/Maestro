import {
  GitBranch,
  Package,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import type { WorkerConnectionInfo } from '../shared/workflowTypes.ts';
import type { WsConnectionState } from '../hooks/useWorkflowSocket.ts';

export type ActiveTab = 'pipeline' | 'deliverables' | 'python' | 'advanced';
export type AdvancedSubTab = 'context' | 'profiles' | 'markdown' | 'events';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  pendingApprovalsCount: number;
  securityFindingsCount: number;
  wsState: WsConnectionState;
  worker: WorkerConnectionInfo | undefined;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const PRIMARY_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  hint: string;
  icon: typeof GitBranch;
}> = [
  { id: 'pipeline', label: 'Fluxo', hint: 'Acompanhar e aprovar', icon: GitBranch },
  { id: 'deliverables', label: 'Entregas', hint: 'Pacotes e rotinas', icon: Package },
  { id: 'python', label: 'Conectar PC', hint: 'Antigravity e Claude', icon: Terminal },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  pendingApprovalsCount,
  securityFindingsCount,
  wsState,
  worker,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const content = (
    <div className="flex h-full flex-col bg-[#0A0F1D]/95 backdrop-blur-md border-r border-blue-400/15">
      <div className="flex items-center justify-between h-16 px-5 border-b border-blue-400/15 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              d="M5 6.5L12 12M19 6.5L12 12M12 12L5 17.5M12 12L19 17.5"
              stroke="#60A5FA"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="2.75" fill="#2563EB" stroke="#93C5FD" strokeWidth="1.3" />
            <circle cx="5" cy="6.5" r="2" fill="#E2E8F0" />
            <circle cx="19" cy="6.5" r="2" fill="#E2E8F0" />
            <circle cx="5" cy="17.5" r="2" fill="#2DD4BF" />
            <circle cx="19" cy="17.5" r="2" fill="#FBBF24" />
          </svg>
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
            Maestro MD
          </span>
        </div>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar navegação"
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-md focus-visible:outline-2 focus-visible:outline-blue-500"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-5 flex flex-col justify-between overflow-y-auto" aria-label="Navegação principal">
        <div className="space-y-1.5">
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
                  isActive
                    ? 'bg-blue-500/15 text-white border border-blue-400/30 shadow-[inset_0_1px_0_rgba(147,197,253,0.12)]'
                    : 'text-slate-300 border border-transparent hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-400' : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold leading-tight truncate">
                      {item.label}
                    </span>
                    <span className="block text-[11px] text-slate-400 leading-tight mt-0.5 truncate">
                      {item.hint}
                    </span>
                  </span>
                </span>

                {item.id === 'pipeline' && pendingApprovalsCount > 0 && (
                  <span
                    className="font-mono text-xs tabular-nums font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/30 shrink-0"
                    title="Etapas aguardando sua aprovação"
                  >
                    {pendingApprovalsCount}
                  </span>
                )}

                {item.id === 'deliverables' && securityFindingsCount > 0 && (
                  <span
                    className="font-mono text-xs tabular-nums font-semibold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-400/30 shrink-0"
                    title="Alertas de segurança detectados"
                  >
                    {securityFindingsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="pt-4 mt-4 border-t border-blue-400/12">
          <button
            type="button"
            onClick={() => {
              onSelectTab('advanced');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
              activeTab === 'advanced'
                ? 'bg-blue-500/15 text-white border border-blue-400/30'
                : 'text-slate-400 border border-transparent hover:bg-white/[0.04] hover:text-slate-100'
            }`}
          >
            <SlidersHorizontal
              className={`w-4 h-4 shrink-0 ${
                activeTab === 'advanced' ? 'text-blue-400' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium leading-tight">Avançado</span>
              <span className="block text-[11px] text-slate-500 leading-tight mt-0.5 truncate">
                Contexto, perfis, .md e log
              </span>
            </span>
          </button>
        </div>
      </nav>

      <div className="px-5 py-4 border-t border-blue-400/15 space-y-2 text-xs shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Painel ao vivo</span>
          <span className="flex items-center gap-1.5 font-medium text-slate-200 whitespace-nowrap">
            <span
              className={`w-2 h-2 rounded-full ${
                wsState === 'connected'
                  ? 'bg-emerald-400'
                  : wsState === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-rose-400'
              }`}
              aria-hidden="true"
            />
            {wsState === 'connected'
              ? 'Conectado'
              : wsState === 'connecting'
                ? 'Conectando'
                : 'Reconectando'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Seu PC (Python)</span>
          <span className="flex items-center gap-1.5 font-medium text-slate-200 whitespace-nowrap">
            <span
              className={`w-2 h-2 rounded-full ${
                worker?.connected ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
              aria-hidden="true"
            />
            {worker?.connected ? 'Conectado' : 'Offline'}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-60 max-w-[82vw] h-full">{content}</div>
        </div>
      )}
    </>
  );
}
