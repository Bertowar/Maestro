import { useState } from 'react';
import { X } from 'lucide-react';
import type { DecomposeBlueprint } from '../shared/workflowTypes.ts';

interface NewRequestModalProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (blueprint: DecomposeBlueprint) => Promise<boolean>;
}

export function NewRequestModal({ open, busy, onClose, onSubmit }: NewRequestModalProps) {
  const [objective, setObjective] = useState('');
  const [template, setTemplate] = useState<DecomposeBlueprint['template']>('python_pipeline');
  const [enableParallel, setEnableParallel] = useState(true);
  const [reqArch, setReqArch] = useState(true);
  const [reqImpl, setReqImpl] = useState(true);
  const [reqFinal, setReqFinal] = useState(true);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!objective.trim()) return;
    const ok = await onSubmit({
      objective: objective.trim(),
      template,
      enableParallel,
      requireApprovalOnArchitecture: reqArch,
      requireApprovalOnImplementation: reqImpl,
      requireApprovalOnFinal: reqFinal,
    });
    if (ok) {
      setObjective('');
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-request-title"
    >
      <div className="bg-[#0F1629] border border-blue-400/25 rounded-xl w-full max-w-xl overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-blue-400/15 flex items-center justify-between">
          <div>
            <h2 id="new-request-title" className="font-display text-base font-semibold text-white">
              Nova Solicitação para o Orquestrador
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              O fluxo será quebrado em subagentes entre Antigravity e Claude e gravado em{' '}
              <code className="font-mono text-blue-300">workspace/workflow.md</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1.5 text-slate-400 hover:text-white rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="objective-input" className="block text-xs font-semibold text-slate-200">
              Descreva o objetivo do projeto ou tarefa
            </label>
            <textarea
              id="objective-input"
              required
              rows={4}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Ex.: Criar um robô em Python que lê planilhas de estoque locais, identifica divergências e gera relatório HTML diário com testes automatizados."
              className="w-full px-3.5 py-2.5 text-sm bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-200">
              Estratégia de divisão entre subagentes
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'python_pipeline',
                    title: 'Pipeline Python',
                    desc: '4 etapas · Dados, código, pytest e auditoria',
                  },
                  {
                    id: 'fullstack_feature',
                    title: 'Feature Completa',
                    desc: '4 etapas · Escopo, core, UI e revisão',
                  },
                  {
                    id: 'refactor_audit',
                    title: 'Refatoração',
                    desc: '3 etapas · Diagnóstico, ajuste e regressão',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTemplate(opt.id)}
                  className={`p-3 text-left border rounded-lg transition-colors ${
                    template === opt.id
                      ? 'border-blue-400/70 bg-blue-500/15 text-white'
                      : 'border-blue-400/18 bg-[#0B1120] text-slate-300 hover:border-blue-400/35'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-1 text-[11px] text-slate-400 leading-snug">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 pt-3 border-t border-blue-400/15">
            <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enableParallel}
                onChange={(e) => setEnableParallel(e.target.checked)}
                className="mt-0.5 accent-blue-500 rounded bg-[#080C17]"
              />
              <span>
                <span className="font-semibold block text-white">
                  Executar etapas independentes em paralelo (Antigravity + Claude)
                </span>
                <span className="text-slate-400">
                  Dispara subagentes simultâneos após a arquitetura com proteção por{' '}
                  <code className="font-mono text-slate-300">.workflow.lock</code>.
                </span>
              </span>
            </label>

            <span className="block text-xs font-semibold text-slate-200 pt-1">
              Etapas com aprovação humana obrigatória
            </span>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reqArch}
                  onChange={(e) => setReqArch(e.target.checked)}
                  className="accent-blue-500 rounded bg-[#080C17]"
                />
                Após Arquitetura (T-01)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reqImpl}
                  onChange={(e) => setReqImpl(e.target.checked)}
                  className="accent-blue-500 rounded bg-[#080C17]"
                />
                Após Implementação (T-02)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reqFinal}
                  onChange={(e) => setReqFinal(e.target.checked)}
                  className="accent-blue-500 rounded bg-[#080C17]"
                />
                Antes da Entrega Final
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-blue-400/15">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-white rounded-lg whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || !objective.trim()}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {busy ? 'Gerando workflow.md...' : 'Quebrar em tarefas e iniciar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
