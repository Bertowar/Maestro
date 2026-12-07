import type {
  AgentId,
  ApprovalChecklistItem,
  GlobalContextSections,
  SubagentProfile,
  TaskItem,
  TaskStatus,
  WorkflowMetadata,
} from './workflowTypes.ts';

const VALID_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'pending',
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'rejected',
  'error',
]);

const CONFIRMATION_TAG_REGEX =
  /\[CONFIRMAR(?:\s+COM\s+O\s+(?:USU[ÁA]RIO|DONO))?(?:\s*[:\-–—]\s*([^\]]+))?\]/gi;

export function extractConfirmationItems(text: string): string[] {
  if (!text) return [];
  const items: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  CONFIRMATION_TAG_REGEX.lastIndex = 0;

  while ((match = CONFIRMATION_TAG_REGEX.exec(text)) !== null) {
    const detail = (match[1] || '').trim();
    const label = detail || 'Informação pendente marcada com [CONFIRMAR] pela IA local.';
    const key = label.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      items.push(label);
    }
  }
  return items;
}

function normalizeAgent(value: string): AgentId {
  const lower = value.trim().toLowerCase();
  if (lower.includes('claude')) return 'claude';
  return 'antigravity';
}

function normalizeStatus(value: string, checked: boolean): TaskStatus {
  const lower = value.trim().toLowerCase() as TaskStatus;
  if (VALID_STATUSES.has(lower)) {
    if (checked && (lower === 'pending' || lower === 'queued' || lower === 'running')) {
      return 'completed';
    }
    return lower;
  }
  return checked ? 'completed' : 'pending';
}

function parseBool(value: string, fallback = false): boolean {
  const lower = value.trim().toLowerCase();
  if (lower === 'true' || lower === 'sim' || lower === 'yes' || lower === '1') return true;
  if (lower === 'false' || lower === 'não' || lower === 'nao' || lower === 'no' || lower === '0') {
    return false;
  }
  return fallback;
}

function parseIntClamped(value: string, fallback: number, min: number, max: number): number {
  const numeric = Number.parseInt(value.replace(/[^0-9-]/g, ''), 10);
  if (Number.isFinite(numeric)) {
    return Math.max(min, Math.min(max, numeric));
  }
  return fallback;
}

function parseProgress(value: string, status: TaskStatus): number {
  const numeric = Number.parseInt(value.replace(/[^0-9-]/g, ''), 10);
  if (Number.isFinite(numeric)) {
    return Math.max(0, Math.min(100, numeric));
  }
  if (status === 'completed' || status === 'awaiting_approval') return 100;
  return 0;
}

function parseChecklistSection(content: string): ApprovalChecklistItem[] {
  const items: ApprovalChecklistItem[] = [];
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const checkboxMatch = trimmed.match(/^-\s*\[( |x|X)\]\s*(.+)$/);
    if (checkboxMatch) {
      items.push({
        checked: checkboxMatch[1].toLowerCase() === 'x',
        text: checkboxMatch[2].trim(),
      });
      continue;
    }
    const bulletMatch = trimmed.match(/^-\s+(.+)$/);
    if (bulletMatch) {
      items.push({
        checked: false,
        text: bulletMatch[1].trim(),
      });
    }
  }
  return items;
}

