import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar from 'chokidar';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  extractConfirmationItems,
  parseContextMarkdown,
  parseProfileMarkdown,
  parseWorkflowMarkdown,
  serializeContextMarkdown,
  serializeProfileMarkdown,
  serializeWorkflowMarkdown,
} from './src/shared/markdownCodec.ts';
import { scanTextForSecrets } from './src/shared/secretScanner.ts';
import type {
  AgentId,
  ArtifactVerification,
  ClientWsMessage,
  DecomposeBlueprint,
  DeliverableBundle,
  DeliverableFileEntry,
  FileLockStatus,
  GlobalContextDoc,
  GlobalContextSections,
  ScheduleCadence,
  ScheduledRoutine,
  SecurityFinding,
  ServerWsMessage,
  SmokeTestState,
  SubagentProfile,
  TaskItem,
  WorkflowEvent,
  WorkflowMetadata,
  WorkflowSnapshot,
  WorkflowSnapshotVersion,
  WorkerConnectionInfo,
} from './src/shared/workflowTypes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_DIR = path.join(__dirname, 'workspace');
const WORKFLOW_MD_PATH = path.join(WORKSPACE_DIR, 'workflow.md');
const CONTEXT_MD_PATH = path.join(WORKSPACE_DIR, 'context.md');
const PROFILES_DIR = path.join(WORKSPACE_DIR, 'profiles');
const DELIVERABLES_DIR = path.join(WORKSPACE_DIR, 'deliverables');
const SCHEDULES_PATH = path.join(WORKSPACE_DIR, 'schedules.json');
const ARTIFACTS_DIR = path.join(WORKSPACE_DIR, 'artifacts');
const SMOKE_TEST_DIR = path.join(WORKSPACE_DIR, 'smoke_test');
const SMOKE_TEST_FILE = path.join(SMOKE_TEST_DIR, 'teste_conexao.md');
const LOCK_FILE_PATH = path.join(WORKSPACE_DIR, '.workflow.lock');
const SNAPSHOTS_DIR = path.join(WORKSPACE_DIR, 'snapshots');
const SNAPSHOTS_INDEX_PATH = path.join(SNAPSHOTS_DIR, 'index.json');
const PYTHON_DIR = path.join(__dirname, 'python');
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
fs.mkdirSync(PROFILES_DIR, { recursive: true });
fs.mkdirSync(DELIVERABLES_DIR, { recursive: true });
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(SMOKE_TEST_DIR, { recursive: true });

function sanitizeProfileId(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function computeNextRunAt(
  routine: Pick<ScheduledRoutine, 'enabled' | 'cadence' | 'timeOfDay' | 'dayOfWeek' | 'intervalHours'>,
  from = new Date(),
): string | null {
  if (!routine.enabled || routine.cadence === 'manual') return null;

  if (routine.cadence === 'interval_hours') {
    const hours = Math.max(1, Math.min(168, Number(routine.intervalHours) || 6));
    return new Date(from.getTime() + hours * 3600 * 1000).toISOString();
  }

  const [hhRaw, mmRaw] = (routine.timeOfDay || '09:00').split(':');
  const hh = Math.max(0, Math.min(23, Number.parseInt(hhRaw || '9', 10) || 0));
  const mm = Math.max(0, Math.min(59, Number.parseInt(mmRaw || '0', 10) || 0));

  const candidate = new Date(from.getTime());
  candidate.setSeconds(0, 0);
  candidate.setHours(hh, mm, 0, 0);

  if (routine.cadence === 'daily') {
    if (candidate.getTime() <= from.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }

  // weekly
  const targetDay = Math.max(0, Math.min(6, Number(routine.dayOfWeek) || 1));
  let diff = (targetDay - candidate.getDay() + 7) % 7;
  if (diff === 0 && candidate.getTime() <= from.getTime()) {
    diff = 7;
  }
  candidate.setDate(candidate.getDate() + diff);
  return candidate.toISOString();
}

function resolveSafeWorkspacePath(relativePath: string): string | null {
  const cleaned = relativePath.trim().replace(/^workspace[/\\]/i, '');
  if (!cleaned) return null;
  const resolved = path.resolve(WORKSPACE_DIR, cleaned);
  const rel = path.relative(WORKSPACE_DIR, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return resolved;
}

function inspectArtifactOnDisk(expectedArtifact: string): ArtifactVerification | null {
  const trimmed = expectedArtifact.trim();
  if (!trimmed) return null;
  const absPath = resolveSafeWorkspacePath(trimmed);
  if (!absPath) {
    return {
      expectedPath: trimmed,
      exists: false,
      nonEmpty: false,
      sizeBytes: 0,
      updatedAt: null,
    };
  }
  if (!fs.existsSync(absPath)) {
    return {
      expectedPath: trimmed,
      exists: false,
      nonEmpty: false,
      sizeBytes: 0,
      updatedAt: null,
    };
  }
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      return {
        expectedPath: trimmed,
        exists: false,
        nonEmpty: false,
        sizeBytes: 0,
        updatedAt: null,
      };
    }
    return {
      expectedPath: trimmed,
      exists: true,
      nonEmpty: stat.size > 0,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    };
  } catch {
    return {
      expectedPath: trimmed,
      exists: false,
      nonEmpty: false,
      sizeBytes: 0,
      updatedAt: null,
    };
  }
}

function createIdleSmokeTest(): SmokeTestState {
  return {
    id: null,
    status: 'idle',
    mode: 'local_bridge',
    startedAt: null,
    finishedAt: null,
    testFilePath: 'workspace/smoke_test/teste_conexao.md',
    token: '',
    steps: [
      {
        id: 'step-antigravity',
        agent: 'antigravity',
        label: 'Antigravity cria arquivo teste_conexao.md',
        status: 'pending',
        detail: 'Aguardando disparo do teste.',
      },
      {
        id: 'step-claude',
        agent: 'claude',
        label: 'Claude lê o arquivo e registra confirmação',
        status: 'pending',
        detail: 'Aguardando etapa 1.',
      },
      {
        id: 'step-verify',
        agent: 'system',
        label: 'Verificação em disco e sincronização WebSocket',
        status: 'pending',
        detail: 'Confirma arquivo não vazio e token íntegro.',
      },
    ],
    filePreview: '',
    summary: 'Execute o teste rápido antes de iniciar um fluxo grande para validar os agentes locais.',
  };
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function atomicWriteFile(filePath: string, content: string): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * Cross-process exclusive lock file manager (.workflow.lock)
 * Uses O_CREAT | O_EXCL ('wx') so Node.js, orchestrator.py, and parallel agents
 * never corrupt or clobber workspace/workflow.md during simultaneous writes.
 */
class FileLockManager {
  private acquisitions = 0;
  private contentions = 0;
  private currentOwner: string | null = null;
  private acquiredAt: string | null = null;
  private readonly staleMs = 10_000;
  private readonly maxWaitMs = 4_000;

  constructor(
    private readonly lockPath: string,
    private readonly onContention?: (owner: string) => void,
  ) {}

  public getStatus(): FileLockStatus {
    let locked = this.currentOwner !== null;
    let owner = this.currentOwner;
    let acquiredAt = this.acquiredAt;

    if (!locked && fs.existsSync(this.lockPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.lockPath, 'utf8')) as {
          owner?: string;
          acquiredAt?: string;
        };
        locked = true;
        owner = raw.owner || 'external-process';
        acquiredAt = raw.acquiredAt || null;
      } catch {
        locked = true;
        owner = 'external-process';
      }
    }

    return {
      locked,
      owner,
      acquiredAt,
      lockPath: 'workspace/.workflow.lock',
      acquisitions: this.acquisitions,
      contentions: this.contentions,
    };
  }

  public withLock<T>(owner: string, fn: () => T): T {
    const start = Date.now();
    let acquiredFd: number | null = null;
    let waited = false;

    while (acquiredFd === null) {
      try {
        acquiredFd = fs.openSync(this.lockPath, 'wx');
        const payload = JSON.stringify({
          pid: process.pid,
          owner,
          acquiredAt: nowIso(),
        });
        fs.writeSync(acquiredFd, payload, 0, 'utf8');
        fs.closeSync(acquiredFd);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EEXIST') {
          throw err;
        }

        if (!waited) {
          waited = true;
          this.contentions += 1;
          this.onContention?.(owner);
        }

        // Recover stale locks left by crashed external processes
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > this.staleMs) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }

        if (Date.now() - start > this.maxWaitMs) {
          throw new Error('Tempo limite aguardando liberação de workspace/.workflow.lock.');
        }

        // Brief synchronous wait slice (25ms) before retrying lock acquisition
        const waitUntil = Date.now() + 25;
        while (Date.now() < waitUntil) {
          // spin briefly
        }
      }
    }

    this.acquisitions += 1;
    this.currentOwner = owner;
    this.acquiredAt = nowIso();

    try {
      return fn();
    } finally {
      this.currentOwner = null;
      this.acquiredAt = null;
      try {
        fs.unlinkSync(this.lockPath);
      } catch {
        // Already removed
      }
    }
  }
}

class SnapshotStore {
  private versions: WorkflowSnapshotVersion[] = [];

  constructor() {
    this.loadIndex();
  }

  private loadIndex(): void {
    if (!fs.existsSync(SNAPSHOTS_INDEX_PATH)) {
      this.versions = [];
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(SNAPSHOTS_INDEX_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        this.versions = parsed.filter((item) => {
          const abs = path.join(SNAPSHOTS_DIR, path.basename(item.filePath || ''));
          return Boolean(item?.id) && fs.existsSync(abs);
        });
      }
    } catch {
      this.versions = [];
    }
  }

  private persistIndex(): void {
    atomicWriteFile(SNAPSHOTS_INDEX_PATH, JSON.stringify(this.versions, null, 2));
  }

  public list(): WorkflowSnapshotVersion[] {
    return this.versions;
  }

  public create(
    markdown: string,
    tasks: TaskItem[],
    reason: string,
    taskId?: string,
  ): WorkflowSnapshotVersion {
    const id = `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const fileName = `${id}.md`;
    const absPath = path.join(SNAPSHOTS_DIR, fileName);
    atomicWriteFile(absPath, markdown);

    const version: WorkflowSnapshotVersion = {
      id,
      createdAt: nowIso(),
      reason,
      taskId,
      hash: sha256(markdown),
      completedCount: tasks.filter((t) => t.status === 'completed').length,
      totalCount: tasks.length,
      filePath: `workspace/snapshots/${fileName}`,
    };

    this.versions = [version, ...this.versions].slice(0, 40);
    this.persistIndex();
    return version;
  }

  public readContent(snapshotId: string): { version: WorkflowSnapshotVersion; markdown: string } {
    const version = this.versions.find((v) => v.id === snapshotId);
    if (!version) {
      throw new Error(`Snapshot ${snapshotId} não encontrado.`);
    }
    const safeFileName = path.basename(version.filePath);
    const absPath = path.join(SNAPSHOTS_DIR, safeFileName);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Arquivo do snapshot ${snapshotId} não existe mais no disco.`);
    }
    return {
      version,
      markdown: fs.readFileSync(absPath, 'utf8'),
    };
  }
}

const DEFAULT_SAMPLE_MARKDOWN = fs.existsSync(WORKFLOW_MD_PATH)
  ? fs.readFileSync(WORKFLOW_MD_PATH, 'utf8')
  : '';

const DEFAULT_CONTEXT_MARKDOWN = fs.existsSync(CONTEXT_MD_PATH)
  ? fs.readFileSync(CONTEXT_MD_PATH, 'utf8')
  : serializeContextMarkdown({
      projectName: 'Maestro MD — Workspace Local',
      objective: 'Coordenação autônoma entre Antigravity e Claude via arquivos Markdown.',
      stackAndEnvironment: 'Python 3.11+, execução 100% local sem APIs de nuvem.',
      rulesAndConventions:
        '- Nunca invente dados ausentes; marque com [CONFIRMAR: pergunta objetiva].\n- Crie sempre o arquivo listado em expected_artifact.',
      forbiddenActions:
        '- Não usar APIs pagas de nuvem.\n- Não apagar arquivos existentes sem aprovação.',
      confirmedFacts: '_Nenhuma decisão adicional registrada ainda._',
    });

interface ExtendedWs extends WebSocket {
  clientRole?: 'browser' | 'python-worker';
  isAlive?: boolean;
}

