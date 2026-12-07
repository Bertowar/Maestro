import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Play } from 'lucide-react';
import type { SmokeTestState, WorkerConnectionInfo } from '../shared/workflowTypes.ts';

interface PythonBridgeViewProps {
  worker: WorkerConnectionInfo;
  rawMarkdown: string;
  rawContextMarkdown: string;
  smokeTest: SmokeTestState;
  busyAction: string | null;
  onRunSmokeTest: (preferLocalBridge?: boolean) => Promise<boolean>;
}

type AdapterMode = 'cli' | 'file_drop' | 'clipboard';

interface PythonBundle {
  orchestratorPy: string;
  agentsConfigJson: string;
  requirementsTxt: string;
  workflowMd: string;
  contextMd?: string;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function stepStatusLabel(status: SmokeTestState['steps'][number]['status']): string {
  switch (status) {
    case 'passed':
      return 'OK';
    case 'running':
      return 'Executando';
    case 'failed':
      return 'Falhou';
    default:
      return 'Aguardando';
  }
}

function stepStatusClass(status: SmokeTestState['steps'][number]['status']): string {
  switch (status) {
    case 'passed':
      return 'text-emerald-400';
    case 'running':
      return 'text-blue-400';
    case 'failed':
      return 'text-rose-400';
    default:
      return 'text-slate-500';
  }
}

export function PythonBridgeView({
  worker,
  rawMarkdown,
  rawContextMarkdown,
  smokeTest,
  busyAction,
  onRunSmokeTest,
}: PythonBridgeViewProps) {
  const [bundle, setBundle] = useState<PythonBundle | null>(null);
  const [activeFile, setActiveFile] = useState<'orchestrator' | 'config' | 'requirements'>(
    'orchestrator',
  );
  const [antigravityMode, setAntigravityMode] = useState<AdapterMode>('file_drop');
  const [antigravityCmd, setAntigravityCmd] = useState('antigravity --prompt-file {prompt_file}');
  const [claudeMode, setClaudeMode] = useState<AdapterMode>('cli');
  const [claudeCmd, setClaudeCmd] = useState('claude -p');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/python-bundle')
      .then((res) => res.json())
      .then((data: PythonBundle) => {
        if (active) setBundle(data);
      })
      .catch(() => {
        // Ignore transient fetch failure
      });
    return () => {
      active = false;
    };
  }, []);

  const generatedConfigJson = useMemo(() => {
    const splitCmd = (raw: string) =>
      raw
        .trim()
        .split(/\s+/)
        .filter(Boolean);

    return JSON.stringify(
      {
        description:
          'Configuração dos sistemas locais de IA instalados no PC (sem uso de APIs externas).',
        agents: {
          antigravity: {
            mode: antigravityMode,
            command: splitCmd(antigravityCmd),
            stdin_prompt: antigravityMode === 'cli' && !antigravityCmd.includes('{prompt_file}'),
            inbox_dir: '.agents/inbox/antigravity',
            outbox_dir: '.agents/outbox/antigravity',
            poll_seconds: 1.5,
            timeout_seconds: 1800,
          },
          claude: {
            mode: claudeMode,
            command: splitCmd(claudeCmd),
            stdin_prompt: claudeMode === 'cli' && !claudeCmd.includes('{prompt_file}'),
            inbox_dir: '.agents/inbox/claude',
            outbox_dir: '.agents/outbox/claude',
            poll_seconds: 1.5,
            timeout_seconds: 1800,
          },
        },
      },
      null,
      2,
    );
  }, [antigravityMode, antigravityCmd, claudeMode, claudeCmd]);

  const wsCommandUrl = useMemo(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?role=python-worker`;
  }, []);

  const runCommand = `python orchestrator.py --md ./workflow.md --config ./agents_config.json --ws "${wsCommandUrl}"`;
  const smokeCliCommand =
    'python orchestrator.py --md ./workflow.md --config ./agents_config.json --smoke-test';

  const currentCode =
    activeFile === 'orchestrator'
      ? bundle?.orchestratorPy || 'Carregando orchestrator.py...'
      : activeFile === 'config'
        ? generatedConfigJson
        : bundle?.requirementsTxt || 'watchdog>=4.0.0\nwebsockets>=13.0\npyperclip>=1.9.0\n';

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <section className="maestro-card rounded-xl px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="font-display text-xl font-semibold text-white">
            Orquestrador Python Local (Sem APIs de Nuvem)
          </h1>
          <p className="mt-1 text-sm text-slate-300/90 leading-relaxed">
            Execute o script <code className="font-mono text-xs text-blue-300">orchestrator.py</code>{' '}
            no seu PC para monitorar{' '}
            <code className="font-mono text-xs text-blue-300">workflow.md</code> e{' '}
            <code className="font-mono text-xs text-blue-300">context.md</code> continuamente,
            disparando prompts diretamente para o Antigravity e o Claude instalados na sua máquina.
          </p>
        </div>

        <div className="text-left lg:text-right shrink-0">
          <div className="text-xs text-slate-400">Status do agente Python</div>
          <div
            className={`mt-0.5 text-sm font-semibold ${
              worker.connected ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            {worker.connected
              ? `Conectado (${worker.connectedCount} processo ativo)`
              : 'Aguardando execução local'}
          </div>
        </div>
      </section>

      {/* 01. Smoke Test Panel */}
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-blue-400/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              01. Teste Rápido dos Agentes Locais (Smoke Test)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Executa um handshake mínimo (Antigravity cria{' '}
              <code className="font-mono text-slate-300">teste_conexao.md</code> → Claude lê e
              confirma) para validar a integração antes de iniciar um fluxo real.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onRunSmokeTest(false)}
              disabled={busyAction !== null || smokeTest.status === 'running'}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {smokeTest.status === 'running'
                ? 'Executando teste...'
                : worker.connected
                  ? 'Testar Antigravity + Claude locais'
                  : 'Testar ponte local agora'}
            </button>
          </div>
        </div>

        <div className="divide-y divide-blue-400/12">
          <div className="px-6 py-3 bg-[#0B1120] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center flex-wrap gap-x-2 text-slate-400">
              <span className="font-medium text-slate-200">
                Modo:{' '}
                {smokeTest.mode === 'python_worker'
                  ? 'Python local (Antigravity + Claude reais)'
                  : 'Ponte local do servidor (disco + lock + WebSocket)'}
              </span>
              {smokeTest.token && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-300">token: {smokeTest.token}</span>
                </>
              )}
            </div>
            <span
              className={`font-semibold whitespace-nowrap ${
                smokeTest.status === 'passed'
                  ? 'text-emerald-400'
                  : smokeTest.status === 'failed'
                    ? 'text-rose-400'
                    : smokeTest.status === 'running'
                      ? 'text-blue-400'
                      : 'text-slate-400'
              }`}
            >
              {smokeTest.status === 'passed'
                ? 'Aprovado'
                : smokeTest.status === 'failed'
                  ? 'Falhou'
                  : smokeTest.status === 'running'
                    ? 'Em andamento'
                    : 'Pronto para testar'}
            </span>
          </div>

          <div className="divide-y divide-blue-400/10">
            {smokeTest.steps.map((step, index) => (
              <div
                key={step.id}
                className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono text-slate-500 mr-2 tabular-nums">
                    0{index + 1}.
                  </span>
                  <span className="font-semibold text-white">{step.label}</span>
                  <p className="mt-0.5 text-slate-400 sm:pl-6">{step.detail}</p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <span className={`font-semibold ${stepStatusClass(step.status)}`}>
                    {stepStatusLabel(step.status)}
                  </span>
                  {typeof step.durationMs === 'number' && (
                    <span className="ml-2 font-mono text-slate-500 tabular-nums">
                      {step.durationMs}ms
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="px-6 py-4 space-y-3">
            <p className="text-xs text-slate-300">{smokeTest.summary}</p>

            {smokeTest.filePreview && (
              <pre className="p-3.5 text-xs font-mono text-slate-200 bg-[#080C17] border border-blue-400/15 rounded-lg whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                {smokeTest.filePreview}
              </pre>
            )}

            <div className="flex items-center justify-between gap-2 bg-[#070A13] border border-blue-400/15 text-slate-100 px-3.5 py-2.5 rounded-lg font-mono text-xs overflow-x-auto">
              <code>{smokeCliCommand}</code>
              <button
                type="button"
                onClick={() => void copyText('smoke-cli', smokeCliCommand)}
                className="px-2.5 py-1 text-[11px] font-sans font-medium bg-[#141D35] hover:bg-[#1B2747] text-slate-100 rounded shrink-0 flex items-center gap-1"
              >
                {copiedKey === 'smoke-cli' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Copiar CLI
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 02. Local Agent Adapter Configuration */}
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-blue-400/15">
          <h2 className="font-display text-base font-semibold text-white">
            02. Modo de integração com as IAs instaladas no PC
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Escolha como o Python envia prompts e coleta resultados de cada ferramenta local — zero
            chaves de API necessárias.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-blue-400/12">
          {/* Antigravity Adapter */}
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Antigravity (Local)</h3>
              <span className="font-mono text-xs text-teal-300">{antigravityMode}</span>
            </div>

            <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg w-fit">
              {(
                [
                  { id: 'file_drop', label: 'Pasta Inbox/Outbox' },
                  { id: 'cli', label: 'CLI Subprocess' },
                  { id: 'clipboard', label: 'Clipboard' },
                ] as Array<{ id: AdapterMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setAntigravityMode(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    antigravityMode === m.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {antigravityMode === 'cli' ? (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Comando local do Antigravity
                </label>
                <input
                  type="text"
                  value={antigravityCmd}
                  onChange={(e) => setAntigravityCmd(e.target.value)}
                  className="w-full px-3 py-2 font-mono text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                />
                <p className="text-[11px] text-slate-400">
                  Use <code className="font-mono text-slate-300">{'{prompt_file}'}</code> para
                  passar o caminho do arquivo de prompt, ou omita para enviar via stdin.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400 leading-relaxed">
                O Python grava cada prompt em{' '}
                <code className="font-mono text-slate-200">
                  .agents/inbox/antigravity/T-XX_prompt.md
                </code>{' '}
                e monitora{' '}
                <code className="font-mono text-slate-200">
                  .agents/outbox/antigravity/T-XX_output.md
                </code>{' '}
                (ideal para o agente do Antigravity IDE ler e salvar sem API).
              </p>
            )}
          </div>

          {/* Claude Adapter */}
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Claude (Local CLI / Desktop)</h3>
              <span className="font-mono text-xs text-amber-300">{claudeMode}</span>
            </div>

            <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg w-fit">
              {(
                [
                  { id: 'cli', label: 'CLI Subprocess' },
                  { id: 'file_drop', label: 'Pasta Inbox/Outbox' },
                  { id: 'clipboard', label: 'Clipboard' },
                ] as Array<{ id: AdapterMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setClaudeMode(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    claudeMode === m.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {claudeMode === 'cli' ? (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Comando local do Claude Code CLI
                </label>
                <input
                  type="text"
                  value={claudeCmd}
                  onChange={(e) => setClaudeCmd(e.target.value)}
                  className="w-full px-3 py-2 font-mono text-xs bg-[#080C17] border border-blue-400/20 rounded-lg text-slate-100 focus:outline-none focus:border-blue-400"
                />
                <p className="text-[11px] text-slate-400">
                  Compatível com <code className="font-mono text-slate-300">claude -p</code> (Claude
                  Code instalado localmente) recebendo o prompt estruturado via stdin.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400 leading-relaxed">
                O Python grava cada prompt em{' '}
                <code className="font-mono text-slate-200">.agents/inbox/claude/T-XX_prompt.md</code>{' '}
                e aguarda o resultado em{' '}
                <code className="font-mono text-slate-200">
                  .agents/outbox/claude/T-XX_output.md
                </code>{' '}
                (compatível com Claude Desktop + MCP Filesystem local).
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 03. Quick Start Terminal Steps */}
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-blue-400/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              03. Baixar e executar no seu computador
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Baixe os arquivos abaixo na mesma pasta do seu projeto local e execute o comando.
            </p>
          </div>
          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                bundle && downloadTextFile('orchestrator.py', bundle.orchestratorPy)
              }
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              orchestrator.py
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile('agents_config.json', generatedConfigJson)}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              agents_config.json
            </button>
            <button
              type="button"
              onClick={() =>
                bundle && downloadTextFile('requirements.txt', bundle.requirementsTxt)
              }
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              requirements.txt
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile('workflow.md', rawMarkdown)}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              workflow.md
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile('context.md', rawContextMarkdown)}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              context.md
            </button>
          </div>
        </div>

        <div className="p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 bg-[#070A13] border border-blue-400/15 text-slate-100 px-4 py-3 rounded-lg font-mono text-xs overflow-x-auto">
            <code>pip install -r requirements.txt && {runCommand}</code>
            <button
              type="button"
              onClick={() =>
                void copyText('cmd', `pip install -r requirements.txt && ${runCommand}`)
              }
              className="px-2.5 py-1 text-[11px] font-sans font-medium bg-[#141D35] hover:bg-[#1B2747] text-slate-100 rounded shrink-0 flex items-center gap-1"
            >
              {copiedKey === 'cmd' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  Copiar
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Code Viewer */}
      <section className="maestro-card rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-blue-400/15 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-0.5 p-1 bg-[#080C17] border border-blue-400/15 rounded-lg">
            {(
              [
                { id: 'orchestrator', label: 'orchestrator.py' },
                { id: 'config', label: 'agents_config.json' },
                { id: 'requirements', label: 'requirements.txt' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFile(tab.id)}
                className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeFile === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void copyText('code', currentCode)}
            className="px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            {copiedKey === 'code' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Código copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copiar arquivo
              </>
            )}
          </button>
        </div>

        <pre className="p-5 font-mono text-xs leading-relaxed text-slate-100 bg-[#070A13] max-h-[520px] overflow-auto">
          {currentCode}
        </pre>
      </section>
    </div>
  );
}