export function parseWorkflowMarkdown(markdown: string): {
  metadata: WorkflowMetadata;
  tasks: TaskItem[];
} {
  const normalized = markdown.replace(/\r\n/g, '\n');

  const metadata: WorkflowMetadata = {
    workflowId: 'wf-default',
    title: 'Fluxo de Orquestração Local',
    objective: 'Coordenação autônoma entre Antigravity e Claude via arquivo Markdown.',
    orchestrator: 'Orquestrador Python Local',
    autoDispatch: true,
    maxParallelAgents: 2,
    draftMode: true,
    updatedAt: new Date().toISOString(),
  };

  let body = normalized;
  const frontmatterMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (frontmatterMatch) {
    const fmLines = frontmatterMatch[1].split('\n');
    for (const line of fmLines) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      if (key === 'workflow_id') metadata.workflowId = val || metadata.workflowId;
      else if (key === 'title') metadata.title = val || metadata.title;
      else if (key === 'objective') metadata.objective = val || metadata.objective;
      else if (key === 'orchestrator') metadata.orchestrator = val || metadata.orchestrator;
      else if (key === 'auto_dispatch') metadata.autoDispatch = parseBool(val, true);
      else if (key === 'draft_mode') metadata.draftMode = parseBool(val, true);
      else if (key === 'max_parallel_agents') {
        const parsed = Number.parseInt(val, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 4) {
          metadata.maxParallelAgents = parsed;
        }
      } else if (key === 'updated_at') metadata.updatedAt = val || metadata.updatedAt;
    }
    body = normalized.slice(frontmatterMatch[0].length);
  }

  const tasks: TaskItem[] = [];
  const taskHeadingRegex = /^## \[( |x|X)\] ([A-Za-z0-9_-]+)\s*\|\s*(.+)$/gm;
  const matches = Array.from(body.matchAll(taskHeadingRegex));

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const startIndex = match.index ?? 0;
    const endIndex = i + 1 < matches.length ? (matches[i + 1].index ?? body.length) : body.length;
    const block = body.slice(startIndex + match[0].length, endIndex).trim();

    const checked = match[1].toLowerCase() === 'x';
    const id = match[2].trim();
    const title = match[3].trim();

    const cleanBlock = block.replace(/\n---\s*$/, '').trim();
    const sectionParts = cleanBlock.split(/^### /m);
    const metaLines = (sectionParts[0] || '').split('\n');

    let agent: AgentId = 'antigravity';
    let subagent = 'Subagente Geral';
    let profileId = '';
    let rawStatus = checked ? 'completed' : 'pending';
    let rawProgress = checked ? '100' : '0';
    let requiresApproval = false;
    let approved = false;
    let dependsOn: string[] = [];
    let parallelGroup = '';
    let expectedArtifact = '';
    let attempts = 0;
    let maxAttempts = 2;
    let escalated = false;
    let updatedAt = metadata.updatedAt;

    for (const line of metaLines) {
      const metaMatch = line.match(/^\s*-\s*([a-zA-Z0-9_]+)\s*:\s*(.*)$/);
      if (!metaMatch) continue;
      const key = metaMatch[1].trim().toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'agent') agent = normalizeAgent(val);
      else if (key === 'subagent') subagent = val || subagent;
      else if (key === 'profile') {
        profileId = val.toLowerCase() === 'none' || val === '-' ? '' : val;
      } else if (key === 'status') rawStatus = val;
      else if (key === 'progress') rawProgress = val;
      else if (key === 'requires_approval') requiresApproval = parseBool(val, false);
      else if (key === 'approved') approved = parseBool(val, false);
      else if (key === 'attempts') attempts = parseIntClamped(val, 0, 0, 20);
      else if (key === 'max_attempts') maxAttempts = parseIntClamped(val, 2, 1, 10);
      else if (key === 'escalated') escalated = parseBool(val, false);
      else if (key === 'parallel_group') {
        parallelGroup = val.toLowerCase() === 'none' || val === '-' ? '' : val;
      } else if (key === 'expected_artifact') {
        expectedArtifact = val.toLowerCase() === 'none' || val === '-' ? '' : val;
      } else if (key === 'depends_on') {
        if (!val || val.toLowerCase() === 'none' || val === '-') {
          dependsOn = [];
        } else {
          dependsOn = val
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean);
        }
      } else if (key === 'updated_at') {
        updatedAt = val || updatedAt;
      }
    }

    let prompt = '';
    let output = '';
    let approvalNote = '';
    let approvalChecklist: ApprovalChecklistItem[] = [];

    for (let s = 1; s < sectionParts.length; s++) {
      const sec = sectionParts[s];
      const nlIdx = sec.indexOf('\n');
      const secTitle = (nlIdx === -1 ? sec : sec.slice(0, nlIdx)).trim().toLowerCase();
      const secContent = (nlIdx === -1 ? '' : sec.slice(nlIdx + 1)).trim();
      if (secTitle === 'prompt') prompt = secContent;
      else if (secTitle === 'output' || secTitle === 'resultado') output = secContent;
      else if (
        secTitle === 'approval checklist' ||
        secTitle === 'checklist de aprovação' ||
        secTitle === 'checklist de aprovacao'
      ) {
        approvalChecklist = parseChecklistSection(secContent);
      } else if (
        secTitle === 'approval note' ||
        secTitle === 'nota de aprovação' ||
        secTitle === 'nota de aprovacao'
      ) {
        approvalNote = secContent;
      }
    }

    let status = normalizeStatus(rawStatus, checked);
    let progress = parseProgress(rawProgress, status);
    const pendingConfirmations = approved ? [] : extractConfirmationItems(output);

    if (
      (status === 'completed' || (checked && progress >= 100)) &&
      ((requiresApproval && !approved) || pendingConfirmations.length > 0)
    ) {
      status = 'awaiting_approval';
      progress = 100;
    }

    tasks.push({
      id,
      title,
      agent,
      subagent,
      profileId,
      status,
      progress,
      requiresApproval,
      approved,
      dependsOn,
      parallelGroup,
      expectedArtifact,
      attempts,
      maxAttempts,
      escalated,
      approvalChecklist,
      pendingConfirmations,
      securityAlerts: [],
      artifactVerification: null,
      prompt,
      output,
      approvalNote,
      updatedAt,
    });
  }

  return { metadata, tasks };
}