class WorkflowEngine {
  private metadata: WorkflowMetadata;
  private tasks: TaskItem[] = [];
  private rawMarkdown = '';
  private fileHash = '';
  private contextDoc: GlobalContextDoc;
  private lastSelfContextHash = '';
  private profiles: SubagentProfile[] = [];
  private deliverables: DeliverableBundle[] = [];
  private schedules: ScheduledRoutine[] = [];
  private lastSelfScheduleHash = '';
  private securityFindings: SecurityFinding[] = [];
  private smokeTest: SmokeTestState = createIdleSmokeTest();
  private events: WorkflowEvent[] = [];
  private lastSelfWriteHash = '';
  private workerSockets = new Set<ExtendedWs>();
  private browserSockets = new Set<ExtendedWs>();
  private readonly lockManager: FileLockManager;
  private readonly snapshots: SnapshotStore;
  private workerInfo: WorkerConnectionInfo = {
    connected: false,
    connectedCount: 0,
    lastHeartbeat: null,
    adapters: {
      antigravity: 'file_drop',
      claude: 'cli',
    },
  };

  constructor() {
    this.metadata = {
      workflowId: 'wf-init',
      title: 'Fluxo de Orquestração',
      objective: '',
      orchestrator: 'Orquestrador Python Local',
      autoDispatch: true,
      maxParallelAgents: 2,
      draftMode: true,
      updatedAt: nowIso(),
    };
    this.contextDoc = {
      filePath: 'workspace/context.md',
      rawMarkdown: DEFAULT_CONTEXT_MARKDOWN,
      hash: sha256(DEFAULT_CONTEXT_MARKDOWN),
      updatedAt: nowIso(),
      sections: parseContextMarkdown(DEFAULT_CONTEXT_MARKDOWN),
    };
    this.lockManager = new FileLockManager(LOCK_FILE_PATH, (owner) => {
      this.addEvent(
        'system',
        'lock_contention',
        `Contenção resolvida em .workflow.lock para escrita segura (${owner}).`,
      );
    });
    this.snapshots = new SnapshotStore();
    this.loadProfilesFromDisk('initial');
    this.loadDeliverablesFromDisk();
    this.loadSchedulesFromDisk('initial');
    this.loadContextFromDisk('initial');
    this.loadFromDisk('initial');

    // Seed initial baseline snapshot if history is empty
    if (this.snapshots.list().length === 0 && this.rawMarkdown.trim()) {
      this.snapshots.create(this.rawMarkdown, this.tasks, 'Estado inicial do workflow');
    }
  }

  private enrichTaskRuntime(task: TaskItem): TaskItem {
    const artifactVerification = inspectArtifactOnDisk(task.expectedArtifact);
    const pendingConfirmations = task.approved ? [] : extractConfirmationItems(task.output);
    const outputAlerts = scanTextForSecrets(task.output, `${task.id} · Output`);
    let artifactAlerts: SecurityFinding[] = [];

    if (
      task.expectedArtifact &&
      artifactVerification?.exists &&
      artifactVerification.nonEmpty &&
      artifactVerification.sizeBytes <= 200_000
    ) {
      const absPath = resolveSafeWorkspacePath(task.expectedArtifact);
      if (absPath) {
        try {
          const content = fs.readFileSync(absPath, 'utf8');
          artifactAlerts = scanTextForSecrets(content, `${task.id} · ${task.expectedArtifact}`);
        } catch {
          artifactAlerts = [];
        }
      }
    }

    return {
      ...task,
      pendingConfirmations,
      securityAlerts: [...outputAlerts, ...artifactAlerts],
      artifactVerification,
    };
  }

  private refreshAllRuntimeChecks(): void {
    this.tasks = this.tasks.map((task) => this.enrichTaskRuntime(task));
    const contextFindings = scanTextForSecrets(this.contextDoc.rawMarkdown, 'workspace/context.md');
    const taskFindings = this.tasks.flatMap((t) => t.securityAlerts);
    this.securityFindings = [...contextFindings, ...taskFindings];
  }

  public onArtifactFileChanged(): void {
    this.refreshAllRuntimeChecks();
    this.broadcastSync('artifact_watcher');
  }

  public loadContextFromDisk(trigger: 'initial' | 'watcher'): void {
    if (!fs.existsSync(CONTEXT_MD_PATH)) {
      atomicWriteFile(CONTEXT_MD_PATH, DEFAULT_CONTEXT_MARKDOWN);
    }
    const content = fs.readFileSync(CONTEXT_MD_PATH, 'utf8');
    const hash = sha256(content);
    if (trigger === 'watcher' && (hash === this.contextDoc.hash || hash === this.lastSelfContextHash)) {
      return;
    }

    const stat = fs.statSync(CONTEXT_MD_PATH);
    this.contextDoc = {
      filePath: 'workspace/context.md',
      rawMarkdown: content,
      hash,
      updatedAt: stat.mtime.toISOString(),
      sections: parseContextMarkdown(content),
    };

    if (trigger === 'watcher') {
      this.addEvent(
        'markdown',
        'context_updated',
        'Ficha de Contexto Global (workspace/context.md) atualizada externamente.',
      );
      this.broadcastSync('context_watcher');
    }
  }

  public saveGlobalContext(payload: {
    markdown?: string;
    sections?: GlobalContextSections;
  }): WorkflowSnapshot {
    const content =
      typeof payload.markdown === 'string' && payload.markdown.trim()
        ? payload.markdown
        : payload.sections
          ? serializeContextMarkdown(payload.sections)
          : '';

    if (!content.trim()) {
      throw new Error('O conteúdo de context.md não pode ficar vazio.');
    }

    this.lockManager.withLock('server:save_context', () => {
      const hash = sha256(content);
      this.lastSelfContextHash = hash;
      atomicWriteFile(CONTEXT_MD_PATH, content);
      this.contextDoc = {
        filePath: 'workspace/context.md',
        rawMarkdown: content,
        hash,
        updatedAt: nowIso(),
        sections: parseContextMarkdown(content),
      };
    });

    this.addEvent(
      'markdown',
      'context_updated',
      'Ficha de Contexto Global (workspace/context.md) salva e pronta para injeção nos prompts locais.',
    );
    this.broadcastSync('context_saved');
    return this.getSnapshot();
  }

  private appendConfirmedFactsToContext(taskId: string, factsText: string): void {
    const trimmed = factsText.trim();
    if (!trimmed) return;
    const current = this.contextDoc.sections;
    const existing =
      current.confirmedFacts === '_Nenhuma decisão adicional registrada ainda._'
        ? ''
        : current.confirmedFacts.trim();
    const bulletLine = `- [${taskId}] ${trimmed.replace(/\s*\n+\s*/g, ' · ')}`;
    const nextConfirmed = existing ? `${existing}\n${bulletLine}` : bulletLine;
    const nextMarkdown = serializeContextMarkdown({
      ...current,
      confirmedFacts: nextConfirmed,
    });

    this.lockManager.withLock('server:append_context_fact', () => {
      const hash = sha256(nextMarkdown);
      this.lastSelfContextHash = hash;
      atomicWriteFile(CONTEXT_MD_PATH, nextMarkdown);
      this.contextDoc = {
        filePath: 'workspace/context.md',
        rawMarkdown: nextMarkdown,
        hash,
        updatedAt: nowIso(),
        sections: parseContextMarkdown(nextMarkdown),
      };
    });

    this.addEvent(
      'approver',
      'context_updated',
      `Decisões confirmadas em ${taskId} registradas permanentemente em workspace/context.md.`,
      taskId,
    );
  }

