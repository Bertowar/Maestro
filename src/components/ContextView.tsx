import { useEffect, useState } from 'react';
import { Check, Copy, Save } from 'lucide-react';
import { serializeContextMarkdown } from '../shared/markdownCodec.ts';
import type { GlobalContextDoc, GlobalContextSections } from '../shared/workflowTypes.ts';

interface ContextViewProps {
  contextDoc: GlobalContextDoc;
  busyAction: string | null;
  onSaveContext: (payload: {
    markdown?: string;
    sections?: GlobalContextSections;
  }) => Promise<boolean>;
}

const QUALITY_GUIDE: Array<{
  topic: string;
  weak: string;
  strong: string;
}> = [
  {
    topic: 'Objetivo e Escopo',
    weak: '"Fazer um sistema financeiro bom e rápido."',
    strong:
      '"Ler CSV/PDF locais, padronizar datas ISO-8601 com Decimal e gerar relatório de divergências sem APIs externas."',
  },
  {
    topic: 'Regras e Convenções',
    weak: '"Seguir boas práticas de código."',
    strong:
      '"Usar decimal.Decimal em valores; marcar qualquer dúvida com [CONFIRMAR: pergunta]; exigir pytest passando."',
  },
  {
    topic: 'O que NÃO fazer',
    weak: '"Evitar erros."',
    strong:
      '"Não chamar APIs pagas, não apagar extratos originais, não inventar tolerância de centavos sem aprovação."',
  },
];