export function serializeWorkflowMarkdown(
  metadata: WorkflowMetadata,
  tasks: TaskItem[],
): string {
  const lines: string[] = [
    '---',
    `workflow_id: ${metadata.workflowId}`,
    `title: ${metadata.title}`,
    `objective: ${metadata.objective}`,
    `orchestrator: ${metadata.orchestrator}`,
    `auto_dispatch: ${metadata.autoDispatch ? 'true' : 'false'}`,
    `max_parallel_agents: ${metadata.maxParallelAgents || 2}`,
    `draft_mode: ${metadata.draftMode === false ? 'false' : 'true'}`,
    `updated_at: ${metadata.updatedAt}`,
    '---',
    '',
    '# Fluxo de Tarefas',
    '',
  ];

  tasks.forEach((task, index) => {
    const check = task.status === 'completed' ? 'x' : ' ';
    const deps = task.dependsOn.length > 0 ? task.dependsOn.join(', ') : 'none';
    lines.push(`## [${check}] ${task.id} | ${task.title}`);
    lines.push(`- agent: ${task.agent}`);
    lines.push(`- subagent: ${task.subagent}`);
    if (task.profileId) {
      lines.push(`- profile: ${task.profileId}`);
    }
    lines.push(`- status: ${task.status}`);
    lines.push(`- progress: ${Math.round(task.progress)}`);
    lines.push(`- requires_approval: ${task.requiresApproval ? 'true' : 'false'}`);
    lines.push(`- approved: ${task.approved ? 'true' : 'false'}`);
    lines.push(`- attempts: ${task.attempts ?? 0}`);
    lines.push(`- max_attempts: ${task.maxAttempts ?? 2}`);
    if (task.escalated) {
      lines.push('- escalated: true');
    }
    lines.push(`- depends_on: ${deps}`);
    if (task.parallelGroup) {
      lines.push(`- parallel_group: ${task.parallelGroup}`);
    }
    if (task.expectedArtifact) {
      lines.push(`- expected_artifact: ${task.expectedArtifact}`);
    }
    lines.push(`- updated_at: ${task.updatedAt}`);
    lines.push('');
    lines.push('### Prompt');
    lines.push(task.prompt.trim() || 'Aguardando definição do prompt pelo orquestrador.');
    lines.push('');
    lines.push('### Output');
    lines.push(task.output.trim() || '_Ainda sem saída registrada._');
    if (task.approvalChecklist && task.approvalChecklist.length > 0) {
      lines.push('');
      lines.push('### Checklist de Aprovação');
      for (const item of task.approvalChecklist) {
        lines.push(`- [${item.checked ? 'x' : ' '}] ${item.text}`);
      }
    }
    if (task.approvalNote.trim()) {
      lines.push('');
      lines.push('### Nota de Aprovação');
      lines.push(task.approvalNote.trim());
    }
    if (index < tasks.length - 1) {
      lines.push('');
      lines.push('---');
      lines.push('');
    } else {
      lines.push('');
    }
  });

  return lines.join('\n');
}

export function parseContextMarkdown(markdown: string): GlobalContextSections {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const sections: GlobalContextSections = {
    projectName: '',
    objective: '',
    stackAndEnvironment: '',
    rulesAndConventions: '',
    forbiddenActions: '',
    confirmedFacts: '',
  };

  const parts = normalized.split(/^## /m);
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const nlIdx = chunk.indexOf('\n');
    const heading = (nlIdx === -1 ? chunk : chunk.slice(0, nlIdx)).trim().toLowerCase();
    const content = (nlIdx === -1 ? '' : chunk.slice(nlIdx + 1)).trim();

    if (heading.includes('projeto')) sections.projectName = content;
    else if (heading.includes('objetivo') || heading.includes('escopo')) sections.objective = content;
    else if (heading.includes('stack') || heading.includes('ambiente')) {
      sections.stackAndEnvironment = content;
    } else if (heading.includes('regras') || heading.includes('conven')) {
      sections.rulesAndConventions = content;
    } else if (
      heading.includes('não fazer') ||
      heading.includes('nao fazer') ||
      heading.includes('restri')
    ) {
      sections.forbiddenActions = content;
    } else if (heading.includes('fatos') || heading.includes('confirmad')) {
      sections.confirmedFacts = content;
    }
  }

  return sections;
}

