export type AgentId = 'antigravity' | 'claude';

export type TaskStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'rejected'
  | 'error';

export interface ArtifactVerification {
  expectedPath: string;
  exists: boolean;
  nonEmpty: boolean;
  sizeBytes: number;
  updatedAt: string | null;
}

export interface ApprovalChecklistItem {
  text: string;
  checked: boolean;
}

export interface SubagentProfile {
  id: string;
  name: string;
  category: 'engenharia' | 'conteudo' | 'custom';
  defaultAgent: AgentId;
  summary: string;
  work: string;
  avoid: string;
  standardDelivery: string;
  rules: string;
  filePath: string;
  rawMarkdown: string;
  updatedAt: string;
}

export interface SecurityFinding {
  ruleId: string;
  label: string;
  severity: 'high' | 'medium';
  maskedPreview: string;
  source: string;
}

export interface DeliverableFileEntry {
  relativePath: string;
  sizeBytes: number;
  kind: 'summary' | 'workflow' | 'context' | 'artifact';
}

export interface DeliverableBundle {
  id: string;
  createdAt: string;
  workflowId: string;
  workflowTitle: string;
  objective: string;
  folderPath: string;
  summaryPath: string;
  completedTasks: number;
  totalTasks: number;
  draftMode: boolean;
  securityClean: boolean;
  securityFindingsCount: number;
  files: DeliverableFileEntry[];
}

export type ScheduleCadence = 'daily' | 'weekly' | 'interval_hours' | 'manual';

export interface ScheduledRoutine {
  id: string;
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
  lastRunAt: string | null;
  nextRunAt: string | null;
  runCount: number;
}

export interface TaskItem {
  id: string;
  title: string;
  agent: AgentId;
  subagent: string;
  profileId: string;
  status: TaskStatus;
  progress: number;
  requiresApproval: boolean;
  approved: boolean;
  dependsOn: string[];
  parallelGroup: string;
  expectedArtifact: string;
  attempts: number;
  maxAttempts: number;
  escalated: boolean;
  approvalChecklist: ApprovalChecklistItem[];
  pendingConfirmations: string[];
  securityAlerts: SecurityFinding[];
  artifactVerification: ArtifactVerification | null;
  prompt: string;
  output: string;
  approvalNote: string;
  updatedAt: string;
}

export interface WorkflowMetadata {
  workflowId: string;
  title: string;
  objective: string;
  orchestrator: string;
  autoDispatch: boolean;
  maxParallelAgents: number;
  draftMode: boolean;
  updatedAt: string;
}

export interface GlobalContextSections {
  projectName: string;
  objective: string;
  stackAndEnvironment: string;
  rulesAndConventions: string;
  forbiddenActions: string;
  confirmedFacts: string;
}

export interface GlobalContextDoc {
  filePath: string;
  rawMarkdown: string;
  hash: string;
  updatedAt: string;
  sections: GlobalContextSections;
}

export interface SmokeTestStep {
  id: string;
  agent: AgentId | 'system';
  label: string;
  status: 'pending' | 'running' | 'passed' | 'failed';
  detail: string;
  durationMs?: number;
}

export interface SmokeTestState {
  id: string | null;
  status: 'idle' | 'running' | 'passed' | 'failed';
  mode: 'python_worker' | 'local_bridge';
  startedAt: string | null;
  finishedAt: string | null;
  testFilePath: string;
  token: string;
  steps: SmokeTestStep[];
  filePreview: string;
  summary: string;
}