export function ContextView({ contextDoc, busyAction, onSaveContext }: ContextViewProps) {
  const [mode, setMode] = useState<'form' | 'raw'>('form');
  const [sections, setSections] = useState<GlobalContextSections>(contextDoc.sections);
  const [rawDraft, setRawDraft] = useState<string>(contextDoc.rawMarkdown);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSections(contextDoc.sections);
    setRawDraft(contextDoc.rawMarkdown);
  }, [contextDoc.hash, contextDoc.rawMarkdown, contextDoc.sections]);

  const serializedFromForm = serializeContextMarkdown(sections);
  const isDirty =
    mode === 'raw'
      ? rawDraft.trim() !== contextDoc.rawMarkdown.trim()
      : serializedFromForm.trim() !== contextDoc.rawMarkdown.trim();

  const handleSave = async () => {
    if (mode === 'raw') {
      await onSaveContext({ markdown: rawDraft });
    } else {
      await onSaveContext({ sections });
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(mode === 'raw' ? rawDraft : serializedFromForm);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="max-w-3xl">
            <p className="text-xs text-slate-400 font-mono">
              {contextDoc.filePath} · sha256:{contextDoc.hash.slice(0, 10)}
            </p>
            <h1 className="mt-1 font-display text-xl font-semibold text-white">
              Ficha de Contexto Global
            </h1>
            <p className="mt-1 text-sm text-slate-300/90 leading-relaxed">
              Preencha uma única vez as regras, stack e limites do projeto. O{' '}
              <code className="font-mono text-xs text-blue-300">orchestrator.py</code> injeta
              automaticamente este arquivo em todo prompt disparado para Antigravity e Claude,
              evitando invenções e repetição.
            </p>
          </div>

          <div className="flex items-center flex-wrap gap-2 shrink-0">
            <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('form')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'form'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Formulário guiado
              </button>
              <button
                type="button"
                onClick={() => {
                  setRawDraft(serializedFromForm);
                  setMode('raw');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'raw' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Markdown bruto
              </button>
            </div>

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
                  Copiar context.md
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!isDirty || busyAction !== null}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              Salvar em context.md
            </button>
          </div>
        </div>
      </section>

      {mode === 'form' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-8 maestro-card rounded-xl divide-y divide-blue-400/12">
            <div className="p-6 space-y-2">
              <label htmlFor="ctx-project" className="block text-xs font-semibold text-slate-200">
                01. Projeto e Domínio
              </label>
              <textarea
                id="ctx-project"
                rows={2}
                value={sections.projectName}
                onChange={(e) => setSections((s) => ({ ...s, projectName: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>

            <div className="p-6 space-y-2">
              <label htmlFor="ctx-objective" className="block text-xs font-semibold text-slate-200">
                02. Objetivo e Critérios de Pronto
              </label>
              <textarea
                id="ctx-objective"
                rows={3}
                value={sections.objective}
                onChange={(e) => setSections((s) => ({ ...s, objective: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>

            <div className="p-6 space-y-2">
              <label htmlFor="ctx-stack" className="block text-xs font-semibold text-slate-200">
                03. Stack e Ambiente Local (PC)
              </label>
              <textarea
                id="ctx-stack"
                rows={3}
                value={sections.stackAndEnvironment}
                onChange={(e) =>
                  setSections((s) => ({ ...s, stackAndEnvironment: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 font-mono text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>

            <div className="p-6 space-y-2">
              <label htmlFor="ctx-rules" className="block text-xs font-semibold text-slate-200">
                04. Regras e Convenções Obrigatórias
              </label>
              <textarea
                id="ctx-rules"
                rows={4}
                value={sections.rulesAndConventions}
                onChange={(e) =>
                  setSections((s) => ({ ...s, rulesAndConventions: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>

            <div className="p-6 space-y-2">
              <label htmlFor="ctx-forbidden" className="block text-xs font-semibold text-slate-200">
                05. O que NÃO fazer (Restrições Rígidas)
              </label>
              <textarea
                id="ctx-forbidden"
                rows={3}
                value={sections.forbiddenActions}
                onChange={(e) => setSections((s) => ({ ...s, forbiddenActions: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>

            <div className="p-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ctx-facts" className="block text-xs font-semibold text-slate-200">
                  06. Fatos Confirmados pelo Usuário
                </label>
                <span className="text-[11px] text-slate-400">
                  Alimentado automaticamente ao resolver tags [CONFIRMAR]
                </span>
              </div>
              <textarea
                id="ctx-facts"
                rows={4}
                value={sections.confirmedFacts}
                onChange={(e) => setSections((s) => ({ ...s, confirmedFacts: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
              />
            </div>
          </section>

          <aside className="xl:col-span-4 maestro-card rounded-xl divide-y divide-blue-400/12">
            <div className="px-5 py-4">
              <h2 className="font-display text-sm font-semibold text-white">
                Guia de qualidade — Fraco vs. Bom
              </h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Quanto mais objetiva for esta ficha, menos o Antigravity e o Claude inventam
                detalhes ou precisam parar para perguntar.
              </p>
            </div>

            {QUALITY_GUIDE.map((item) => (
              <div key={item.topic} className="px-5 py-4 space-y-2 text-xs">
                <h3 className="font-semibold text-white">{item.topic}</h3>
                <div>
                  <span className="font-semibold text-rose-400">Fraco: </span>
                  <span className="text-slate-400">{item.weak}</span>
                </div>
                <div>
                  <span className="font-semibold text-emerald-400">Bom: </span>
                  <span className="text-slate-200">{item.strong}</span>
                </div>
              </div>
            ))}

            <div className="px-5 py-4 bg-[#1C1609] text-xs text-amber-100/90 space-y-1.5 rounded-b-xl">
              <div className="font-semibold text-amber-200">Regra automática de [CONFIRMAR]</div>
              <p className="leading-relaxed">
                Todo prompt enviado pelo <code className="font-mono text-amber-200">orchestrator.py</code>{' '}
                instrui os subagentes a jamais chutar dados ausentes. Se um agente escrever{' '}
                <code className="font-mono text-white">[CONFIRMAR: dúvida]</code>, o fluxo trava
                automaticamente na aba <strong>Aprovações</strong> até você responder.
              </p>
            </div>
          </aside>
        </div>
      ) : (
        <section className="maestro-card rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-blue-400/15 flex items-center justify-between text-xs">
            <span className="font-mono font-medium text-slate-200">workspace/context.md</span>
            <span className={isDirty ? 'text-amber-300 font-medium' : 'text-emerald-400 font-medium'}>
              {isDirty ? 'Alterações não salvas' : 'Sincronizado com disco'}
            </span>
          </div>
          <textarea
            value={rawDraft}
            onChange={(e) => setRawDraft(e.target.value)}
            spellCheck={false}
            aria-label="Editor bruto de workspace/context.md"
            className="w-full h-[580px] p-5 font-mono text-xs leading-relaxed text-slate-100 bg-[#070A13] focus:outline-none resize-y"
          />
        </section>
      )}
    </div>
  );
}