export function serializeContextMarkdown(sections: GlobalContextSections): string {
  return [
    '# Ficha de Contexto Global — Maestro MD',
    '',
    '## Projeto',
    sections.projectName.trim() || 'Defina o nome e domínio do projeto.',
    '',
    '## Objetivo e Escopo',
    sections.objective.trim() || 'Descreva o resultado esperado e critérios claros de pronto.',
    '',
    '## Stack e Ambiente Local',
    sections.stackAndEnvironment.trim() || 'Python 3.11+, execução 100% local via Antigravity e Claude.',
    '',
    '## Regras e Convenções',
    sections.rulesAndConventions.trim() ||
      '- Não inventar dados ausentes; usar [CONFIRMAR: dúvida] sempre que faltar informação.',
    '',
    '## O que NÃO fazer (Restrições)',
    sections.forbiddenActions.trim() ||
      '- Não usar APIs pagas de nuvem.\n- Não apagar arquivos existentes sem aprovação humana.',
    '',
    '## Fatos Confirmados pelo Usuário',
    sections.confirmedFacts.trim() || '_Nenhuma decisão adicional registrada ainda._',
    '',
  ].join('\n');
}

export function parseProfileMarkdown(
  id: string,
  markdown: string,
  updatedAt: string,
): SubagentProfile {
  const normalized = markdown.replace(/\r\n/g, '\n');
  let name = id;
  let category: SubagentProfile['category'] = 'engenharia';
  let defaultAgent: AgentId = 'antigravity';
  let summary = '';
  let body = normalized;

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    for (const line of fmMatch[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      if (key === 'name' && val) name = val;
      else if (key === 'category') {
        const lower = val.toLowerCase();
        if (lower === 'conteudo' || lower === 'conteúdo') category = 'conteudo';
        else if (lower === 'custom') category = 'custom';
        else category = 'engenharia';
      } else if (key === 'default_agent') {
        defaultAgent = normalizeAgent(val);
      } else if (key === 'summary') {
        summary = val;
      }
    }
    body = normalized.slice(fmMatch[0].length);
  }

  let work = '';
  let avoid = '';
  let standardDelivery = '';
  let rules = '';

  const parts = body.split(/^## /m);
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const nlIdx = chunk.indexOf('\n');
    const heading = (nlIdx === -1 ? chunk : chunk.slice(0, nlIdx)).trim().toLowerCase();
    const content = (nlIdx === -1 ? '' : chunk.slice(nlIdx + 1)).trim();

    if (heading.includes('trabalho')) work = content;
    else if (heading.includes('evite')) avoid = content;
    else if (heading.includes('entrega')) standardDelivery = content;
    else if (heading.includes('regras')) rules = content;
  }

  return {
    id,
    name,
    category,
    defaultAgent,
    summary,
    work,
    avoid,
    standardDelivery,
    rules,
    filePath: `workspace/profiles/${id}.md`,
    rawMarkdown: normalized,
    updatedAt,
  };
}

export function serializeProfileMarkdown(profile: {
  id: string;
  name: string;
  category: SubagentProfile['category'];
  defaultAgent: AgentId;
  summary: string;
  work: string;
  avoid: string;
  standardDelivery: string;
  rules: string;
}): string {
  return [
    '---',
    `profile_id: ${profile.id}`,
    `name: ${profile.name.trim() || profile.id}`,
    `category: ${profile.category}`,
    `default_agent: ${profile.defaultAgent}`,
    `summary: ${profile.summary.trim() || 'Perfil reutilizável de subagente.'}`,
    '---',
    '',
    `# Perfil: ${profile.name.trim() || profile.id}`,
    '',
    '## SEU TRABALHO',
    profile.work.trim() || 'Executar a etapa designada seguindo a Ficha de Contexto Global.',
    '',
    '## EVITE',
    profile.avoid.trim() || '- Inventar dados ausentes.\n- Alterar arquivos fora do escopo da tarefa.',
    '',
    '## ENTREGA PADRÃO',
    profile.standardDelivery.trim() || 'Arquivo real no caminho expected_artifact + resumo objetivo do que foi feito.',
    '',
    '## REGRAS',
    profile.rules.trim() || '- Sinalizar qualquer dúvida com [CONFIRMAR: pergunta].\n- Reportar progresso real.',
    '',
  ].join('\n');
}
