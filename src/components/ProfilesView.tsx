import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, FileText, Plus, Save, Trash2 } from 'lucide-react';
import type { AgentId, SubagentProfile, TaskItem } from '../shared/workflowTypes.ts';
import { formatAgentName } from './PipelineView.tsx';

interface ProfileFormState {
  id: string;
  name: string;
  category: SubagentProfile['category'];
  defaultAgent: AgentId;
  summary: string;
  work: string;
  avoid: string;
  standardDelivery: string;
  rules: string;
}

export interface SaveProfilePayload {
  id?: string;
  name?: string;
  category?: SubagentProfile['category'];
  defaultAgent?: AgentId;
  summary?: string;
  work?: string;
  avoid?: string;
  standardDelivery?: string;
  rules?: string;
  rawMarkdown?: string;
}

interface ProfilesViewProps {
  profiles: SubagentProfile[];
  tasks: TaskItem[];
  busyAction: string | null;
  onCreateProfile: (payload: SaveProfilePayload) => Promise<boolean>;
  onUpdateProfile: (profileId: string, payload: SaveProfilePayload) => Promise<boolean>;
  onDeleteProfile: (profileId: string) => Promise<boolean>;
}

type CategoryFilter = 'all' | SubagentProfile['category'];

const EMPTY_FORM: ProfileFormState = {
  id: '',
  name: '',
  category: 'custom',
  defaultAgent: 'antigravity',
  summary: '',
  work: '- Descreva as responsabilidades principais deste subagente local.',
  avoid: '- Liste o que este subagente não deve fazer ou alterar.',
  standardDelivery: '- Especifique o formato exato da entrega esperada em disco.',
  rules: '- Nunca invente dados ausentes; marque com [CONFIRMAR: pergunta objetiva].',
};

function categoryLabel(cat: SubagentProfile['category']): string {
  if (cat === 'engenharia') return 'Engenharia';
  if (cat === 'conteudo') return 'Conteúdo';
  return 'Personalizado';
}

function toFormState(profile: SubagentProfile): ProfileFormState {
  return {
    id: profile.id,
    name: profile.name,
    category: profile.category,
    defaultAgent: profile.defaultAgent,
    summary: profile.summary,
    work: profile.work,
    avoid: profile.avoid,
    standardDelivery: profile.standardDelivery,
    rules: profile.rules,
  };
}