export interface WorkflowEvent {
  id: string;
  timestamp: string;
  source: 'system' | 'markdown' | 'antigravity' | 'claude' | 'approver' | 'python_worker';
  type:
    | 'file_changed'
    | 'context_updated'
    | 'profile_updated'
    | 'checklist_updated'
    | 'task_escalated'
    | 'concurrency_changed'
    | 'draft_mode_changed'
    | 'security_alert'
    | 'deliverable_packaged'
    | 'schedule_updated'
    | 'schedule_triggered'
    | 'task_dispatched'
    | 'progress_updated'
    | 'approval_requested'
    | 'confirmation_blocked'
    | 'artifact_missing'
    | 'artifact_verified'
    | 'smoke_test'
    | 'task_approved'
    | 'task_rejected'
    | 'workflow_decomposed'
    | 'snapshot_created'
    | 'snapshot_restored'
    | 'lock_contention'
    | 'worker_connected'
    | 'worker_disconnected';
  taskId?: string;
  message: string;
}

export interface WorkflowSnapshotVersion {
  id: string;
  createdAt: string;
  reason: string;
  taskId?: string;
  hash: string;
  completedCount: number;
  totalCount: number;
  filePath: string;
}

export interface FileLockStatus {
  locked: boolean;
  owner: string | null;
  acquiredAt: string | null;
  lockPath: string;
  acquisitions: number;
  contentions: number;
}

export interface WorkerConnectionInfo {
  connected: boolean;
  connectedCount: number;
  lastHeartbeat: string | null;
  adapters: {
    antigravity: string;
    claude: string;
  };
}

export interface WorkflowSnapshot {
  metadata: WorkflowMetadata;
  tasks: TaskItem[];
  rawMarkdown: string;
  markdownPath: string;
  fileHash: string;
  context: GlobalContextDoc;
  profiles: SubagentProfile[];
  deliverables: DeliverableBundle[];
  schedules: ScheduledRoutine[];
  securityFindings: SecurityFinding[];
  smokeTest: SmokeTestState;
  events: WorkflowEvent[];
  snapshots: WorkflowSnapshotVersion[];
  lockStatus: FileLockStatus;
  worker: WorkerConnectionInfo;
  connectedClients: number;
}

export interface DecomposeBlueprint {
  objective: string;
  template: 'fullstack_feature' | 'python_pipeline' | 'refactor_audit';
  enableParallel: boolean;
  requireApprovalOnArchitecture: boolean;
  requireApprovalOnImplementation: boolean;
  requireApprovalOnFinal: boolean;
  draftMode?: boolean;
}

export type ServerWsMessage =
  | { type: 'workflow:init'; payload: WorkflowSnapshot }
  | { type: 'workflow:sync'; payload: WorkflowSnapshot; reason?: string }
  | {
      type: 'worker:dispatch';
      payload: {
        taskId: string;
        agent: AgentId;
        subagent: string;
        profileId: string;
        profileContent: string;
        draftMode: boolean;
        title: string;
        prompt: string;
        parallelGroup: string;
        expectedArtifact: string;
        attempts: number;
        maxAttempts: number;
        globalContext: string;
        contextFromDependencies: Array<{ id: string; title: string; output: string }>;
        markdownPath: string;
      };
    }
  | {
      type: 'worker:smoke_test_start';
      payload: {
        id: string;
        token: string;
        testFilePath: string;
      };
    }
  | { type: 'smoke_test:update'; payload: SmokeTestState }
  | { type: 'event:new'; payload: WorkflowEvent }
  | { type: 'worker:status'; payload: WorkerConnectionInfo };

export type ClientWsMessage =
  | { type: 'client:ping' }
  | { type: 'worker:register'; payload: { adapters?: { antigravity?: string; claude?: string } } }
  | { type: 'worker:heartbeat' }
  | {
      type: 'worker:progress';
      payload: {
        taskId: string;
        progress: number;
        status?: TaskStatus;
        output?: string;
        agent?: AgentId;
      };
    }
  | {
      type: 'worker:complete';
      payload: {
        taskId: string;
        output: string;
        agent?: AgentId;
      };
    }
  | {
      type: 'worker:error';
      payload: {
        taskId: string;
        error: string;
        agent?: AgentId;
      };
    }
  | {
      type: 'worker:smoke_test_result';
      payload: SmokeTestState;
    };
