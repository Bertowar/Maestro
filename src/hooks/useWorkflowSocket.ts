import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AgentId,
  DecomposeBlueprint,
  GlobalContextSections,
  ScheduledRoutine,
  ServerWsMessage,
  SubagentProfile,
  TaskStatus,
  WorkflowSnapshot,
} from '../shared/workflowTypes.ts';

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting';

export function useWorkflowSocket() {
  const [snapshot, setSnapshot] = useState<WorkflowSnapshot | null>(null);
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const fetchInitialSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/workflow');
      if (!res.ok) throw new Error('Falha ao carregar estado inicial do workflow.');
      const data = (await res.json()) as WorkflowSnapshot;
      if (mountedRef.current) {
        setSnapshot(data);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Erro ao carregar workflow.');
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void fetchInitialSnapshot();

    let attempt = 0;

    const connect = () => {
      if (!mountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?role=browser`;

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!mountedRef.current) return;
          attempt = 0;
          setWsState('connected');
          setErrorMessage(null);
        };

        ws.onmessage = (event) => {
          if (!mountedRef.current) return;
          try {
            const msg = JSON.parse(event.data as string) as ServerWsMessage;
            if (msg.type === 'workflow:init' || msg.type === 'workflow:sync') {
              setSnapshot(msg.payload);
            } else if (msg.type === 'worker:status') {
              setSnapshot((prev) => (prev ? { ...prev, worker: msg.payload } : prev));
            } else if (msg.type === 'smoke_test:update') {
              setSnapshot((prev) => (prev ? { ...prev, smokeTest: msg.payload } : prev));
            } else if (msg.type === 'event:new') {
              setSnapshot((prev) => {
                if (!prev) return prev;
                if (prev.events.some((e) => e.id === msg.payload.id)) return prev;
                return {
                  ...prev,
                  events: [msg.payload, ...prev.events].slice(0, 120),
                };
              });
            }
          } catch {
            // Ignore non-JSON frame
          }
        };

        ws.onclose = () => {
          if (!mountedRef.current) return;
          setWsState('reconnecting');
          attempt += 1;
          const delay = Math.min(8000, 1000 * attempt);
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        setWsState('reconnecting');
      }
    };

    connect();

    const pingInterval = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'client:ping' }));
      }
    }, 20000);

    return () => {
      mountedRef.current = false;
      window.clearInterval(pingInterval);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [fetchInitialSnapshot]);

  const callApi = useCallback(
    async (actionKey: string, url: string, options?: RequestInit): Promise<boolean> => {
      setBusyAction(actionKey);
      setErrorMessage(null);
      try {
        const res = await fetch(url, {
          headers: { 'Content-Type': 'application/json' },
          ...options,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Operação não pôde ser concluída.');
        }
        if (mountedRef.current) {
          if (data?.snapshot?.tasks) {
            setSnapshot(data.snapshot as WorkflowSnapshot);
          } else if (data?.tasks) {
            setSnapshot(data as WorkflowSnapshot);
          }
        }
        return true;
      } catch (err) {
        if (mountedRef.current) {
          setErrorMessage(err instanceof Error ? err.message : 'Erro na requisição.');
        }
        return false;
      } finally {
        if (mountedRef.current) {
          setBusyAction(null);
        }
      }
    },
    [],
  );

  const approveTask = useCallback(
    (taskId: string, note = '', saveToContext = false) =>
      callApi(`approve:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ note, saveToContext }),
      }),
    [callApi],
  );

  const rejectTask = useCallback(
    (taskId: string, feedback: string) =>
      callApi(`reject:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ feedback }),
      }),
    [callApi],
  );

  const dispatchTask = useCallback(
    (taskId: string) =>
      callApi(`dispatch:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/dispatch`, {
        method: 'POST',
      }),
    [callApi],
  );

  const updateTaskProgress = useCallback(
    (taskId: string, progress: number, status?: TaskStatus, output?: string) =>
      callApi(`progress:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/progress`, {
        method: 'POST',
        body: JSON.stringify({ progress, status, output }),
      }),
    [callApi],
  );

  const saveMarkdown = useCallback(
    (markdown: string) =>
      callApi('save_md', '/api/workflow/markdown', {
        method: 'PUT',
        body: JSON.stringify({ markdown }),
      }),
    [callApi],
  );

  const saveContext = useCallback(
    (payload: { markdown?: string; sections?: GlobalContextSections }) =>
      callApi('save_context', '/api/context', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    [callApi],
  );

  const runSmokeTest = useCallback(
    (preferLocalBridge = false) =>
      callApi('smoke_test', '/api/smoke-test', {
        method: 'POST',
        body: JSON.stringify({ preferLocalBridge }),
      }),
    [callApi],
  );

  const decomposeRequest = useCallback(
    (blueprint: DecomposeBlueprint) =>
      callApi('decompose', '/api/workflow/decompose', {
        method: 'POST',
        body: JSON.stringify(blueprint),
      }),
    [callApi],
  );

  const toggleAutoDispatch = useCallback(
    (enabled: boolean) =>
      callApi('toggle_auto', '/api/workflow/toggle-auto', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      }),
    [callApi],
  );

  const advanceTestStep = useCallback(
    (taskId?: string) =>
      callApi('test_step', '/api/worker/test-step', {
        method: 'POST',
        body: JSON.stringify(taskId ? { taskId } : {}),
      }),
    [callApi],
  );

  const createSnapshot = useCallback(
    (label = '') =>
      callApi('create_snapshot', '/api/snapshots', {
        method: 'POST',
        body: JSON.stringify({ label }),
      }),
    [callApi],
  );

  const restoreSnapshot = useCallback(
    (snapshotId: string) =>
      callApi(`restore:${snapshotId}`, `/api/snapshots/${encodeURIComponent(snapshotId)}/restore`, {
        method: 'POST',
      }),
    [callApi],
  );

  const createProfile = useCallback(
    (payload: {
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
    }) =>
      callApi('create_profile', '/api/profiles', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    [callApi],
  );

  const updateProfile = useCallback(
    (
      profileId: string,
      payload: {
        name?: string;
        category?: SubagentProfile['category'];
        defaultAgent?: AgentId;
        summary?: string;
        work?: string;
        avoid?: string;
        standardDelivery?: string;
        rules?: string;
        rawMarkdown?: string;
      },
    ) =>
      callApi(`save_profile:${profileId}`, `/api/profiles/${encodeURIComponent(profileId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    [callApi],
  );

  const deleteProfile = useCallback(
    (profileId: string) =>
      callApi(`delete_profile:${profileId}`, `/api/profiles/${encodeURIComponent(profileId)}`, {
        method: 'DELETE',
      }),
    [callApi],
  );

  const assignTaskProfile = useCallback(
    (taskId: string, profileId: string, applyDefaults = false) =>
      callApi(`profile:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({ profileId, applyDefaults }),
      }),
    [callApi],
  );

  const toggleChecklistItem = useCallback(
    (taskId: string, index: number, checked: boolean) =>
      callApi(`checklist:${taskId}:${index}`, `/api/tasks/${encodeURIComponent(taskId)}/checklist`, {
        method: 'POST',
        body: JSON.stringify({ index, checked }),
      }),
    [callApi],
  );

  const checkAllChecklist = useCallback(
    (taskId: string, checked = true) =>
      callApi(`checklist:${taskId}:all`, `/api/tasks/${encodeURIComponent(taskId)}/checklist`, {
        method: 'POST',
        body: JSON.stringify({ checkAll: true, checked }),
      }),
    [callApi],
  );

  const setConcurrency = useCallback(
    (maxParallelAgents: 1 | 2) =>
      callApi('set_concurrency', '/api/workflow/concurrency', {
        method: 'POST',
        body: JSON.stringify({ maxParallelAgents }),
      }),
    [callApi],
  );

  const resolveEscalation = useCallback(
    (taskId: string, action: 'reset_retry' | 'switch_agent_retry', note = '') =>
      callApi(`escalate:${taskId}`, `/api/tasks/${encodeURIComponent(taskId)}/escalate-action`, {
        method: 'POST',
        body: JSON.stringify({ action, note }),
      }),
    [callApi],
  );

  const setDraftMode = useCallback(
    (enabled: boolean) =>
      callApi('set_draft_mode', '/api/workflow/draft-mode', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      }),
    [callApi],
  );

  const runSecurityAudit = useCallback(
    () =>
      callApi('security_audit', '/api/security/audit', {
        method: 'POST',
      }),
    [callApi],
  );

  const packageDeliverable = useCallback(
    (label = '') =>
      callApi('package_deliverable', '/api/deliverables/package', {
        method: 'POST',
        body: JSON.stringify({ label }),
      }),
    [callApi],
  );

  const deleteDeliverable = useCallback(
    (bundleId: string) =>
      callApi(`delete_deliverable:${bundleId}`, `/api/deliverables/${encodeURIComponent(bundleId)}`, {
        method: 'DELETE',
      }),
    [callApi],
  );

  const createSchedule = useCallback(
    (payload: Partial<ScheduledRoutine>) =>
      callApi('create_schedule', '/api/schedules', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    [callApi],
  );

  const updateSchedule = useCallback(
    (scheduleId: string, payload: Partial<ScheduledRoutine>) =>
      callApi(`update_schedule:${scheduleId}`, `/api/schedules/${encodeURIComponent(scheduleId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    [callApi],
  );

  const deleteSchedule = useCallback(
    (scheduleId: string) =>
      callApi(`delete_schedule:${scheduleId}`, `/api/schedules/${encodeURIComponent(scheduleId)}`, {
        method: 'DELETE',
      }),
    [callApi],
  );

  const runScheduleNow = useCallback(
    (scheduleId: string) =>
      callApi(`run_schedule:${scheduleId}`, `/api/schedules/${encodeURIComponent(scheduleId)}/run`, {
        method: 'POST',
      }),
    [callApi],
  );

  const resetSample = useCallback(
    () =>
      callApi('reset_sample', '/api/workflow/reset-sample', {
        method: 'POST',
      }),
    [callApi],
  );

  return {
    snapshot,
    wsState,
    errorMessage,
    clearError: () => setErrorMessage(null),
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
  };
}