export function ProfilesView({
  profiles,
  tasks,
  busyAction,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
}: ProfilesViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(() => profiles[0]?.id || '');
  const [creatingNew, setCreatingNew] = useState(false);
  const [editorMode, setEditorMode] = useState<'form' | 'raw'>('form');
  const [form, setForm] = useState<ProfileFormState>(() =>
    profiles[0] ? toFormState(profiles[0]) : EMPTY_FORM,
  );
  const [rawDraft, setRawDraft] = useState<string>(() => profiles[0]?.rawMarkdown || '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const filteredProfiles = useMemo(() => {
    if (categoryFilter === 'all') return profiles;
    return profiles.filter((p) => p.category === categoryFilter);
  }, [profiles, categoryFilter]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedId) || null,
    [profiles, selectedId],
  );

  useEffect(() => {
    if (creatingNew) return;
    if (activeProfile) {
      setForm(toFormState(activeProfile));
      setRawDraft(activeProfile.rawMarkdown);
      setConfirmDelete(false);
    } else if (profiles[0]) {
      setSelectedId(profiles[0].id);
      setForm(toFormState(profiles[0]));
      setRawDraft(profiles[0].rawMarkdown);
      setConfirmDelete(false);
    }
  }, [activeProfile, creatingNew, profiles]);

  const linkedTasks = useMemo(() => {
    if (!activeProfile || creatingNew) return [];
    return tasks.filter((t) => t.profileId === activeProfile.id);
  }, [activeProfile, creatingNew, tasks]);

  const handleSelectProfile = (profile: SubagentProfile) => {
    setCreatingNew(false);
    setSelectedId(profile.id);
    setForm(toFormState(profile));
    setRawDraft(profile.rawMarkdown);
    setConfirmDelete(false);
    setSavedNotice(false);
  };

  const handleStartNew = () => {
    setCreatingNew(true);
    setEditorMode('form');
    setForm(EMPTY_FORM);
    setRawDraft('');
    setConfirmDelete(false);
    setSavedNotice(false);
  };

  const handleSave = async () => {
    let ok = false;
    if (creatingNew) {
      ok = await onCreateProfile({
        id: form.id.trim() || form.name.trim(),
        name: form.name.trim(),
        category: form.category,
        defaultAgent: form.defaultAgent,
        summary: form.summary,
        work: form.work,
        avoid: form.avoid,
        standardDelivery: form.standardDelivery,
        rules: form.rules,
      });
      if (ok) {
        const slug = (form.id.trim() || form.name.trim())
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48);
        setCreatingNew(false);
        if (slug) setSelectedId(slug);
      }
    } else if (activeProfile) {
      ok = await onUpdateProfile(
        activeProfile.id,
        editorMode === 'raw'
          ? { rawMarkdown: rawDraft }
          : {
              name: form.name,
              category: form.category,
              defaultAgent: form.defaultAgent,
              summary: form.summary,
              work: form.work,
              avoid: form.avoid,
              standardDelivery: form.standardDelivery,
              rules: form.rules,
            },
      );
    }

    if (ok) {
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    }
  };

  const handleDelete = async () => {
    if (!activeProfile) return;
    const ok = await onDeleteProfile(activeProfile.id);
    if (ok) {
      setConfirmDelete(false);
      const next = profiles.find((p) => p.id !== activeProfile.id);
      setSelectedId(next?.id || '');
    }
  };

  const isSaving =
    busyAction === 'create_profile' ||
    (activeProfile !== null && busyAction === `save_profile:${activeProfile.id}`);

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="max-w-3xl">
          <div className="text-xs text-slate-400 flex items-center flex-wrap gap-x-2">
            <span className="font-mono text-slate-300">workspace/profiles/*.md</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{profiles.length} perfis disponíveis</span>
            <span aria-hidden="true">·</span>
            <span>Injeção automática pelo orchestrator.py</span>
          </div>
          <h1 className="mt-1 font-display text-xl font-semibold text-white">
            Biblioteca de Perfis de Subagentes
          </h1>
          <p className="mt-1 text-sm text-slate-300/90">
            Defina contratos reutilizáveis (trabalho, limites, entrega padrão e regras) em arquivos{' '}
            <code className="font-mono text-xs text-blue-300">.md</code>. Ao vincular um perfil a
            uma tarefa, o orquestrador injeta o contrato automaticamente nos prompts do Antigravity
            e do Claude.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartNew}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Novo perfil .md
        </button>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 4 columns: Profile Directory */}
        <section className="xl:col-span-4 maestro-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-blue-400/15">
            <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'engenharia', label: 'Engenharia' },
                  { id: 'conteudo', label: 'Conteúdo' },
                  { id: 'custom', label: 'Custom' },
                ] as Array<{ id: CategoryFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    categoryFilter === tab.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-blue-400/12">
            {filteredProfiles.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-400">
                Nenhum perfil nesta categoria.
              </div>
            ) : (
              filteredProfiles.map((profile) => {
                const isSelected = !creatingNew && activeProfile?.id === profile.id;
                const usageCount = tasks.filter((t) => t.profileId === profile.id).length;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => handleSelectProfile(profile)}
                    className={`w-full text-left px-5 py-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-400 ${
                      isSelected ? 'bg-blue-500/15' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono truncate">{profile.id}.md</span>
                      <span
                        className={`font-medium shrink-0 ${
                          profile.defaultAgent === 'antigravity'
                            ? 'text-teal-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {formatAgentName(profile.defaultAgent)}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-white leading-snug">
                      {profile.name}
                    </div>
                    {profile.summary && (
                      <p className="mt-0.5 text-xs text-slate-400 line-clamp-2">
                        {profile.summary}
                      </p>
                    )}
                    <div className="mt-1.5 text-[11px] text-slate-400 flex items-center gap-2">
                      <span>{categoryLabel(profile.category)}</span>
                      {usageCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-blue-300 tabular-nums">
                            Em uso em {usageCount} etapa(s)
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right 8 columns: Structured or Raw Markdown Profile Editor */}
        <section className="xl:col-span-8 maestro-card rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-blue-400/15 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {creatingNew
                  ? 'Criar novo perfil de subagente'
                  : activeProfile
                    ? activeProfile.name
                    : 'Selecione um perfil'}
              </h2>
              <p className="text-xs text-slate-400 font-mono">
                {creatingNew
                  ? 'workspace/profiles/<id>.md'
                  : activeProfile?.filePath || 'workspace/profiles/'}
              </p>
            </div>

            {!creatingNew && activeProfile && (
              <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg">
                <button
                  type="button"
                  onClick={() => setEditorMode('form')}
                  className={`px-3 py-1 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    editorMode === 'form'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  Formulário
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRawDraft(activeProfile.rawMarkdown);
                    setEditorMode('raw');
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    editorMode === 'raw'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Markdown (.md)
                </button>
              </div>
            )}
          </div>

          {!creatingNew && !activeProfile ? (
            <div className="p-10 text-center text-sm text-slate-400">
              Selecione um perfil à esquerda ou clique em &ldquo;Novo perfil .md&rdquo; para criar
              o primeiro.
            </div>
          ) : editorMode === 'raw' && !creatingNew ? (
            <div className="p-6 space-y-4">
              <textarea
                rows={20}
                value={rawDraft}
                onChange={(e) => setRawDraft(e.target.value)}
                spellCheck={false}
                className="w-full p-4 text-xs font-mono bg-[#070A13] border border-blue-400/20 rounded-lg text-slate-100 leading-relaxed focus:outline-none focus:border-blue-400"
              />
            </div>
          ) : (
            <div className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="profile-name"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Nome do perfil
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Ex: Engenheiro de Dados Local"
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-id"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Identificador do arquivo (.md)
                  </label>
                  <input
                    id="profile-id"
                    type="text"
                    value={form.id}
                    disabled={!creatingNew}
                    onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
                    placeholder="ex: engenheiro-dados (opcional)"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#080C17] disabled:opacity-60 border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-category"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Pacote / Categoria
                  </label>
                  <select
                    id="profile-category"
                    value={form.category}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        category: e.target.value as SubagentProfile['category'],
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                  >
                    <option value="engenharia">Engenharia</option>
                    <option value="conteudo">Conteúdo &amp; Produto</option>
                    <option value="custom">Personalizado</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="profile-agent"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Agente local padrão
                  </label>
                  <select
                    id="profile-agent"
                    value={form.defaultAgent}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        defaultAgent: e.target.value === 'claude' ? 'claude' : 'antigravity',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                  >
                    <option value="antigravity">Antigravity (Local)</option>
                    <option value="claude">Claude (Local)</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="profile-summary"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Resumo curto do papel
                </label>
                <input
                  id="profile-summary"
                  type="text"
                  value={form.summary}
                  onChange={(e) => setForm((prev) => ({ ...prev, summary: e.target.value }))}
                  placeholder="Uma frase descrevendo quando usar este subagente."
                  className="w-full px-3 py-2 text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="profile-work"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Seu trabalho
                  </label>
                  <textarea
                    id="profile-work"
                    rows={5}
                    value={form.work}
                    onChange={(e) => setForm((prev) => ({ ...prev, work: e.target.value }))}
                    className="w-full p-3 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 leading-relaxed focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-avoid"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Evite
                  </label>
                  <textarea
                    id="profile-avoid"
                    rows={5}
                    value={form.avoid}
                    onChange={(e) => setForm((prev) => ({ ...prev, avoid: e.target.value }))}
                    className="w-full p-3 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 leading-relaxed focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-delivery"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Entrega padrão
                  </label>
                  <textarea
                    id="profile-delivery"
                    rows={4}
                    value={form.standardDelivery}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, standardDelivery: e.target.value }))
                    }
                    className="w-full p-3 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 leading-relaxed focus:outline-none focus:border-blue-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-rules"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Regras
                  </label>
                  <textarea
                    id="profile-rules"
                    rows={4}
                    value={form.rules}
                    onChange={(e) => setForm((prev) => ({ ...prev, rules: e.target.value }))}
                    className="w-full p-3 text-xs font-mono bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 leading-relaxed focus:outline-none focus:border-blue-400"
                  />
                </div>
              </div>

              {linkedTasks.length > 0 && (
                <div className="pt-3 border-t border-blue-400/12 text-xs text-slate-400">
                  <span className="font-semibold text-slate-200">
                    Tarefas vinculadas neste fluxo:
                  </span>{' '}
                  <span className="font-mono text-slate-300">
                    {linkedTasks.map((t) => `${t.id} (${t.title})`).join(' · ')}
                  </span>
                </div>
              )}
            </div>
          )}

          {(creatingNew || activeProfile) && (
            <div className="px-6 py-4 bg-[#0B1120] border-t border-blue-400/15 flex flex-wrap items-center justify-between gap-3">
              <div>
                {!creatingNew && activeProfile && (
                  <>
                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        disabled={busyAction !== null}
                        className="text-xs font-medium text-rose-400 hover:text-rose-300 flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Remover perfil
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-rose-300 font-medium">
                          Excluir {activeProfile.id}.md?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDelete()}
                          disabled={busyAction !== null}
                          className="px-2.5 py-1 font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2 py-1 text-slate-400 hover:text-white"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center gap-3">
                {savedNotice && (
                  <span className="text-xs font-medium text-emerald-400 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Gravado em disco
                  </span>
                )}
                {creatingNew && (
                  <button
                    type="button"
                    onClick={() => setCreatingNew(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-400 hover:text-white"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={busyAction !== null || (creatingNew && !form.name.trim())}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  {isSaving
                    ? 'Salvando...'
                    : creatingNew
                      ? 'Criar arquivo .md'
                      : 'Salvar alterações'}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