  public readArtifactContent(relativePath: string): {
    path: string;
    sizeBytes: number;
    updatedAt: string;
    content: string;
  } {
    const absPath = resolveSafeWorkspacePath(relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      throw new Error(`Artefato "${relativePath}" não encontrado em workspace/.`);
    }
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      throw new Error(`"${relativePath}" não é um arquivo legível.`);
    }
    const content = fs.readFileSync(absPath, 'utf8');
    return {
      path: relativePath,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
      content: content.slice(0, 60_000),
    };
  }

  public addEvent(
    source: WorkflowEvent['source'],
    type: WorkflowEvent['type'],
    message: string,
    taskId?: string,
  ): WorkflowEvent {
    const evt: WorkflowEvent = {
      id: makeId('evt'),
      timestamp: nowIso(),
      source,
      type,
      taskId,
      message,
    };
    this.events = [evt, ...this.events].slice(0, 120);
    this.broadcastToBrowsers({ type: 'event:new', payload: evt });
    return evt;
  }

  public loadProfilesFromDisk(trigger: 'initial' | 'watcher'): void {
    fs.mkdirSync(PROFILES_DIR, { recursive: true });
    const entries = fs
      .readdirSync(PROFILES_DIR)
      .filter((name) => name.endsWith('.md'))
      .sort((a, b) => a.localeCompare(b));

    const loaded: SubagentProfile[] = [];
    for (const fileName of entries) {
      const absPath = path.join(PROFILES_DIR, fileName);
      try {
        const stat = fs.statSync(absPath);
        if (!stat.isFile()) continue;
        const id = fileName.replace(/\.md$/i, '');
        const raw = fs.readFileSync(absPath, 'utf8');
        loaded.push(parseProfileMarkdown(id, raw, stat.mtime.toISOString()));
      } catch {
        // Skip unreadable files safely
      }
    }

    this.profiles = loaded;
    if (trigger === 'watcher') {
      this.addEvent(
        'markdown',
        'profile_updated',
        `Biblioteca de perfis em workspace/profiles/ sincronizada (${loaded.length} perfis).`,
      );
      this.broadcastSync('profiles_watcher');
    }
  }

  public getProfileMarkdown(profileId: string): string {
    if (!profileId) return '';
    const found = this.profiles.find((p) => p.id === profileId);
    return found ? found.rawMarkdown : '';
  }

  public saveProfile(payload: {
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
  }): { profile: SubagentProfile; snapshot: WorkflowSnapshot } {
    const rawId = payload.id || payload.name || '';
    const safeId = sanitizeProfileId(rawId);
    if (!safeId) {
      throw new Error('Informe um identificador ou nome válido para o perfil.');
    }

    const filePath = path.join(PROFILES_DIR, `${safeId}.md`);
    let content = '';
    if (typeof payload.rawMarkdown === 'string' && payload.rawMarkdown.trim()) {
      content = payload.rawMarkdown.replace(/\r\n/g, '\n');
    } else {
      content = serializeProfileMarkdown({
        id: safeId,
        name: (payload.name || safeId).trim(),
        category:
          payload.category === 'conteudo' || payload.category === 'custom'
            ? payload.category
            : 'engenharia',
        defaultAgent: payload.defaultAgent === 'claude' ? 'claude' : 'antigravity',
        summary: (payload.summary || '').trim(),
        work: (payload.work || '').trim(),
        avoid: (payload.avoid || '').trim(),
        standardDelivery: (payload.standardDelivery || '').trim(),
        rules: (payload.rules || '').trim(),
      });
    }

    const existed = fs.existsSync(filePath);
    this.lockManager.withLock(`server:save_profile:${safeId}`, () => {
      atomicWriteFile(filePath, content);
    });

    this.loadProfilesFromDisk('initial');
    const saved = this.profiles.find((p) => p.id === safeId);
    if (!saved) {
      throw new Error(`Falha ao recarregar perfil ${safeId} após gravação.`);
    }

    this.addEvent(
      'markdown',
      'profile_updated',
      existed
        ? `Perfil "${saved.name}" (workspace/profiles/${safeId}.md) atualizado.`
        : `Novo perfil "${saved.name}" criado em workspace/profiles/${safeId}.md.`,
    );
    this.broadcastSync('profile_saved');
    return { profile: saved, snapshot: this.getSnapshot() };
  }

  public deleteProfile(profileId: string): WorkflowSnapshot {
    const safeId = sanitizeProfileId(profileId);
    if (!safeId) {
      throw new Error('Identificador de perfil inválido.');
    }
    const filePath = path.join(PROFILES_DIR, `${safeId}.md`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Perfil "${safeId}" não encontrado em workspace/profiles/.`);
    }

    this.lockManager.withLock(`server:delete_profile:${safeId}`, () => {
      fs.unlinkSync(filePath);
    });

    let tasksUpdated = false;
    for (const task of this.tasks) {
      if (task.profileId === safeId) {
        task.profileId = '';
        tasksUpdated = true;
      }
    }

    this.loadProfilesFromDisk('initial');
    this.addEvent(
      'markdown',
      'profile_updated',
      `Perfil "${safeId}" removido de workspace/profiles/.`,
    );

    if (tasksUpdated) {
      this.persistAndBroadcast('profile_deleted');
    } else {
      this.broadcastSync('profile_deleted');
    }
    return this.getSnapshot();
  }

  public loadDeliverablesFromDisk(): void {
    fs.mkdirSync(DELIVERABLES_DIR, { recursive: true });
    const dirs = fs
      .readdirSync(DELIVERABLES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    const bundles: DeliverableBundle[] = [];
    for (const dirName of dirs) {
      const manifestPath = path.join(DELIVERABLES_DIR, dirName, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as DeliverableBundle;
        if (parsed && parsed.id) {
          bundles.push(parsed);
        }
      } catch {
        // Ignore corrupt manifest safely
      }
    }
    bundles.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    this.deliverables = bundles;
  }

  public packageDeliverable(customLabel = ''): {
    bundle: DeliverableBundle;
    snapshot: WorkflowSnapshot;
  } {
    this.refreshAllRuntimeChecks();
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace('T', '_')
      .slice(0, 15);
    const safeWf = sanitizeProfileId(this.metadata.workflowId || 'wf') || 'wf';
    const bundleId = `${safeWf}_${stamp}`;
    const bundleDir = path.join(DELIVERABLES_DIR, bundleId);
    const bundleArtifactsDir = path.join(bundleDir, 'artefatos');

    fs.mkdirSync(bundleArtifactsDir, { recursive: true });

    const files: DeliverableFileEntry[] = [];

    // Copy workflow.md and context.md snapshots into the bundle
    const wfDest = path.join(bundleDir, 'workflow_final.md');
    atomicWriteFile(wfDest, this.rawMarkdown);
    files.push({
      relativePath: `deliverables/${bundleId}/workflow_final.md`,
      sizeBytes: Buffer.byteLength(this.rawMarkdown, 'utf8'),
      kind: 'workflow',
    });

    const ctxDest = path.join(bundleDir, 'context_usado.md');
    atomicWriteFile(ctxDest, this.contextDoc.rawMarkdown);
    files.push({
      relativePath: `deliverables/${bundleId}/context_usado.md`,
      sizeBytes: Buffer.byteLength(this.contextDoc.rawMarkdown, 'utf8'),
      kind: 'context',
    });

    // Copy every verified expectedArtifact file into artefatos/
    for (const task of this.tasks) {
      if (!task.expectedArtifact) continue;
      const srcAbs = resolveSafeWorkspacePath(task.expectedArtifact);
      if (!srcAbs || !fs.existsSync(srcAbs)) continue;
      try {
        const stat = fs.statSync(srcAbs);
        if (!stat.isFile()) continue;
        const baseName = `${task.id}_${path.basename(srcAbs)}`;
        const destAbs = path.join(bundleArtifactsDir, baseName);
        fs.copyFileSync(srcAbs, destAbs);
        files.push({
          relativePath: `deliverables/${bundleId}/artefatos/${baseName}`,
          sizeBytes: stat.size,
          kind: 'artifact',
        });
      } catch {
        // Skip unreadable artifact
      }
    }

    const completedTasks = this.tasks.filter((t) => t.status === 'completed').length;
    const totalTasks = this.tasks.length;
    const securityClean = this.securityFindings.length === 0;
    const titleLabel = customLabel.trim() || this.metadata.title;

    const summaryLines: string[] = [
      `# Pacote de Entrega — ${titleLabel}`,
      '',
      `- **Bundle ID**: \`${bundleId}\``,
      `- **Workflow**: \`${this.metadata.workflowId}\``,
      `- **Gerado em**: ${nowIso()}`,
      `- **Progresso**: ${completedTasks}/${totalTasks} etapas concluídas`,
      `- **Modo Rascunho (Guardrail)**: ${this.metadata.draftMode !== false ? 'Ativo (somente artefatos locais)' : 'Desativado'}`,
      `- **Auditoria de Segredos**: ${securityClean ? 'Limpa (0 alertas)' : `${this.securityFindings.length} alerta(s) encontrado(s)`}`,
      '',
      '## Objetivo',
      this.metadata.objective || '_Sem objetivo registrado._',
      '',
      '## Resumo das Etapas',
      '',
    ];

    for (const t of this.tasks) {
      const statusTxt = t.status === 'completed' ? 'Concluída' : t.status;
      summaryLines.push(`### ${t.id} — ${t.title}`);
      summaryLines.push(
        `- Agente: ${t.agent === 'antigravity' ? 'Antigravity' : 'Claude'} (${t.subagent}${t.profileId ? ` · perfil ${t.profileId}` : ''})`,
      );
      summaryLines.push(`- Status: ${statusTxt} (${t.progress}%)`);
      if (t.expectedArtifact) {
        summaryLines.push(
          `- Artefato: \`${t.expectedArtifact}\` (${t.artifactVerification?.exists ? `${t.artifactVerification.sizeBytes} bytes` : 'ausente'})`,
        );
      }
      if (t.approvalNote) {
        summaryLines.push(`- Nota do aprovador: ${t.approvalNote}`);
      }
      summaryLines.push('');
      summaryLines.push('```text');
      summaryLines.push(t.output.slice(0, 1200));
      summaryLines.push('```');
      summaryLines.push('');
    }

    if (!securityClean) {
      summaryLines.push('## Alertas de Segurança Detectados (Mascarados)');
      for (const f of this.securityFindings) {
        summaryLines.push(`- [${f.severity.toUpperCase()}] ${f.label} em \`${f.source}\`: \`${f.maskedPreview}\``);
      }
      summaryLines.push('');
    }

    const summaryContent = summaryLines.join('\n');
    const summaryAbs = path.join(bundleDir, 'RESUMO_EXECUTIVO.md');
    atomicWriteFile(summaryAbs, summaryContent);
    files.unshift({
      relativePath: `deliverables/${bundleId}/RESUMO_EXECUTIVO.md`,
      sizeBytes: Buffer.byteLength(summaryContent, 'utf8'),
      kind: 'summary',
    });

    const bundle: DeliverableBundle = {
      id: bundleId,
      createdAt: nowIso(),
      workflowId: this.metadata.workflowId,
      workflowTitle: titleLabel,
      objective: this.metadata.objective,
      folderPath: `workspace/deliverables/${bundleId}`,
      summaryPath: `deliverables/${bundleId}/RESUMO_EXECUTIVO.md`,
      completedTasks,
      totalTasks,
      draftMode: this.metadata.draftMode !== false,
      securityClean,
      securityFindingsCount: this.securityFindings.length,
      files,
    };

    atomicWriteFile(path.join(bundleDir, 'manifest.json'), JSON.stringify(bundle, null, 2));
    this.loadDeliverablesFromDisk();

    this.addEvent(
      'system',
      'deliverable_packaged',
      `Entrega empacotada em workspace/deliverables/${bundleId}/ (${files.length} arquivos, ${securityClean ? 'auditoria limpa' : `${this.securityFindings.length} alerta(s) de segurança`}).`,
    );
    this.broadcastSync('deliverable_packaged');
    return { bundle, snapshot: this.getSnapshot() };
  }

  public deleteDeliverable(bundleId: string): WorkflowSnapshot {
    const safeId = sanitizeProfileId(bundleId);
    if (!safeId) throw new Error('Identificador de entrega inválido.');
    const targetDir = path.join(DELIVERABLES_DIR, safeId);
    if (!fs.existsSync(targetDir)) {
      throw new Error(`Pacote de entrega "${safeId}" não encontrado.`);
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    this.loadDeliverablesFromDisk();
    this.addEvent('system', 'deliverable_packaged', `Pacote de entrega "${safeId}" removido de workspace/deliverables/.`);
    this.broadcastSync('deliverable_deleted');
    return this.getSnapshot();
  }

  public loadSchedulesFromDisk(trigger: 'initial' | 'watcher'): void {
    if (!fs.existsSync(SCHEDULES_PATH)) {
      atomicWriteFile(SCHEDULES_PATH, '[]\n');
    }
    const raw = fs.readFileSync(SCHEDULES_PATH, 'utf8');
    const hash = sha256(raw);
    if (trigger === 'watcher' && hash === this.lastSelfScheduleHash) {
      return;
    }

    try {
      const parsed = JSON.parse(raw) as ScheduledRoutine[];
      this.schedules = Array.isArray(parsed)
        ? parsed.map((item) => ({
            ...item,
            nextRunAt: item.enabled ? item.nextRunAt || computeNextRunAt(item) : null,
          }))
        : [];
    } catch {
      this.schedules = [];
    }

    if (trigger === 'watcher') {
      this.addEvent(
        'markdown',
        'schedule_updated',
        `Agendador local (workspace/schedules.json) recarregado (${this.schedules.length} rotinas).`,
      );
      this.broadcastSync('schedules_watcher');
    }
  }

  private persistSchedules(): void {
    const serialized = `${JSON.stringify(this.schedules, null, 2)}\n`;
    this.lastSelfScheduleHash = sha256(serialized);
    this.lockManager.withLock('server:save_schedules', () => {
      atomicWriteFile(SCHEDULES_PATH, serialized);
    });
  }

  public saveSchedule(payload: Partial<ScheduledRoutine> & { id?: string }): {
    routine: ScheduledRoutine;
    snapshot: WorkflowSnapshot;
  } {
    const name = String(payload.name || '').trim();
    const objective = String(payload.objective || '').trim();
    if (!name || !objective) {
      throw new Error('Informe nome e objetivo da rotina agendada.');
    }

    const existingIdx = payload.id
      ? this.schedules.findIndex((s) => s.id === payload.id)
      : -1;
    const id =
      existingIdx >= 0
        ? this.schedules[existingIdx].id
        : sanitizeProfileId(payload.id || name) || makeId('rotina');

    const cadence: ScheduleCadence =
      payload.cadence === 'daily' ||
      payload.cadence === 'weekly' ||
      payload.cadence === 'interval_hours' ||
      payload.cadence === 'manual'
        ? payload.cadence
        : 'daily';

    const template: DecomposeBlueprint['template'] =
      payload.template === 'python_pipeline' || payload.template === 'refactor_audit'
        ? payload.template
        : 'fullstack_feature';

    const enabled = Boolean(payload.enabled ?? false);
    const base: ScheduledRoutine = {
      id,
      name,
      objective,
      template,
      cadence,
      timeOfDay: typeof payload.timeOfDay === 'string' && /^\d{2}:\d{2}$/.test(payload.timeOfDay)
        ? payload.timeOfDay
        : '09:00',
      dayOfWeek: Math.max(0, Math.min(6, Number(payload.dayOfWeek ?? 1) || 0)),
      intervalHours: Math.max(1, Math.min(168, Number(payload.intervalHours ?? 6) || 6)),
      enableParallel: Boolean(payload.enableParallel ?? true),
      draftMode: payload.draftMode === false ? false : true,
      enabled,
      lastRunAt: existingIdx >= 0 ? this.schedules[existingIdx].lastRunAt : null,
      nextRunAt: null,
      runCount: existingIdx >= 0 ? this.schedules[existingIdx].runCount : 0,
    };
    base.nextRunAt = computeNextRunAt(base);

    if (existingIdx >= 0) {
      this.schedules[existingIdx] = base;
    } else {
      this.schedules = [base, ...this.schedules];
    }

    this.persistSchedules();
    this.addEvent(
      'system',
      'schedule_updated',
      existingIdx >= 0
        ? `Rotina "${base.name}" atualizada (${base.enabled ? 'ativa' : 'pausada'}).`
        : `Nova rotina local "${base.name}" criada em workspace/schedules.json.`,
    );
    this.broadcastSync('schedule_saved');
    return { routine: base, snapshot: this.getSnapshot() };
  }

  public deleteSchedule(scheduleId: string): WorkflowSnapshot {
    const before = this.schedules.length;
    this.schedules = this.schedules.filter((s) => s.id !== scheduleId);
    if (this.schedules.length === before) {
      throw new Error(`Rotina "${scheduleId}" não encontrada.`);
    }
    this.persistSchedules();
    this.addEvent('system', 'schedule_updated', `Rotina "${scheduleId}" removida de workspace/schedules.json.`);
    this.broadcastSync('schedule_deleted');
    return this.getSnapshot();
  }

  public runScheduleNow(
    scheduleId: string,
    triggerSource: 'manual' | 'scheduler' = 'manual',
  ): WorkflowSnapshot {
    const routine = this.schedules.find((s) => s.id === scheduleId);
    if (!routine) throw new Error(`Rotina "${scheduleId}" não encontrada.`);

    const now = new Date();
    routine.lastRunAt = now.toISOString();
    routine.runCount = (routine.runCount || 0) + 1;
    routine.nextRunAt = computeNextRunAt(routine, now);
    this.persistSchedules();

    this.addEvent(
      'system',
      'schedule_triggered',
      triggerSource === 'scheduler'
        ? `Agendador local disparou automaticamente a rotina "${routine.name}".`
        : `Execução manual disparada para a rotina "${routine.name}".`,
    );

    return this.decomposeRequest({
      objective: routine.objective,
      template: routine.template,
      enableParallel: routine.enableParallel,
      requireApprovalOnArchitecture: true,
      requireApprovalOnImplementation: true,
      requireApprovalOnFinal: true,
      draftMode: routine.draftMode,
    });
  }

  public tickSchedules(): void {
    const hasRunningTask = this.tasks.some((t) => t.status === 'running');
    if (hasRunningTask) return;

    const nowMs = Date.now();
    for (const routine of this.schedules) {
      if (!routine.enabled || !routine.nextRunAt) continue;
      const dueMs = Date.parse(routine.nextRunAt);
      if (Number.isFinite(dueMs) && dueMs <= nowMs) {
        try {
          this.runScheduleNow(routine.id, 'scheduler');
        } catch (err) {
          console.error(`Falha ao disparar rotina agendada ${routine.id}:`, err);
        }
        break;
      }
    }
  }

  public setDraftMode(enabled: boolean): WorkflowSnapshot {
    this.metadata.draftMode = enabled;
    this.addEvent(
      'system',
      'draft_mode_changed',
      enabled
        ? 'Modo Rascunho ativado: agentes locais só produzem rascunhos/artefatos em disco, bloqueando ações externas irreversíveis.'
        : 'Modo Rascunho desativado: agentes locais operam sem restrição de rascunho (mantendo aprovações humanas e scanner de segredos).',
    );
    this.persistAndBroadcast('draft_mode_changed');
    return this.getSnapshot();
  }

  public runSecurityAuditNow(): WorkflowSnapshot {
    this.refreshAllRuntimeChecks();
    this.addEvent(
      'system',
      'security_alert',
      this.securityFindings.length === 0
        ? 'Auditoria de segurança concluída: nenhum segredo ou dado sensível exposto em context.md, workflow.md ou artifacts/.'
        : `Auditoria de segurança encontrou ${this.securityFindings.length} possível(is) dado(s) sensível(is) no workspace.`,
    );
    this.broadcastSync('security_audit');
    return this.getSnapshot();
  }

  public getSnapshot(): WorkflowSnapshot {
    this.refreshAllRuntimeChecks();
    return {
      metadata: this.metadata,
      tasks: this.tasks,
      rawMarkdown: this.rawMarkdown,
      markdownPath: 'workspace/workflow.md',
      fileHash: this.fileHash,
      context: this.contextDoc,
      profiles: this.profiles,
      deliverables: this.deliverables,
      schedules: this.schedules,
      securityFindings: this.securityFindings,
      smokeTest: this.smokeTest,
      events: this.events,
      snapshots: this.snapshots.list(),
      lockStatus: this.lockManager.getStatus(),
      worker: this.workerInfo,
      connectedClients: this.browserSockets.size,
    };
  }

  public registerSocket(ws: ExtendedWs, role: 'browser' | 'python-worker'): void {
    ws.clientRole = role;
    ws.isAlive = true;

    if (role === 'python-worker') {
      this.workerSockets.add(ws);
      this.workerInfo = {
        ...this.workerInfo,
        connected: true,
        connectedCount: this.workerSockets.size,
        lastHeartbeat: nowIso(),
      };
      this.addEvent(
        'python_worker',
        'worker_connected',
        `Orquestrador Python local conectado (${this.workerSockets.size} ativo).`,
      );
      this.broadcastWorkerStatus();
      this.sendJson(ws, { type: 'workflow:init', payload: this.getSnapshot() });
      this.notifyWorkerForActiveTasks(ws);
    } else {
      this.browserSockets.add(ws);
      this.sendJson(ws, { type: 'workflow:init', payload: this.getSnapshot() });
    }
  }

  public unregisterSocket(ws: ExtendedWs): void {
    if (ws.clientRole === 'python-worker') {
      this.workerSockets.delete(ws);
      this.workerInfo = {
        ...this.workerInfo,
        connected: this.workerSockets.size > 0,
        connectedCount: this.workerSockets.size,
      };
      this.addEvent(
        'python_worker',
        'worker_disconnected',
        'Conexão do orquestrador Python local encerrada.',
      );
      this.broadcastWorkerStatus();
    } else {
      this.browserSockets.delete(ws);
    }
  }

  public handleClientMessage(ws: ExtendedWs, msg: ClientWsMessage): void {
    if (msg.type === 'client:ping') {
      ws.isAlive = true;
      return;
    }

    if (msg.type === 'worker:register') {
      this.workerInfo = {
        connected: true,
        connectedCount: this.workerSockets.size,
        lastHeartbeat: nowIso(),
        adapters: {
          antigravity: msg.payload.adapters?.antigravity || this.workerInfo.adapters.antigravity,
          claude: msg.payload.adapters?.claude || this.workerInfo.adapters.claude,
        },
      };
      this.broadcastWorkerStatus();
      return;
    }

    if (msg.type === 'worker:heartbeat') {
      this.workerInfo = {
        ...this.workerInfo,
        lastHeartbeat: nowIso(),
      };
      this.broadcastWorkerStatus();
      return;
    }

    if (msg.type === 'worker:progress') {
      const { taskId, progress, status, output } = msg.payload;
      this.updateTaskProgress(taskId, progress, status, output, 'python_worker');
      return;
    }

    if (msg.type === 'worker:complete') {
      const { taskId, output } = msg.payload;
      this.updateTaskProgress(taskId, 100, 'completed', output, 'python_worker');
      return;
    }

    if (msg.type === 'worker:error') {
      const { taskId, error } = msg.payload;
      this.updateTaskProgress(taskId, undefined, 'error', `Erro no worker local: ${error}`, 'python_worker');
      return;
    }

    if (msg.type === 'worker:smoke_test_result') {
      this.smokeTest = msg.payload;
      this.addEvent(
        'python_worker',
        'smoke_test',
        `Smoke Test local (${msg.payload.status}): ${msg.payload.summary}`,
      );
      this.broadcastToBrowsers({ type: 'smoke_test:update', payload: this.smokeTest });
    }
  }

  public runSmokeTest(preferLocalBridge = false): SmokeTestState {
    const id = makeId('smoke');
    const token = `MAESTRO-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const startedAt = nowIso();
    const usePythonWorker = !preferLocalBridge && this.workerSockets.size > 0;

    fs.mkdirSync(SMOKE_TEST_DIR, { recursive: true });
    if (fs.existsSync(SMOKE_TEST_FILE)) {
      fs.unlinkSync(SMOKE_TEST_FILE);
    }

    if (usePythonWorker) {
      this.smokeTest = {
        id,
        status: 'running',
        mode: 'python_worker',
        startedAt,
        finishedAt: null,
        testFilePath: 'workspace/smoke_test/teste_conexao.md',
        token,
        steps: [
          {
            id: 'step-antigravity',
            agent: 'antigravity',
            label: 'Antigravity cria arquivo teste_conexao.md',
            status: 'running',
            detail: `Disparado para o orquestrador Python local com token ${token}.`,
          },
          {
            id: 'step-claude',
            agent: 'claude',
            label: 'Claude lê o arquivo e registra confirmação',
            status: 'pending',
            detail: 'Aguardando criação do arquivo pelo Antigravity.',
          },
          {
            id: 'step-verify',
            agent: 'system',
            label: 'Verificação em disco e sincronização WebSocket',
            status: 'pending',
            detail: 'Aguardando confirmação das duas IAs locais.',
          },
        ],
        filePreview: '',
        summary: 'Teste enviado ao orchestrator.py conectado no seu computador...',
      };

      const requestPath = path.join(SMOKE_TEST_DIR, 'request.json');
      atomicWriteFile(
        requestPath,
        JSON.stringify({ id, token, testFilePath: 'smoke_test/teste_conexao.md', requestedAt: startedAt }, null, 2),
      );

      for (const worker of this.workerSockets) {
        this.sendJson(worker, {
          type: 'worker:smoke_test_start',
          payload: {
            id,
            token,
            testFilePath: 'smoke_test/teste_conexao.md',
          },
        });
      }

      this.addEvent(
        'python_worker',
        'smoke_test',
        `Smoke Test ${id} disparado para Antigravity e Claude via orchestrator.py local (token ${token}).`,
      );
      this.broadcastToBrowsers({ type: 'smoke_test:update', payload: this.smokeTest });
      return this.smokeTest;
    }

    // Local bridge verification when Python worker is not yet connected
    const t0 = Date.now();
    const step1Content = [
      '# Smoke Test Maestro MD — Handshake Antigravity -> Claude',
      `- Token: ${token}`,
      `- Iniciado em: ${startedAt}`,
      '',
      '## Etapa 1 · Antigravity',
      `Arquivo criado com sucesso sob lock seguro (.workflow.lock). Token registrado: ${token}.`,
      '',
    ].join('\n');

    this.lockManager.withLock('server:smoke_test_step1', () => {
      atomicWriteFile(SMOKE_TEST_FILE, step1Content);
    });
    const d1 = Math.max(1, Date.now() - t0);

    const t1 = Date.now();
    const readBack = fs.readFileSync(SMOKE_TEST_FILE, 'utf8');
    const tokenOk = readBack.includes(token);
    const step2Content = [
      readBack.trimEnd(),
      '',
      '## Etapa 2 · Claude',
      `Leitura concluída (${readBack.length} bytes). Token ${token} ${tokenOk ? 'validado' : 'divergente'}.`,
      'Status do handoff: OK — pronto para executar tarefas reais.',
      '',
    ].join('\n');

    this.lockManager.withLock('server:smoke_test_step2', () => {
      atomicWriteFile(SMOKE_TEST_FILE, step2Content);
    });
    const d2 = Math.max(1, Date.now() - t1);

    const verification = inspectArtifactOnDisk('smoke_test/teste_conexao.md');
    const passed = Boolean(tokenOk && verification?.exists && verification.nonEmpty);
    const finishedAt = nowIso();

    this.smokeTest = {
      id,
      status: passed ? 'passed' : 'failed',
      mode: 'local_bridge',
      startedAt,
      finishedAt,
      testFilePath: 'workspace/smoke_test/teste_conexao.md',
      token,
      steps: [
        {
          id: 'step-antigravity',
          agent: 'antigravity',
          label: 'Antigravity cria arquivo teste_conexao.md',
          status: 'passed',
          detail: `Arquivo criado via ponte local com token ${token}.`,
          durationMs: d1,
        },
        {
          id: 'step-claude',
          agent: 'claude',
          label: 'Claude lê o arquivo e registra confirmação',
          status: tokenOk ? 'passed' : 'failed',
          detail: tokenOk
            ? `Token ${token} lido e confirmado no arquivo compartilhado.`
            : 'Falha ao validar token no arquivo compartilhado.',
          durationMs: d2,
        },
        {
          id: 'step-verify',
          agent: 'system',
          label: 'Verificação em disco e sincronização WebSocket',
          status: passed ? 'passed' : 'failed',
          detail: verification?.exists
            ? `Arquivo real verificado em disco (${verification.sizeBytes} bytes).`
            : 'Arquivo de teste ausente no disco.',
          durationMs: 1,
        },
      ],
      filePreview: step2Content,
      summary: passed
        ? 'Ponte local validada (lock + disco + WebSocket). Conecte o orchestrator.py no seu PC para testar os binários reais do Antigravity e Claude.'
        : 'Falha na verificação do arquivo de teste em disco.',
    };

    this.addEvent(
      'system',
      'smoke_test',
      `Smoke Test da ponte local ${passed ? 'aprovado' : 'falhou'} (${verification?.sizeBytes ?? 0} bytes em workspace/smoke_test/teste_conexao.md).`,
    );
    this.broadcastToBrowsers({ type: 'smoke_test:update', payload: this.smokeTest });
    return this.smokeTest;
  }

  public loadFromDisk(trigger: 'initial' | 'watcher'): void {
    const content = this.lockManager.withLock(`server:read:${trigger}`, () => {
      if (!fs.existsSync(WORKFLOW_MD_PATH)) {
        atomicWriteFile(WORKFLOW_MD_PATH, DEFAULT_SAMPLE_MARKDOWN);
      }
      return fs.readFileSync(WORKFLOW_MD_PATH, 'utf8');
    });

    const hash = sha256(content);
    if (trigger === 'watcher' && (hash === this.fileHash || hash === this.lastSelfWriteHash)) {
      return;
    }

    const prevMap = new Map(this.tasks.map((t) => [t.id, t]));
    const parsed = parseWorkflowMarkdown(content);

    this.metadata = parsed.metadata;
    this.tasks = parsed.tasks.map((t) => this.enrichTaskRuntime(t));
    this.rawMarkdown = content;
    this.fileHash = hash;

    if (trigger === 'watcher') {
      this.addEvent(
        'markdown',
        'file_changed',
        'Alteração externa detectada em workspace/workflow.md — estado sincronizado via WebSocket.',
      );

      let corrected = false;
      for (const t of this.tasks) {
        const prev = prevMap.get(t.id);
        if (
          t.status === 'completed' &&
          t.expectedArtifact &&
          (!t.artifactVerification?.exists || !t.artifactVerification.nonEmpty)
        ) {
          t.status = 'awaiting_approval';
          t.progress = 95;
          corrected = true;
          this.addEvent(
            t.agent,
            'artifact_missing',
            `${t.id} bloqueada: artefato esperado "${t.expectedArtifact}" não existe ou está vazio no disco.`,
            t.id,
          );
        } else if (t.securityAlerts.length > 0 && !t.approved && t.status === 'completed') {
          t.status = 'awaiting_approval';
          t.progress = 100;
          corrected = true;
          this.addEvent(
            t.agent,
            'security_alert',
            `${t.id} retida pelo filtro de segredos: ${t.securityAlerts.length} dado(s) sensível(is) detectado(s) (${t.securityAlerts[0].label}).`,
            t.id,
          );
        } else if (t.pendingConfirmations.length > 0 && t.status === 'completed') {
          t.status = 'awaiting_approval';
          t.progress = 100;
          corrected = true;
          this.addEvent(
            t.agent,
            'confirmation_blocked',
            `${t.id} retida automaticamente: ${t.pendingConfirmations.length} item(ns) [CONFIRMAR] detectado(s).`,
            t.id,
          );
        } else if (prev && prev.status !== 'awaiting_approval' && t.status === 'awaiting_approval') {
          this.addEvent(
            t.agent,
            'approval_requested',
            `${t.id} (${t.title}) concluída e aguardando aprovação humana.`,
            t.id,
          );
        } else if (prev && prev.progress !== t.progress) {
          this.addEvent(
            t.agent,
            'progress_updated',
            `${t.id} atualizada no .md para ${t.progress}% (${t.status}).`,
            t.id,
          );
        }
      }

      if (corrected) {
        this.persistAndBroadcast('runtime_guard_blocked');
        return;
      }

      const dispatched = this.evaluateAutonomousDispatch();
      if (!dispatched) {
        this.broadcastSync('markdown_watcher');
      }
    } else {
      this.addEvent(
        'system',
        'file_changed',
        `Arquivo workspace/workflow.md carregado (${this.tasks.length} tarefas mapeadas).`,
      );
    }
  }

  private persistAndBroadcast(reason: string): void {
    this.lockManager.withLock(`server:${reason}`, () => {
      this.metadata.updatedAt = nowIso();
      const serialized = serializeWorkflowMarkdown(this.metadata, this.tasks);
      const hash = sha256(serialized);
      this.rawMarkdown = serialized;
      this.fileHash = hash;
      this.lastSelfWriteHash = hash;
      atomicWriteFile(WORKFLOW_MD_PATH, serialized);
    });
    this.broadcastSync(reason);
  }

  private captureSnapshot(reason: string, taskId?: string): WorkflowSnapshotVersion {
    const snap = this.snapshots.create(this.rawMarkdown, this.tasks, reason, taskId);
    this.addEvent(
      'markdown',
      'snapshot_created',
      `Snapshot ${snap.id} salvo automaticamente (${reason}).`,
      taskId,
    );
    return snap;
  }

  public createManualSnapshot(label = ''): WorkflowSnapshot {
    const reason = label.trim() || 'Checkpoint manual do usuário';
    this.captureSnapshot(reason);
    this.broadcastSync('snapshot_created');
    return this.getSnapshot();
  }

  public restoreSnapshot(snapshotId: string): WorkflowSnapshot {
    const { version, markdown } = this.snapshots.readContent(snapshotId);

    // Preserve current state before rolling back
    this.captureSnapshot(`Backup automático antes de restaurar ${version.id}`);

    this.lockManager.withLock(`server:restore:${snapshotId}`, () => {
      const parsed = parseWorkflowMarkdown(markdown);
      this.metadata = parsed.metadata;
      this.tasks = parsed.tasks;
      this.rawMarkdown = markdown;
      const hash = sha256(markdown);
      this.fileHash = hash;
      this.lastSelfWriteHash = hash;
      atomicWriteFile(WORKFLOW_MD_PATH, markdown);
    });

    this.addEvent(
      'approver',
      'snapshot_restored',
      `Rollback aplicado: workflow.md restaurado para ${version.id} (${version.reason}).`,
      version.taskId,
    );

    this.broadcastSync('snapshot_restored');
    return this.getSnapshot();
  }

  public saveRawMarkdown(markdown: string): WorkflowSnapshot {
    this.captureSnapshot('Antes de edição manual em workflow.md');

    this.lockManager.withLock('server:editor_save', () => {
      const parsed = parseWorkflowMarkdown(markdown);
      this.metadata = parsed.metadata;
      this.tasks = parsed.tasks;
      this.rawMarkdown = markdown;
      const hash = sha256(markdown);
      this.fileHash = hash;
      this.lastSelfWriteHash = hash;
      atomicWriteFile(WORKFLOW_MD_PATH, markdown);
    });

    this.addEvent(
      'markdown',
      'file_changed',
      'Arquivo workspace/workflow.md salvo diretamente pelo editor sob .workflow.lock.',
    );

    const dispatched = this.evaluateAutonomousDispatch();
    if (!dispatched) {
      this.broadcastSync('markdown_editor_save');
    }
    return this.getSnapshot();
  }

  public evaluateAutonomousDispatch(): boolean {
    if (!this.metadata.autoDispatch) return false;

    const maxParallel = Math.max(1, Math.min(4, this.metadata.maxParallelAgents || 2));
    const taskMap = new Map(this.tasks.map((t) => [t.id, t]));
    const busyAgents = new Set<AgentId>();
    let activeCount = 0;

    for (const task of this.tasks) {
      if (task.status === 'running') {
        busyAgents.add(task.agent);
        activeCount += 1;
      }
    }

    let changed = false;
    const toNotify: TaskItem[] = [];

    for (const task of this.tasks) {
      if (activeCount >= maxParallel) break;
      if (task.status !== 'pending' && task.status !== 'queued') continue;
      if (task.escalated || task.attempts >= (task.maxAttempts || 2)) continue;
      if (busyAgents.has(task.agent)) continue;

      const depsSatisfied = task.dependsOn.every((depId) => {
        const dep = taskMap.get(depId);
        if (!dep) return false;
        if (dep.status !== 'completed') return false;
        if (dep.requiresApproval && !dep.approved) return false;
        if (dep.pendingConfirmations.length > 0 && !dep.approved) return false;
        if (dep.expectedArtifact) {
          const check = inspectArtifactOnDisk(dep.expectedArtifact);
          if (!check?.exists || !check.nonEmpty) return false;
        }
        return true;
      });

      if (!depsSatisfied) continue;

      task.status = 'running';
      task.progress = Math.max(task.progress, 10);
      task.updatedAt = nowIso();
      busyAgents.add(task.agent);
      activeCount += 1;
      toNotify.push(task);
      changed = true;

      const agentLabel = task.agent === 'antigravity' ? 'Antigravity' : 'Claude';
      const parallelSuffix = task.parallelGroup ? ` [paralelo: ${task.parallelGroup}]` : '';
      const profileSuffix = task.profileId ? ` · perfil ${task.profileId}` : '';
      this.addEvent(
        task.agent,
        'task_dispatched',
        `Orquestrador disparou prompt de ${task.id} para ${agentLabel} (${task.subagent}${profileSuffix})${parallelSuffix}.`,
        task.id,
      );
    }

    if (changed) {
      if (toNotify.length > 1) {
        this.addEvent(
          'system',
          'task_dispatched',
          `Execução paralela iniciada: ${toNotify.map((t) => `${t.id} (${t.agent === 'antigravity' ? 'Antigravity' : 'Claude'})`).join(' + ')}.`,
        );
      }
      this.persistAndBroadcast('autonomous_dispatch');
      for (const task of toNotify) {
        this.broadcastWorkerDispatch(task);
      }
    }

    return changed;
  }

  public approveTask(
    taskId: string,
    note = '',
    options?: { saveToContext?: boolean },
  ): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    if (task.expectedArtifact) {
      const check = inspectArtifactOnDisk(task.expectedArtifact);
      if (!check?.exists || !check.nonEmpty) {
        throw new Error(
          `Não é possível aprovar ${task.id}: o artefato esperado "${task.expectedArtifact}" ainda não existe ou está vazio em workspace/.`,
        );
      }
    }

    // Automatically version workflow.md before approving so user can always roll back
    this.captureSnapshot(`Antes de aprovar ${task.id} (${task.title})`, task.id);

    task.approved = true;
    task.escalated = false;
    task.pendingConfirmations = [];
    task.status = 'completed';
    task.progress = 100;
    if (note.trim()) {
      task.approvalNote = note.trim();
      if (options?.saveToContext) {
        this.appendConfirmedFactsToContext(task.id, note.trim());
      }
    }
    task.updatedAt = nowIso();

    this.addEvent(
      'approver',
      'task_approved',
      `Etapa ${task.id} aprovada pelo usuário.${note.trim() ? ` Nota: "${note.trim()}"` : ''}`,
      task.id,
    );

    this.persistAndBroadcast('task_approved');
    this.evaluateAutonomousDispatch();
    return this.getSnapshot();
  }

  public rejectTask(taskId: string, feedback: string): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    this.captureSnapshot(`Antes de solicitar revisão em ${task.id}`, task.id);

    const trimmed = feedback.trim() || 'Revisar entregável conforme requisitos do projeto.';
    const maxAttempts = Math.max(1, task.maxAttempts || 2);
    task.attempts = (task.attempts || 0) + 1;
    task.approved = false;
    task.updatedAt = nowIso();

    if (task.attempts >= maxAttempts) {
      task.escalated = true;
      task.status = 'awaiting_approval';
      task.progress = Math.max(task.progress, 95);
      task.approvalNote = `Escalonamento automático (${task.attempts}/${maxAttempts} tentativas): ${trimmed}`;
      this.addEvent(
        'approver',
        'task_escalated',
        `Limite de retentativas atingido em ${task.id} (${task.attempts}/${maxAttempts}). Disparo autônomo pausado para decisão humana (trocar agente ou resetar contador).`,
        task.id,
      );
      this.persistAndBroadcast('task_escalated');
      return this.getSnapshot();
    }

    task.escalated = false;
    task.status = 'running';
    task.progress = 15;
    task.approvalNote = `Revisão solicitada (tentativa ${task.attempts}/${maxAttempts}): ${trimmed}`;

    this.addEvent(
      'approver',
      'task_rejected',
      `Etapa ${task.id} devolvida para ajustes (${task.agent === 'antigravity' ? 'Antigravity' : 'Claude'} · tentativa ${task.attempts}/${maxAttempts}): "${trimmed}"`,
      task.id,
    );

    this.persistAndBroadcast('task_rejected');
    this.broadcastWorkerDispatch(task);
    return this.getSnapshot();
  }

  public resolveEscalation(
    taskId: string,
    action: 'reset_retry' | 'switch_agent_retry',
    note = '',
  ): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    this.captureSnapshot(`Resolução de escalonamento em ${task.id}`, task.id);

    const prevAgent = task.agent;
    if (action === 'switch_agent_retry') {
      task.agent = task.agent === 'antigravity' ? 'claude' : 'antigravity';
    }

    task.attempts = 0;
    task.escalated = false;
    task.approved = false;
    task.status = 'running';
    task.progress = 10;
    const trimmedNote = note.trim();
    const nextAgentLabel = task.agent === 'antigravity' ? 'Antigravity' : 'Claude';
    const prevAgentLabel = prevAgent === 'antigravity' ? 'Antigravity' : 'Claude';

    if (trimmedNote) {
      task.approvalNote = trimmedNote;
    } else if (action === 'switch_agent_retry') {
      task.approvalNote = `Escalonamento resolvido: redirecionada de ${prevAgentLabel} para ${nextAgentLabel} com contador zerado.`;
    } else {
      task.approvalNote = `Escalonamento resolvido: contador zerado para nova tentativa em ${nextAgentLabel}.`;
    }
    task.updatedAt = nowIso();

    this.addEvent(
      'approver',
      'task_dispatched',
      action === 'switch_agent_retry'
        ? `${task.id} transferida de ${prevAgentLabel} para ${nextAgentLabel} após escalonamento (tentativas zeradas).`
        : `${task.id} liberada após escalonamento com contador zerado (${nextAgentLabel}).`,
      task.id,
    );

    this.persistAndBroadcast('escalation_resolved');
    this.broadcastWorkerDispatch(task);
    return this.getSnapshot();
  }

  public assignTaskProfile(
    taskId: string,
    profileId: string,
    applyDefaults = false,
  ): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    const cleaned = sanitizeProfileId(profileId);
    if (!cleaned) {
      task.profileId = '';
      task.updatedAt = nowIso();
      this.addEvent('system', 'profile_updated', `Perfil de subagente removido da tarefa ${task.id}.`, task.id);
      this.persistAndBroadcast('task_profile_updated');
      return this.getSnapshot();
    }

    const profile = this.profiles.find((p) => p.id === cleaned);
    if (!profile) {
      throw new Error(`Perfil "${cleaned}" não encontrado em workspace/profiles/.`);
    }

    task.profileId = profile.id;
    if (applyDefaults) {
      task.agent = profile.defaultAgent;
      task.subagent = profile.name;
    }
    task.updatedAt = nowIso();

    this.addEvent(
      'system',
      'profile_updated',
      `Perfil "${profile.name}" atribuído à tarefa ${task.id}${applyDefaults ? ` (${profile.defaultAgent === 'antigravity' ? 'Antigravity' : 'Claude'})` : ''}.`,
      task.id,
    );
    this.persistAndBroadcast('task_profile_updated');
    return this.getSnapshot();
  }

  public updateTaskChecklist(
    taskId: string,
    payload: { index?: number; checked?: boolean; checkAll?: boolean },
  ): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);
    if (!task.approvalChecklist || task.approvalChecklist.length === 0) {
      throw new Error(`A tarefa ${task.id} não possui itens no checklist de aprovação.`);
    }

    if (payload.checkAll) {
      const nextVal = payload.checked ?? true;
      task.approvalChecklist = task.approvalChecklist.map((item) => ({
        ...item,
        checked: nextVal,
      }));
    } else if (typeof payload.index === 'number') {
      const idx = Math.floor(payload.index);
      if (idx < 0 || idx >= task.approvalChecklist.length) {
        throw new Error(`Índice de checklist inválido (${idx}) em ${task.id}.`);
      }
      const current = task.approvalChecklist[idx];
      task.approvalChecklist[idx] = {
        ...current,
        checked: typeof payload.checked === 'boolean' ? payload.checked : !current.checked,
      };
    } else {
      throw new Error('Informe index ou checkAll para atualizar o checklist.');
    }

    const doneCount = task.approvalChecklist.filter((i) => i.checked).length;
    task.updatedAt = nowIso();
    this.addEvent(
      'approver',
      'checklist_updated',
      `Checklist de ${task.id} atualizado (${doneCount}/${task.approvalChecklist.length} conferidos).`,
      task.id,
    );
    this.persistAndBroadcast('checklist_updated');
    return this.getSnapshot();
  }

  public setConcurrency(maxParallelAgents: 1 | 2): WorkflowSnapshot {
    const clamped: 1 | 2 = maxParallelAgents === 1 ? 1 : 2;
    this.metadata.maxParallelAgents = clamped;
    this.addEvent(
      'system',
      'concurrency_changed',
      clamped === 2
        ? 'Modo Paralelo (2) ativado: Antigravity e Claude podem executar tarefas independentes simultaneamente.'
        : 'Modo Sequencial (1) ativado: apenas 1 agente local executa por vez para economizar uso do plano.',
    );
    this.persistAndBroadcast('concurrency_changed');
    if (this.metadata.autoDispatch) {
      this.evaluateAutonomousDispatch();
    }
    return this.getSnapshot();
  }

  public dispatchTaskManually(taskId: string): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    task.escalated = false;
    task.status = 'running';
    task.progress = Math.max(task.progress === 100 ? 10 : task.progress, 10);
    task.updatedAt = nowIso();

    this.addEvent(
      task.agent,
      'task_dispatched',
      `Disparo manual de prompt para ${task.id} (${task.agent === 'antigravity' ? 'Antigravity' : 'Claude'}).`,
      task.id,
    );

    this.persistAndBroadcast('manual_dispatch');
    this.broadcastWorkerDispatch(task);
    return this.getSnapshot();
  }

  public updateTaskProgress(
    taskId: string,
    progress?: number,
    status?: TaskItem['status'],
    output?: string,
    source: WorkflowEvent['source'] = 'system',
  ): WorkflowSnapshot {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa ${taskId} não encontrada.`);

    if (typeof progress === 'number' && Number.isFinite(progress)) {
      task.progress = Math.max(0, Math.min(100, Math.round(progress)));
    }
    if (typeof output === 'string' && output.trim()) {
      task.output = output.trim();
    }
    if (status) {
      task.status = status;
    }

    const enriched = this.enrichTaskRuntime(task);
    task.pendingConfirmations = enriched.pendingConfirmations;
    task.securityAlerts = enriched.securityAlerts;
    task.artifactVerification = enriched.artifactVerification;
    const confirmations = task.pendingConfirmations;
    const securityAlerts = task.securityAlerts;

    if (task.status === 'error') {
      const maxAttempts = Math.max(1, task.maxAttempts || 2);
      task.attempts = (task.attempts || 0) + 1;
      if (task.attempts >= maxAttempts) {
        task.escalated = true;
        task.status = 'awaiting_approval';
        task.approvalNote = `Escalonamento automático após ${task.attempts}/${maxAttempts} falhas de execução local.`;
        this.addEvent(
          task.agent,
          'task_escalated',
          `${task.id} atingiu ${task.attempts}/${maxAttempts} falhas locais e foi escalonada para decisão humana.`,
          task.id,
        );
      } else {
        this.addEvent(
          source === 'python_worker' ? task.agent : source,
          'progress_updated',
          `${task.id} falhou localmente (tentativa ${task.attempts}/${maxAttempts}).`,
          task.id,
        );
      }
      task.updatedAt = nowIso();
      this.persistAndBroadcast(task.escalated ? 'task_escalated' : 'task_error');
      return this.getSnapshot();
    }

    if (task.progress >= 100 && task.status !== 'rejected') {
      const missingArtifact =
        Boolean(task.expectedArtifact) &&
        (!task.artifactVerification?.exists || !task.artifactVerification.nonEmpty);

      if (missingArtifact) {
        task.status = 'awaiting_approval';
        task.progress = 95;
        this.addEvent(
          task.agent,
          'artifact_missing',
          `${task.id} bloqueada ao concluir: artefato esperado "${task.expectedArtifact}" ausente ou vazio no disco.`,
          task.id,
        );
      } else if (securityAlerts.length > 0 && !task.approved) {
        task.status = 'awaiting_approval';
        task.progress = 100;
        this.addEvent(
          task.agent,
          'security_alert',
          `${task.id} retida automaticamente pelo filtro de segredos (${securityAlerts.length} alerta(s): ${securityAlerts[0].label}).`,
          task.id,
        );
      } else if (confirmations.length > 0 && !task.approved) {
        task.status = 'awaiting_approval';
        task.progress = 100;
        this.addEvent(
          task.agent,
          'confirmation_blocked',
          `${task.id} retida automaticamente para confirmação humana (${confirmations.length} tag(s) [CONFIRMAR]).`,
          task.id,
        );
      } else if (task.requiresApproval && !task.approved) {
        task.status = 'awaiting_approval';
        this.addEvent(
          task.agent,
          'approval_requested',
          `${task.id} atingiu 100% e entrou na fila de aprovação humana.`,
          task.id,
        );
      } else {
        task.status = 'completed';
        if (task.expectedArtifact && task.artifactVerification?.exists) {
          this.addEvent(
            task.agent,
            'artifact_verified',
            `${task.id} concluída com artefato verificado (${task.expectedArtifact}, ${task.artifactVerification.sizeBytes} bytes).`,
            task.id,
          );
        } else {
          this.addEvent(
            source === 'python_worker' ? task.agent : source,
            'progress_updated',
            `${task.id} concluída (100%).`,
            task.id,
          );
        }
      }
    } else {
      this.addEvent(
        source === 'python_worker' ? task.agent : source,
        'progress_updated',
        `${task.id} atualizada para ${task.progress}% (${task.status}).`,
        task.id,
      );
    }

    task.updatedAt = nowIso();
    this.persistAndBroadcast('task_progress');
    this.evaluateAutonomousDispatch();
    return this.getSnapshot();
  }

  public toggleAutoDispatch(enabled: boolean): WorkflowSnapshot {
    this.metadata.autoDispatch = enabled;
    this.addEvent(
      'system',
      'file_changed',
      enabled
        ? 'Modo autônomo ativado: novos prompts serão disparados automaticamente.'
        : 'Modo autônomo pausado: disparo de próximas etapas aguarda comando manual.',
    );
    this.persistAndBroadcast('toggle_auto');
    if (enabled) {
      this.evaluateAutonomousDispatch();
    }
    return this.getSnapshot();
  }

  public decomposeRequest(blueprint: DecomposeBlueprint): WorkflowSnapshot {
    const objective = blueprint.objective.trim();
    if (!objective) throw new Error('Informe a solicitação para o orquestrador decompor.');

    if (this.rawMarkdown.trim()) {
      this.captureSnapshot('Antes de iniciar nova solicitação');
    }

    const stamp = nowIso();
    const shortTitle = objective.length > 64 ? `${objective.slice(0, 61)}...` : objective;
    const workflowId = `wf-${Date.now().toString(36).slice(-5)}`;
    const parallel = blueprint.enableParallel;

    let tasks: TaskItem[] = [];

    if (blueprint.template === 'python_pipeline') {
      tasks = [
        {
          id: 'T-01',
          title: 'Especificação técnica e contratos de entrada/saída',
          agent: 'antigravity',
          subagent: 'Arquiteto de Sistemas',
          profileId: 'arquiteto-sistemas',
          status: 'running',
          progress: 10,
          requiresApproval: blueprint.requireApprovalOnArchitecture,
          approved: false,
          dependsOn: [],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_arquitetura.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnArchitecture
            ? [
                { text: 'Contratos de entrada e saída estão claros e completos', checked: false },
                { text: 'Nenhum dado foi inventado (dúvidas marcadas com [CONFIRMAR])', checked: false },
                { text: 'Artefato de arquitetura existe no disco', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Analise o objetivo abaixo e defina a arquitetura dos módulos Python, esquemas de entrada/saída e estratégia de tratamento de erros:\n\n${objective}`,
          output: '_Aguardando resposta do Antigravity local..._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-02',
          title: 'Implementação do núcleo de processamento em Python',
          agent: 'claude',
          subagent: 'Engenheiro Python Sênior',
          profileId: 'engenheiro-python',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnImplementation,
          approved: false,
          dependsOn: ['T-01'],
          parallelGroup: parallel ? 'execucao-paralela' : '',
          expectedArtifact: `artifacts/${workflowId}_core.py`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnImplementation
            ? [
                { text: 'Execução 100% local sem chamadas a APIs de nuvem', checked: false },
                { text: 'Tratamento de erros e tipagem conferidos', checked: false },
                { text: 'Código salvo no artefato esperado em disco', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Implemente os módulos Python definidos em T-01 para atender integralmente:\n\n${objective}\n\nInclua tipagem estrita, logs estruturados e execução 100% local.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-03',
          title: 'Suíte de testes pytest e fixtures de validação',
          agent: 'antigravity',
          subagent: 'Engenheiro de QA e Testes',
          profileId: 'qa-testes',
          status: 'pending',
          progress: 0,
          requiresApproval: false,
          approved: false,
          dependsOn: parallel ? ['T-01'] : ['T-02'],
          parallelGroup: parallel ? 'execucao-paralela' : '',
          expectedArtifact: `artifacts/${workflowId}_tests.py`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Crie a suíte pytest e fixtures de dados para validar casos de borda, integridade de saída e desempenho de:\n\n${objective}`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-04',
          title: 'Integração final, auditoria de segurança e guia local',
          agent: 'claude',
          subagent: 'Revisor de Segurança e Qualidade',
          profileId: 'revisor-seguranca',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnFinal,
          approved: false,
          dependsOn: parallel ? ['T-02', 'T-03'] : ['T-03'],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_entrega.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnFinal
            ? [
                { text: 'Sem chaves, segredos ou caminhos indevidos expostos', checked: false },
                { text: 'Guia de execução local reproduzível no PC', checked: false },
                { text: 'Todos os critérios do objetivo foram atendidos', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Integre o código de T-02 com os testes de T-03, execute revisão de segurança e redija o guia de execução local.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
      ];
    } else if (blueprint.template === 'refactor_audit') {
      tasks = [
        {
          id: 'T-01',
          title: 'Mapeamento do código atual e diagnóstico de gargalos',
          agent: 'antigravity',
          subagent: 'Arquiteto de Sistemas',
          profileId: 'arquiteto-sistemas',
          status: 'running',
          progress: 10,
          requiresApproval: blueprint.requireApprovalOnArchitecture,
          approved: false,
          dependsOn: [],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_diagnostico.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnArchitecture
            ? [
                { text: 'Gargalos e riscos de regressão mapeados claramente', checked: false },
                { text: 'Plano incremental não quebra interfaces públicas', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Mapeie os arquivos críticos, dívidas técnicas e riscos de regressão para a refatoração solicitada:\n\n${objective}`,
          output: '_Aguardando resposta do Antigravity local..._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-02',
          title: 'Aplicação incremental da refatoração no núcleo',
          agent: 'claude',
          subagent: 'Engenheiro Python Sênior',
          profileId: 'engenheiro-python',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnImplementation,
          approved: false,
          dependsOn: ['T-01'],
          parallelGroup: parallel ? 'refatoracao-e-testes' : '',
          expectedArtifact: `artifacts/${workflowId}_refatoracao.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnImplementation
            ? [
                { text: 'Compatibilidade de interface preservada', checked: false },
                { text: 'Acoplamento reduzido sem introduzir dependências externas', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Execute a refatoração com base no diagnóstico de T-01 preservando compatibilidade de interface e reduzindo acoplamento.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-03',
          title: 'Testes de caracterização e regressão automatizados',
          agent: 'antigravity',
          subagent: 'Engenheiro de QA e Testes',
          profileId: 'qa-testes',
          status: 'pending',
          progress: 0,
          requiresApproval: false,
          approved: false,
          dependsOn: parallel ? ['T-01'] : ['T-02'],
          parallelGroup: parallel ? 'refatoracao-e-testes' : '',
          expectedArtifact: `artifacts/${workflowId}_regressao.py`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Construa testes de caracterização para garantir comportamento equivalente antes e depois da refatoração.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-04',
          title: 'Revisão final e checklist de liberação',
          agent: 'claude',
          subagent: 'Revisor de Segurança e Qualidade',
          profileId: 'revisor-seguranca',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnFinal,
          approved: false,
          dependsOn: parallel ? ['T-02', 'T-03'] : ['T-03'],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_checklist_final.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnFinal
            ? [
                { text: 'Testes de regressão cobrem os pontos críticos', checked: false },
                { text: 'Relatório final revisado e sem pendências', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Cruze a refatoração de T-02 com os testes de T-03 e produza o relatório final para aprovação humana.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
      ];
    } else {
      tasks = [
        {
          id: 'T-01',
          title: 'Quebra de escopo, arquitetura e contrato entre módulos',
          agent: 'antigravity',
          subagent: 'Arquiteto de Sistemas',
          profileId: 'arquiteto-sistemas',
          status: 'running',
          progress: 10,
          requiresApproval: blueprint.requireApprovalOnArchitecture,
          approved: false,
          dependsOn: [],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_especificacao.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnArchitecture
            ? [
                { text: 'Escopo e contratos entre módulos estão alinhados ao pedido', checked: false },
                { text: 'Critérios de aceite objetivos definidos', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Decomponha tecnicamente a solicitação abaixo definindo módulos, contratos de dados e critérios de aceite:\n\n${objective}`,
          output: '_Aguardando resposta do Antigravity local..._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-02',
          title: 'Implementação da lógica principal e motor de dados',
          agent: 'claude',
          subagent: 'Engenheiro Python Sênior',
          profileId: 'engenheiro-python',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnImplementation,
          approved: false,
          dependsOn: ['T-01'],
          parallelGroup: parallel ? 'construcao-paralela' : '',
          expectedArtifact: `artifacts/${workflowId}_motor.py`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnImplementation
            ? [
                { text: 'Lógica principal segue o contrato aprovado em T-01', checked: false },
                { text: 'Artefato gravado em disco e pronto para integração', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Com base na arquitetura aprovada em T-01, implemente a lógica principal e integrações locais de:\n\n${objective}`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-03',
          title: 'Camada de interface e testes de fluxo ponta a ponta',
          agent: 'antigravity',
          subagent: 'Engenheiro de QA e Testes',
          profileId: 'qa-testes',
          status: 'pending',
          progress: 0,
          requiresApproval: false,
          approved: false,
          dependsOn: parallel ? ['T-01'] : ['T-02'],
          parallelGroup: parallel ? 'construcao-paralela' : '',
          expectedArtifact: `artifacts/${workflowId}_interface_testes.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Construa a interface e os testes de usabilidade conforme os contratos definidos em T-01 para:\n\n${objective}`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
        {
          id: 'T-04',
          title: 'Integração final, revisão cruzada e entrega',
          agent: 'claude',
          subagent: 'Revisor de Segurança e Qualidade',
          profileId: 'revisor-seguranca',
          status: 'pending',
          progress: 0,
          requiresApproval: blueprint.requireApprovalOnFinal,
          approved: false,
          dependsOn: parallel ? ['T-02', 'T-03'] : ['T-03'],
          parallelGroup: '',
          expectedArtifact: `artifacts/${workflowId}_relatorio_final.md`,
          attempts: 0,
          maxAttempts: 2,
          escalated: false,
          approvalChecklist: blueprint.requireApprovalOnFinal
            ? [
                { text: 'Entregáveis de T-02 e T-03 integrados sem conflitos', checked: false },
                { text: 'Resumo executivo completo para entrega final', checked: false },
              ]
            : [],
          pendingConfirmations: [],
          securityAlerts: [],
          artifactVerification: null,
          prompt: `Integre os entregáveis de T-02 e T-03, valide o conjunto completo e gere o resumo executivo para aprovação final.`,
          output: '_Ainda sem saída registrada._',
          approvalNote: '',
          updatedAt: stamp,
        },
      ];
    }

    this.metadata = {
      workflowId,
      title: shortTitle,
      objective,
      orchestrator: 'Orquestrador Python Local',
      autoDispatch: true,
      maxParallelAgents: parallel ? 2 : 1,
      draftMode: blueprint.draftMode ?? this.metadata.draftMode ?? true,
      updatedAt: stamp,
    };
    this.tasks = tasks.map((t) => this.enrichTaskRuntime(t));

    this.addEvent(
      'system',
      'workflow_decomposed',
      `Orquestrador quebrou a solicitação em ${tasks.length} tarefas (${parallel ? 'com paralelismo Antigravity + Claude' : 'sequencial'}).`,
    );

    this.persistAndBroadcast('workflow_decomposed');
    this.captureSnapshot(`Plano inicial de ${workflowId}`);
    if (tasks[0]) {
      this.broadcastWorkerDispatch(tasks[0]);
    }
    return this.getSnapshot();
  }

  public advanceActiveTasksForTest(specificTaskId?: string): WorkflowSnapshot {
    let targets: TaskItem[] = [];

    if (specificTaskId) {
      const found = this.tasks.find((t) => t.id === specificTaskId);
      if (!found) throw new Error(`Tarefa ${specificTaskId} não encontrada.`);
      targets = [found];
    } else {
      targets = this.tasks.filter((t) => t.status === 'running');
      if (targets.length === 0) {
        const nextCandidate = this.tasks.find((t) => t.status === 'pending' || t.status === 'queued');
        if (!nextCandidate) {
          throw new Error('Não há tarefas em execução ou pendentes para avançar.');
        }
        const taskMap = new Map(this.tasks.map((t) => [t.id, t]));
        const blockedBy = nextCandidate.dependsOn.find((depId) => {
          const dep = taskMap.get(depId);
          return !dep || dep.status !== 'completed' || (dep.requiresApproval && !dep.approved);
        });
        if (blockedBy) {
          throw new Error(`A tarefa ${nextCandidate.id} aguarda conclusão/aprovação de ${blockedBy}.`);
        }
        targets = [nextCandidate];
      }
    }

    // Advance all concurrently running parallel tasks in a single locked update
    for (const target of targets) {
      const nextProgress = target.progress < 45 ? 55 : 100;
      const agentLabel = target.agent === 'antigravity' ? 'Antigravity' : 'Claude';
      target.progress = nextProgress;

      if (nextProgress >= 100 && target.expectedArtifact) {
        const artifactAbs = resolveSafeWorkspacePath(target.expectedArtifact);
        if (artifactAbs) {
          fs.mkdirSync(path.dirname(artifactAbs), { recursive: true });
          atomicWriteFile(
            artifactAbs,
            [
              `# Entregável ${target.id} — ${target.title}`,
              `Agente local: ${agentLabel} (${target.subagent})`,
              `Gerado em: ${nowIso()}`,
              '',
              '## Resumo da Entrega',
              `Artefato produzido conforme contexto global (${this.contextDoc.sections.projectName || 'workspace/context.md'}).`,
              '',
              '## Critérios Verificados',
              '- Dependências anteriores validadas.',
              '- Arquivo gravado em disco e verificado pelo orquestrador.',
              '',
            ].join('\n'),
          );
        }
      }

      target.artifactVerification = inspectArtifactOnDisk(target.expectedArtifact);
      target.output =
        nextProgress < 100
          ? `[${agentLabel} · ${target.subagent}] Execução local em andamento (${nextProgress}%): contexto global (context.md) carregado e artefatos em geração paralela segura sob .workflow.lock.`
          : `[${agentLabel} · ${target.subagent}] Entregável de ${target.id} concluído localmente às ${new Date().toLocaleTimeString('pt-BR')}.\n- Contexto global aplicado.\n${target.expectedArtifact ? `- Artefato gravado e verificado em disco: \`${target.expectedArtifact}\` (${target.artifactVerification?.sizeBytes ?? 0} bytes).\n` : ''}- Pronto para ${target.requiresApproval ? 'revisão e aprovação humana' : 'integração com a etapa seguinte'}.`;

      target.pendingConfirmations = target.approved ? [] : extractConfirmationItems(target.output);

      if (nextProgress >= 100) {
        if (target.requiresApproval && !target.approved) {
          target.status = 'awaiting_approval';
          this.addEvent(
            target.agent,
            'approval_requested',
            `${target.id} atingiu 100% e entrou na fila de aprovação humana.`,
            target.id,
          );
        } else {
          target.status = 'completed';
          this.addEvent(
            target.agent,
            target.expectedArtifact ? 'artifact_verified' : 'progress_updated',
            target.expectedArtifact
              ? `${target.id} concluída (100%) por ${agentLabel} com artefato verificado (${target.expectedArtifact}).`
              : `${target.id} concluída (100%) por ${agentLabel}.`,
            target.id,
          );
        }
      } else {
        target.status = 'running';
        this.addEvent(
          target.agent,
          'progress_updated',
          `${target.id} avançou para ${nextProgress}% (${agentLabel}).`,
          target.id,
        );
      }
      target.updatedAt = nowIso();
    }

    this.persistAndBroadcast('test_step_advance');
    this.evaluateAutonomousDispatch();
    return this.getSnapshot();
  }

  public resetSampleWorkflow(): WorkflowSnapshot {
    this.captureSnapshot('Antes de restaurar fluxo de exemplo');
    this.lockManager.withLock('server:reset_sample', () => {
      this.lastSelfWriteHash = '';
      atomicWriteFile(WORKFLOW_MD_PATH, DEFAULT_SAMPLE_MARKDOWN);
      const parsed = parseWorkflowMarkdown(DEFAULT_SAMPLE_MARKDOWN);
      this.metadata = parsed.metadata;
      this.tasks = parsed.tasks;
      this.rawMarkdown = DEFAULT_SAMPLE_MARKDOWN;
      this.fileHash = sha256(DEFAULT_SAMPLE_MARKDOWN);
      this.lastSelfWriteHash = this.fileHash;
    });
    this.addEvent('system', 'file_changed', 'Fluxo restaurado para o modelo inicial com paralelismo em workspace/workflow.md.');
    this.broadcastSync('reset_sample');
    return this.getSnapshot();
  }

  private notifyWorkerForActiveTasks(ws: ExtendedWs): void {
    const taskMap = new Map(this.tasks.map((t) => [t.id, t]));
    for (const task of this.tasks) {
      if (task.status !== 'running' || task.escalated) continue;
      this.sendJson(ws, {
        type: 'worker:dispatch',
        payload: {
          taskId: task.id,
          agent: task.agent,
          subagent: task.subagent,
          profileId: task.profileId,
          profileContent: this.getProfileMarkdown(task.profileId),
          draftMode: this.metadata.draftMode !== false,
          title: task.title,
          prompt: task.prompt,
          parallelGroup: task.parallelGroup,
          expectedArtifact: task.expectedArtifact,
          attempts: task.attempts,
          maxAttempts: task.maxAttempts,
          globalContext: this.contextDoc.rawMarkdown,
          contextFromDependencies: task.dependsOn
            .map((id) => taskMap.get(id))
            .filter((d): d is TaskItem => Boolean(d))
            .map((d) => ({ id: d.id, title: d.title, output: d.output })),
          markdownPath: 'workspace/workflow.md',
        },
      });
    }
  }

  private broadcastWorkerDispatch(task: TaskItem): void {
    const taskMap = new Map(this.tasks.map((t) => [t.id, t]));
    const msg: ServerWsMessage = {
      type: 'worker:dispatch',
      payload: {
        taskId: task.id,
        agent: task.agent,
        subagent: task.subagent,
        profileId: task.profileId,
        profileContent: this.getProfileMarkdown(task.profileId),
        draftMode: this.metadata.draftMode !== false,
        title: task.title,
        prompt: task.prompt,
        parallelGroup: task.parallelGroup,
        expectedArtifact: task.expectedArtifact,
        attempts: task.attempts,
        maxAttempts: task.maxAttempts,
        globalContext: this.contextDoc.rawMarkdown,
        contextFromDependencies: task.dependsOn
          .map((id) => taskMap.get(id))
          .filter((d): d is TaskItem => Boolean(d))
          .map((d) => ({ id: d.id, title: d.title, output: d.output })),
        markdownPath: 'workspace/workflow.md',
      },
    };
    for (const worker of this.workerSockets) {
      this.sendJson(worker, msg);
    }
  }

  private broadcastSync(reason: string): void {
    const msg: ServerWsMessage = {
      type: 'workflow:sync',
      payload: this.getSnapshot(),
      reason,
    };
    this.broadcastToBrowsers(msg);
    for (const worker of this.workerSockets) {
      this.sendJson(worker, msg);
    }
  }

  private broadcastWorkerStatus(): void {
    this.broadcastToBrowsers({
      type: 'worker:status',
      payload: this.workerInfo,
    });
  }

  private broadcastToBrowsers(msg: ServerWsMessage): void {
    for (const client of this.browserSockets) {
      this.sendJson(client, msg);
    }
  }

  private sendJson(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const engine = new WorkflowEngine();

  const watcher = chokidar.watch(
    [WORKFLOW_MD_PATH, CONTEXT_MD_PATH, PROFILES_DIR, ARTIFACTS_DIR, SCHEDULES_PATH],
    {
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 120,
        pollInterval: 40,
      },
    },
  );

  watcher.on('all', (_eventName, changedPath) => {
    try {
      const resolved = path.resolve(changedPath);
      if (resolved === path.resolve(WORKFLOW_MD_PATH)) {
        engine.loadFromDisk('watcher');
      } else if (resolved === path.resolve(CONTEXT_MD_PATH)) {
        engine.loadContextFromDisk('watcher');
      } else if (resolved === path.resolve(SCHEDULES_PATH)) {
        engine.loadSchedulesFromDisk('watcher');
      } else if (resolved.startsWith(path.resolve(PROFILES_DIR))) {
        engine.loadProfilesFromDisk('watcher');
      } else if (resolved.startsWith(path.resolve(ARTIFACTS_DIR))) {
        engine.onArtifactFileChanged();
      }
    } catch (err) {
      console.error('Erro ao reler arquivo monitorado:', err);
    }
  });

  // Lightweight local routine scheduler check every 30s
  const scheduleTimer = setInterval(() => {
    try {
      engine.tickSchedules();
    } catch (err) {
      console.error('Erro no agendador local:', err);
    }
  }, 30_000);
  scheduleTimer.unref?.();

  app.get('/api/workflow', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  app.get('/api/context', (_req, res) => {
    res.json(engine.getSnapshot().context);
  });

  app.put('/api/context', (req, res) => {
    try {
      const markdown = typeof req.body?.markdown === 'string' ? req.body.markdown : undefined;
      const sections = req.body?.sections as GlobalContextSections | undefined;
      res.json(engine.saveGlobalContext({ markdown, sections }));
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao salvar workspace/context.md',
      });
    }
  });

  app.get('/api/artifacts/read', (req, res) => {
    try {
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relPath.trim()) {
        res.status(400).json({ error: 'Informe o parâmetro path do artefato.' });
        return;
      }
      res.json(engine.readArtifactContent(relPath));
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Artefato não encontrado.',
      });
    }
  });

  app.post('/api/smoke-test', (req, res) => {
    try {
      const preferLocalBridge = Boolean(req.body?.preferLocalBridge);
      const result = engine.runSmokeTest(preferLocalBridge);
      res.json({ smokeTest: result, snapshot: engine.getSnapshot() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao executar Smoke Test local.',
      });
    }
  });

  app.put('/api/workflow/markdown', (req, res) => {
    const markdown = typeof req.body?.markdown === 'string' ? req.body.markdown : '';
    if (!markdown.trim()) {
      res.status(400).json({ error: 'O conteúdo Markdown não pode ficar vazio.' });
      return;
    }
    try {
      res.json(engine.saveRawMarkdown(markdown));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar workflow.md' });
    }
  });

  app.post('/api/workflow/decompose', (req, res) => {
    try {
      const blueprint: DecomposeBlueprint = {
        objective: String(req.body?.objective || ''),
        template:
          req.body?.template === 'python_pipeline' || req.body?.template === 'refactor_audit'
            ? req.body.template
            : 'fullstack_feature',
        enableParallel: Boolean(req.body?.enableParallel ?? true),
        requireApprovalOnArchitecture: Boolean(req.body?.requireApprovalOnArchitecture ?? true),
        requireApprovalOnImplementation: Boolean(req.body?.requireApprovalOnImplementation ?? true),
        requireApprovalOnFinal: Boolean(req.body?.requireApprovalOnFinal ?? true),
      };
      res.json(engine.decomposeRequest(blueprint));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao decompor solicitação.' });
    }
  });

  app.get('/api/profiles', (_req, res) => {
    res.json(engine.getSnapshot().profiles);
  });

  app.post('/api/profiles', (req, res) => {
    try {
      res.json(engine.saveProfile(req.body || {}));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar perfil.' });
    }
  });

  app.put('/api/profiles/:id', (req, res) => {
    try {
      res.json(engine.saveProfile({ ...(req.body || {}), id: req.params.id }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar perfil.' });
    }
  });

  app.delete('/api/profiles/:id', (req, res) => {
    try {
      res.json(engine.deleteProfile(req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao remover perfil.' });
    }
  });

  app.post('/api/workflow/toggle-auto', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    res.json(engine.toggleAutoDispatch(enabled));
  });

  app.post('/api/workflow/concurrency', (req, res) => {
    const raw = Number(req.body?.maxParallelAgents);
    const maxParallel: 1 | 2 = raw === 1 ? 1 : 2;
    res.json(engine.setConcurrency(maxParallel));
  });

  app.post('/api/workflow/draft-mode', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    res.json(engine.setDraftMode(enabled));
  });

  app.post('/api/security/audit', (_req, res) => {
    res.json(engine.runSecurityAuditNow());
  });

  app.get('/api/deliverables', (_req, res) => {
    res.json(engine.getSnapshot().deliverables);
  });

  app.post('/api/deliverables/package', (req, res) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      res.json(engine.packageDeliverable(label));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao empacotar entrega.' });
    }
  });

  app.delete('/api/deliverables/:id', (req, res) => {
    try {
      res.json(engine.deleteDeliverable(req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao remover entrega.' });
    }
  });

  app.get('/api/schedules', (_req, res) => {
    res.json(engine.getSnapshot().schedules);
  });

  app.post('/api/schedules', (req, res) => {
    try {
      res.json(engine.saveSchedule(req.body || {}));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar rotina.' });
    }
  });

  app.put('/api/schedules/:id', (req, res) => {
    try {
      res.json(engine.saveSchedule({ ...(req.body || {}), id: req.params.id }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar rotina.' });
    }
  });

  app.delete('/api/schedules/:id', (req, res) => {
    try {
      res.json(engine.deleteSchedule(req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao remover rotina.' });
    }
  });

  app.post('/api/schedules/:id/run', (req, res) => {
    try {
      res.json(engine.runScheduleNow(req.params.id, 'manual'));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao executar rotina.' });
    }
  });

  app.post('/api/workflow/reset-sample', (_req, res) => {
    res.json(engine.resetSampleWorkflow());
  });

  app.post('/api/snapshots', (req, res) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      res.json(engine.createManualSnapshot(label));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar snapshot.' });
    }
  });

  app.post('/api/snapshots/:id/restore', (req, res) => {
    try {
      res.json(engine.restoreSnapshot(req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao restaurar snapshot.' });
    }
  });

  app.post('/api/tasks/:id/approve', (req, res) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : '';
      const saveToContext = Boolean(req.body?.saveToContext);
      res.json(engine.approveTask(req.params.id, note, { saveToContext }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao aprovar etapa.' });
    }
  });

  app.post('/api/tasks/:id/reject', (req, res) => {
    try {
      const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback : '';
      res.json(engine.rejectTask(req.params.id, feedback));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao solicitar revisão.' });
    }
  });

  app.patch('/api/tasks/:id/profile', (req, res) => {
    try {
      const profileId = typeof req.body?.profileId === 'string' ? req.body.profileId : '';
      const applyDefaults = Boolean(req.body?.applyDefaults);
      res.json(engine.assignTaskProfile(req.params.id, profileId, applyDefaults));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atribuir perfil à tarefa.' });
    }
  });

  app.post('/api/tasks/:id/checklist', (req, res) => {
    try {
      const index = typeof req.body?.index === 'number' ? req.body.index : undefined;
      const checked = typeof req.body?.checked === 'boolean' ? req.body.checked : undefined;
      const checkAll = Boolean(req.body?.checkAll);
      res.json(engine.updateTaskChecklist(req.params.id, { index, checked, checkAll }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar checklist.' });
    }
  });

  app.post('/api/tasks/:id/escalate-action', (req, res) => {
    try {
      const action =
        req.body?.action === 'switch_agent_retry' ? 'switch_agent_retry' : 'reset_retry';
      const note = typeof req.body?.note === 'string' ? req.body.note : '';
      res.json(engine.resolveEscalation(req.params.id, action, note));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao resolver escalonamento.' });
    }
  });

  app.post('/api/tasks/:id/dispatch', (req, res) => {
    try {
      res.json(engine.dispatchTaskManually(req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao disparar tarefa.' });
    }
  });

  app.post('/api/tasks/:id/progress', (req, res) => {
    try {
      const progress = typeof req.body?.progress === 'number' ? req.body.progress : undefined;
      const status = typeof req.body?.status === 'string' ? req.body.status : undefined;
      const output = typeof req.body?.output === 'string' ? req.body.output : undefined;
      res.json(engine.updateTaskProgress(req.params.id, progress, status as TaskItem['status'], output, 'system'));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar progresso.' });
    }
  });

  app.post('/api/worker/test-step', (req, res) => {
    try {
      const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId : undefined;
      res.json(engine.advanceActiveTasksForTest(taskId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Não foi possível avançar etapa.' });
    }
  });

  app.get('/api/python-bundle', (_req, res) => {
    const readSafe = (filePath: string) => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '');
    const snap = engine.getSnapshot();
    res.json({
      orchestratorPy: readSafe(path.join(PYTHON_DIR, 'orchestrator.py')),
      agentsConfigJson: readSafe(path.join(PYTHON_DIR, 'agents_config.json')),
      requirementsTxt: readSafe(path.join(PYTHON_DIR, 'requirements.txt')),
      workflowMd: snap.rawMarkdown,
      contextMd: snap.context.rawMarkdown,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        const role = url.searchParams.get('role') === 'python-worker' ? 'python-worker' : 'browser';
        wss.emit('connection', ws, request, role);
      });
    } else if (IS_PROD) {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: ExtendedWs, _req: http.IncomingMessage, role: 'browser' | 'python-worker' = 'browser') => {
    engine.registerSocket(ws, role);

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as ClientWsMessage;
        engine.handleClientMessage(ws, parsed);
      } catch {
        // Ignore malformed payloads safely
      }
    });

    ws.on('close', () => {
      engine.unregisterSocket(ws);
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Maestro MD rodando em http://0.0.0.0:${PORT} (WebSocket /ws, lock .workflow.lock, snapshots ativos)`);
  });
}

startServer().catch((err) => {
  console.error('Erro fatal ao iniciar Maestro MD:', err);
  process.exit(1);
});
