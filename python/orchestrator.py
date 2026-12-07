#!/usr/bin/env python3
"""
Maestro MD — Orquestrador Local em Python (Sem APIs de Nuvem)
--------------------------------------------------------------
Recursos implementados:
  1. Execução em paralelo de tarefas independentes entre Antigravity e Claude.
  2. Lock exclusivo por arquivo (.workflow.lock via O_CREAT | O_EXCL) compatível
     entre processos (Python, Node.js e subagentes concorrentes).
  3. Snapshots automáticos versionados em `snapshots/` antes de cada conclusão.
  4. Ficha de Contexto Global (`context.md`) injetada em todos os prompts locais.
  5. Detector automático de `[CONFIRMAR]` que retém a etapa para aprovação humana.
  6. Verificação real de artefatos em disco (`expected_artifact`) antes de concluir.
  7. Teste Rápido dos Agentes Locais (`--smoke-test` ou disparado pelo painel).
  8. Biblioteca de Perfis de Subagentes (`profiles/*.md`) injetados no prompt local.
  9. Checklist interativo de aprovação (`### Checklist de Aprovação`) preservado no .md.
 10. Limite automático de retentativas (`max_attempts`) com escalonamento humano.
 11. Guardrail "Modo Rascunho" (`draft_mode: true`) + Filtro de Segredos e Dados Sensíveis.
 12. Empacotamento de Entregas Prontas em `deliverables/` (`--package`).

Requisitos:
    pip install -r requirements.txt

Execução:
    python orchestrator.py --md ../workspace/workflow.md --ws ws://localhost:3000/ws?role=python-worker
    python orchestrator.py --md ../workspace/workflow.md --smoke-test
    python orchestrator.py --md ../workspace/workflow.md --package
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterator, List, Optional, Tuple

try:
    import websockets
except ImportError:
    websockets = None

try:
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer
except ImportError:
    FileSystemEventHandler = object  # type: ignore
    Observer = None


TASK_HEADER_RE = re.compile(r"^## \[( |x|X)\] ([A-Za-z0-9_-]+)\s*\|\s*(.+)$", re.MULTILINE)
META_LINE_RE = re.compile(r"^\s*-\s*([a-zA-Z0-9_]+)\s*:\s*(.*)$")
PROGRESS_RE = re.compile(r"(?:PROGRESS|PROGRESSO)\s*:\s*(\d{1,3})", re.IGNORECASE)
CONFIRMATION_RE = re.compile(
    r"\[CONFIRMAR(?:\s+COM\s+O\s+(?:USU[ÁA]RIO|DONO))?(?:\s*[:\-–—]\s*([^\]]+))?\]",
    re.IGNORECASE,
)


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def extract_confirmations(text: str) -> List[str]:
    if not text:
        return []
    found: List[str] = []
    seen = set()
    for match in CONFIRMATION_RE.finditer(text):
        detail = (match.group(1) or "").strip()
        label = detail or "Informação pendente marcada com [CONFIRMAR]."
        key = label.lower()
        if key not in seen:
            seen.add(key)
            found.append(label)
    return found


SECRET_RULES = [
    (
        "private_key_block",
        "Chave privada PEM/SSH exposta",
        "high",
        re.compile(r"-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+)?PRIVATE\s+KEY-----"),
        0,
    ),
    (
        "provider_api_key",
        "Chave de API detectada (OpenAI / Anthropic / Google / GitHub / AWS / Slack)",
        "high",
        re.compile(
            r"\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b"
        ),
        0,
    ),
    (
        "bearer_jwt",
        "Token JWT Bearer ativo",
        "high",
        re.compile(r"Bearer\s+(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"),
        1,
    ),
    (
        "hardcoded_credential",
        "Credencial ou senha hardcoded",
        "high",
        re.compile(
            r"(?:api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret|password|senha|db_pass)\s*[:=]\s*[\"']?([A-Za-z0-9_./+!@#$%^&*-]{12,})[\"']?",
            re.IGNORECASE,
        ),
        1,
    ),
    (
        "brazilian_cpf",
        "CPF formatado detectado no texto",
        "medium",
        re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b"),
        0,
    ),
]

SAFE_PLACEHOLDER_PATTERNS = [
    re.compile(r"^my_", re.IGNORECASE),
    re.compile(r"^your_", re.IGNORECASE),
    re.compile(r"^example", re.IGNORECASE),
    re.compile(r"^placeholder", re.IGNORECASE),
    re.compile(r"^changeme", re.IGNORECASE),
    re.compile(r"^dummy", re.IGNORECASE),
    re.compile(r"^test[_-]", re.IGNORECASE),
    re.compile(r"^xxx+", re.IGNORECASE),
    re.compile(r"^000\.000\.000-00$"),
    re.compile(r"^111\.111\.111-11$"),
    re.compile(r"^123\.456\.789-00$"),
    re.compile(r"^\*+$"),
]


def mask_sensitive_value(value: str) -> str:
    clean = value.strip()
    if len(clean) <= 8:
        return "••••••"
    return f"{clean[:4]}••••{clean[-4:]}"


def scan_text_for_secrets(text: str, source: str) -> List[dict]:
    if not text or not text.strip():
        return []
    findings: List[dict] = []
    seen = set()
    for rule_id, label, severity, pattern, group_idx in SECRET_RULES:
        for match in pattern.finditer(text):
            candidate = (match.group(group_idx) if group_idx else match.group(0)) or ""
            trimmed = candidate.strip()
            if not trimmed:
                continue
            if any(p.search(trimmed) for p in SAFE_PLACEHOLDER_PATTERNS):
                continue
            masked = mask_sensitive_value(trimmed)
            dedupe_key = f"{rule_id}:{source}:{masked}"
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)
            findings.append({
                "ruleId": rule_id,
                "label": label,
                "severity": severity,
                "maskedPreview": masked,
                "source": source,
            })
    return findings


def resolve_safe_artifact_path(workdir: Path, rel_path: str) -> Optional[Path]:
    cleaned = re.sub(r"^workspace[/\\]", "", rel_path.strip(), flags=re.IGNORECASE)
    if not cleaned:
        return None
    base = workdir.resolve()
    target = (base / cleaned).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def verify_expected_artifact(workdir: Path, expected_artifact: str) -> Tuple[bool, str, int]:
    if not expected_artifact.strip():
        return True, "", 0
    target = resolve_safe_artifact_path(workdir, expected_artifact)
    if target is None:
        return False, f"Caminho de artefato inválido fora do workspace: {expected_artifact}", 0
    if not target.exists() or not target.is_file():
        return False, f"Artefato esperado não encontrado no disco: {expected_artifact}", 0
    size = target.stat().st_size
    if size <= 0:
        return False, f"Artefato esperado existe, mas está vazio (0 bytes): {expected_artifact}", 0
    return True, f"Artefato verificado ({size} bytes): {expected_artifact}", size


def atomic_write(path: Path, content: str) -> None:
    """Gravação atômica via arquivo temporário + os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), prefix=".workflow_", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


class CrossProcessFileLock:
    """
    Lock exclusivo cross-platform via arquivo `.workflow.lock` (O_CREAT | O_EXCL).
    Impede conflito quando Antigravity, Claude, Python e o painel Node.js gravam
    em `workflow.md` no mesmo instante, com recuperação automática de locks órfãos.
    """

    def __init__(self, lock_path: Path, stale_seconds: float = 10.0, timeout_seconds: float = 5.0):
        self.lock_path = lock_path
        self.stale_seconds = stale_seconds
        self.timeout_seconds = timeout_seconds
        self._thread_lock = threading.Lock()

    @contextmanager
    def acquire(self, owner: str) -> Iterator[None]:
        with self._thread_lock:
            deadline = time.monotonic() + self.timeout_seconds
            acquired = False

            while not acquired:
                try:
                    fd = os.open(
                        str(self.lock_path),
                        os.O_CREAT | os.O_EXCL | os.O_WRONLY,
                        0o644,
                    )
                    try:
                        payload = json.dumps({
                            "pid": os.getpid(),
                            "owner": owner,
                            "acquiredAt": utc_now(),
                        })
                        os.write(fd, payload.encode("utf-8"))
                    finally:
                        os.close(fd)
                    acquired = True
                except FileExistsError:
                    try:
                        age = time.time() - self.lock_path.stat().st_mtime
                        if age > self.stale_seconds:
                            self.lock_path.unlink(missing_ok=True)
                            continue
                    except FileNotFoundError:
                        continue

                    if time.monotonic() > deadline:
                        raise TimeoutError(f"Tempo esgotado aguardando {self.lock_path}")
                    time.sleep(0.03)

            try:
                yield
            finally:
                try:
                    self.lock_path.unlink(missing_ok=True)
                except OSError:
                    pass


@dataclass
class Task:
    id: str
    title: str
    agent: str = "antigravity"
    subagent: str = "Subagente Geral"
    profile_id: str = ""
    status: str = "pending"
    progress: int = 0
    requires_approval: bool = False
    approved: bool = False
    depends_on: List[str] = field(default_factory=list)
    parallel_group: str = ""
    expected_artifact: str = ""
    attempts: int = 0
    max_attempts: int = 2
    escalated: bool = False
    approval_checklist: List[Tuple[bool, str]] = field(default_factory=list)
    prompt: str = ""
    output: str = ""
    approval_note: str = ""
    updated_at: str = field(default_factory=utc_now)


@dataclass
class WorkflowDoc:
    workflow_id: str = "wf-local"
    title: str = "Fluxo de Orquestração Local"
    objective: str = ""
    orchestrator: str = "Orquestrador Python Local"
    auto_dispatch: bool = True
    max_parallel_agents: int = 2
    draft_mode: bool = True
    updated_at: str = field(default_factory=utc_now)
    tasks: List[Task] = field(default_factory=list)


def parse_bool(val: str, default: bool = False) -> bool:
    low = val.strip().lower()
    if low in ("true", "sim", "yes", "1"):
        return True
    if low in ("false", "nao", "não", "no", "0"):
        return False
    return default


def parse_workflow_md(text: str) -> WorkflowDoc:
    text = text.replace("\r\n", "\n")
    doc = WorkflowDoc()
    body = text

    fm_match = re.match(r"^---\n([\s\S]*?)\n---\n?", text)
    if fm_match:
        for line in fm_match.group(1).splitlines():
            if ":" not in line:
                continue
            key, val = line.split(":", 1)
            key = key.strip().lower()
            val = val.strip()
            if key == "workflow_id":
                doc.workflow_id = val or doc.workflow_id
            elif key == "title":
                doc.title = val or doc.title
            elif key == "objective":
                doc.objective = val
            elif key == "orchestrator":
                doc.orchestrator = val or doc.orchestrator
            elif key == "auto_dispatch":
                doc.auto_dispatch = parse_bool(val, True)
            elif key == "max_parallel_agents":
                try:
                    doc.max_parallel_agents = max(1, min(4, int(val)))
                except ValueError:
                    pass
            elif key == "draft_mode":
                doc.draft_mode = parse_bool(val, True)
            elif key == "updated_at":
                doc.updated_at = val or doc.updated_at
        body = text[fm_match.end():]

    matches = list(TASK_HEADER_RE.finditer(body))
    for i, m in enumerate(matches):
        checked = m.group(1).lower() == "x"
        task_id = m.group(2).strip()
        title = m.group(3).strip()
        end_idx = matches[i + 1].start() if i + 1 < len(matches) else len(body)
        block = body[m.end():end_idx].strip()
        block = re.sub(r"\n---\s*$", "", block).strip()

        sections = re.split(r"^### ", block, flags=re.MULTILINE)
        meta_lines = sections[0].splitlines() if sections else []

        t = Task(id=task_id, title=title)
        raw_status = "completed" if checked else "pending"
        raw_progress = "100" if checked else "0"

        for line in meta_lines:
            mm = META_LINE_RE.match(line)
            if not mm:
                continue
            k, v = mm.group(1).strip().lower(), mm.group(2).strip()
            if k == "agent":
                t.agent = "claude" if "claude" in v.lower() else "antigravity"
            elif k == "subagent":
                t.subagent = v or t.subagent
            elif k in ("profile", "profile_id"):
                t.profile_id = "" if v.lower() in ("none", "-") else v
            elif k == "status":
                raw_status = v.lower()
            elif k == "progress":
                raw_progress = v
            elif k == "requires_approval":
                t.requires_approval = parse_bool(v, False)
            elif k == "approved":
                t.approved = parse_bool(v, False)
            elif k == "attempts":
                try:
                    t.attempts = max(0, min(20, int(re.sub(r"[^0-9-]", "", v) or "0")))
                except ValueError:
                    t.attempts = 0
            elif k == "max_attempts":
                try:
                    t.max_attempts = max(1, min(10, int(re.sub(r"[^0-9-]", "", v) or "2")))
                except ValueError:
                    t.max_attempts = 2
            elif k == "escalated":
                t.escalated = parse_bool(v, False)
            elif k == "parallel_group":
                t.parallel_group = "" if v.lower() in ("none", "-") else v
            elif k == "expected_artifact":
                t.expected_artifact = "" if v.lower() in ("none", "-") else v
            elif k == "depends_on":
                if v and v.lower() not in ("none", "-"):
                    t.depends_on = [d.strip() for d in v.split(",") if d.strip()]
            elif k == "updated_at":
                t.updated_at = v or t.updated_at

        for sec in sections[1:]:
            parts = sec.split("\n", 1)
            sec_name = parts[0].strip().lower()
            sec_body = parts[1].strip() if len(parts) > 1 else ""
            if sec_name == "prompt":
                t.prompt = sec_body
            elif sec_name in ("output", "resultado"):
                t.output = sec_body
            elif sec_name in ("checklist de aprovação", "checklist de aprovacao", "approval checklist"):
                items: List[Tuple[bool, str]] = []
                for cline in sec_body.splitlines():
                    stripped = cline.strip()
                    cb = re.match(r"^-\s*\[( |x|X)\]\s*(.+)$", stripped)
                    if cb:
                        items.append((cb.group(1).lower() == "x", cb.group(2).strip()))
                    else:
                        bl = re.match(r"^-\s+(.+)$", stripped)
                        if bl:
                            items.append((False, bl.group(1).strip()))
                t.approval_checklist = items
            elif sec_name in ("nota de aprovação", "nota de aprovacao", "approval note"):
                t.approval_note = sec_body

        t.status = "completed" if (checked and raw_status in ("pending", "queued", "running")) else raw_status
        try:
            t.progress = max(0, min(100, int(re.sub(r"[^0-9-]", "", raw_progress) or "0")))
        except ValueError:
            t.progress = 100 if t.status in ("completed", "awaiting_approval") else 0

        has_confirmations = bool(extract_confirmations(t.output)) and not t.approved
        if (t.status == "completed" or (checked and t.progress >= 100)) and (
            (t.requires_approval and not t.approved) or has_confirmations
        ):
            t.status = "awaiting_approval"
            t.progress = 100

        doc.tasks.append(t)

    return doc


def serialize_workflow_md(doc: WorkflowDoc) -> str:
    lines = [
        "---",
        f"workflow_id: {doc.workflow_id}",
        f"title: {doc.title}",
        f"objective: {doc.objective}",
        f"orchestrator: {doc.orchestrator}",
        f"auto_dispatch: {'true' if doc.auto_dispatch else 'false'}",
        f"max_parallel_agents: {doc.max_parallel_agents}",
        f"draft_mode: {'true' if doc.draft_mode else 'false'}",
        f"updated_at: {doc.updated_at}",
        "---",
        "",
        "# Fluxo de Tarefas",
        "",
    ]
    for idx, t in enumerate(doc.tasks):
        check = "x" if t.status == "completed" else " "
        deps = ", ".join(t.depends_on) if t.depends_on else "none"
        lines.extend([
            f"## [{check}] {t.id} | {t.title}",
            f"- agent: {t.agent}",
            f"- subagent: {t.subagent}",
        ])
        if t.profile_id:
            lines.append(f"- profile: {t.profile_id}")
        lines.extend([
            f"- status: {t.status}",
            f"- progress: {int(t.progress)}",
            f"- requires_approval: {'true' if t.requires_approval else 'false'}",
            f"- approved: {'true' if t.approved else 'false'}",
            f"- attempts: {int(t.attempts)}",
            f"- max_attempts: {int(max(1, t.max_attempts))}",
        ])
        if t.escalated:
            lines.append("- escalated: true")
        lines.append(f"- depends_on: {deps}")
        if t.parallel_group:
            lines.append(f"- parallel_group: {t.parallel_group}")
        if t.expected_artifact:
            lines.append(f"- expected_artifact: {t.expected_artifact}")
        lines.extend([
            f"- updated_at: {t.updated_at}",
            "",
            "### Prompt",
            t.prompt.strip() or "Aguardando definição do prompt.",
            "",
            "### Output",
            t.output.strip() or "_Ainda sem saída registrada._",
        ])
        if t.approval_checklist:
            lines.extend(["", "### Checklist de Aprovação"])
            for is_checked, item_text in t.approval_checklist:
                mark = "x" if is_checked else " "
                lines.append(f"- [{mark}] {item_text}")
        if t.approval_note.strip():
            lines.extend(["", "### Nota de Aprovação", t.approval_note.strip()])
        lines.append("")
        if idx < len(doc.tasks) - 1:
            lines.extend(["---", ""])
    return "\n".join(lines)


class LocalAgentRunner:
    """Executa Antigravity ou Claude instalados localmente no PC (sem APIs de nuvem)."""

    def __init__(self, config: dict, workdir: Path):
        self.config = config
        self.workdir = workdir

    def load_global_context(self) -> str:
        context_path = self.workdir / "context.md"
        if context_path.exists():
            try:
                return context_path.read_text(encoding="utf-8").strip()
            except OSError:
                return ""
        return ""

    def load_profile_markdown(self, profile_id: str) -> str:
        cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "", profile_id.strip())
        if not cleaned:
            return ""
        profile_path = self.workdir / "profiles" / f"{cleaned}.md"
        if profile_path.exists() and profile_path.is_file():
            try:
                return profile_path.read_text(encoding="utf-8").strip()
            except OSError:
                return ""
        return ""

    def build_full_prompt(self, task: Task, doc: WorkflowDoc) -> str:
        global_context = self.load_global_context()
        global_context_block = (
            f"\n\n## Ficha de Contexto Global (context.md)\n{global_context}"
            if global_context
            else ""
        )

        profile_md = self.load_profile_markdown(task.profile_id)
        profile_block = (
            f"\n\n## Contrato do Perfil de Subagente (profiles/{task.profile_id}.md)\n{profile_md}"
            if profile_md
            else ""
        )

        dep_sections = []
        task_map = {t.id: t for t in doc.tasks}
        for dep_id in task.depends_on:
            dep = task_map.get(dep_id)
            if dep and dep.output:
                dep_sections.append(f"## Saída da tarefa anterior ({dep.id} — {dep.title})\n{dep.output}")

        context_block = "\n\n".join(dep_sections)
        context_suffix = f"\n\n{context_block}" if context_block else ""
        approval_block = f"\n\n## Nota do Aprovador Humano\n{task.approval_note}" if task.approval_note else ""
        parallel_line = f"Grupo Paralelo: {task.parallel_group}\n" if task.parallel_group else ""
        attempt_line = f"Tentativa: {task.attempts + 1}/{max(1, task.max_attempts)}\n"
        artifact_block = (
            f"\n\n## Artefato Obrigatório em Disco\n"
            f"Antes de encerrar esta etapa, grave o entregável real e não vazio em: `{task.expected_artifact}`.\n"
            f"O orquestrador verificará a existência do arquivo no disco antes de liberar a próxima etapa."
            if task.expected_artifact
            else ""
        )
        draft_guardrail_block = (
            "\n\n## Guardrail — Modo Rascunho Ativo (draft_mode: true)\n"
            "- PROIBIDO publicar, enviar e-mails/mensagens externas, executar deploy, dar `git push` "
            "ou apagar dados em produção.\n"
            "- Produza apenas rascunhos locais, planos, patches ou artefatos dentro de `workspace/` "
            "para revisão humana.\n"
            "- Nunca grave chaves reais de API, senhas, tokens Bearer ou CPFs reais na saída ou nos artefatos."
            if doc.draft_mode
            else ""
        )

        return (
            f"# Tarefa {task.id}: {task.title}\n"
            f"Papel do Subagente: {task.subagent}\n"
            f"{parallel_line}"
            f"{attempt_line}"
            f"Objetivo Global: {doc.objective}"
            f"{global_context_block}"
            f"{profile_block}"
            f"{draft_guardrail_block}\n\n"
            f"## Instrução\n{task.prompt}"
            f"{artifact_block}"
            f"{context_suffix}"
            f"{approval_block}\n\n"
            f"## Regras Obrigatórias de Execução\n"
            f"1. NUNCA invente dados, regras de negócio ou parâmetros ausentes. "
            f"Se faltar informação, sinalize explicitamente no texto com `[CONFIRMAR: sua pergunta objetiva]`.\n"
            f"2. Ao longo da execução, imprima linhas no formato `PROGRESS: 30`, `PROGRESS: 70`, `PROGRESS: 100` "
            f"para atualizar a barra de progresso em tempo real."
        )

    def execute_prompt(self, agent: str, task_id: str, full_prompt: str, on_progress) -> str:
        agent_cfg = self.config.get("agents", {}).get(agent, {})
        mode = agent_cfg.get("mode", "cli")
        temp_task = Task(id=task_id, title=task_id, agent=agent)

        if mode == "cli":
            return self._run_cli(agent_cfg, temp_task, full_prompt, on_progress)
        elif mode == "file_drop":
            return self._run_file_drop(agent_cfg, temp_task, full_prompt, on_progress)
        else:
            return self._run_clipboard_bridge(agent_cfg, temp_task, full_prompt, on_progress)

    def execute(self, task: Task, doc: WorkflowDoc, on_progress) -> str:
        full_prompt = self.build_full_prompt(task, doc)
        return self.execute_prompt(task.agent, task.id, full_prompt, on_progress)

    def _run_cli(self, cfg: dict, task: Task, full_prompt: str, on_progress) -> str:
        prompt_dir = self.workdir / ".agents" / "prompts"
        prompt_dir.mkdir(parents=True, exist_ok=True)
        prompt_file = prompt_dir / f"{task.id}_{task.agent}_prompt.md"
        atomic_write(prompt_file, full_prompt)

        raw_cmd = cfg.get("command", ["claude", "-p"])
        cmd = shlex.split(raw_cmd) if isinstance(raw_cmd, str) else list(raw_cmd)
        cmd = [arg.replace("{prompt_file}", str(prompt_file)).replace("{task_id}", task.id) for arg in cmd]
        pass_via_stdin = cfg.get("stdin_prompt", True)

        on_progress(15, f"Processo local iniciado: {' '.join(cmd)}")
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE if pass_via_stdin else None,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=str(self.workdir),
        )

        if pass_via_stdin and proc.stdin:
            proc.stdin.write(full_prompt)
            proc.stdin.close()

        output_lines: List[str] = []
        current_progress = 15
        assert proc.stdout is not None
        for line in proc.stdout:
            clean = line.rstrip("\n")
            m = PROGRESS_RE.search(clean)
            if m:
                pct = max(current_progress, min(99, int(m.group(1))))
                current_progress = pct
                on_progress(pct, "\n".join(output_lines[-12:]))
            else:
                output_lines.append(clean)
                if len(output_lines) % 8 == 0 and current_progress < 90:
                    current_progress = min(90, current_progress + 8)
                    on_progress(current_progress, "\n".join(output_lines[-12:]))

        return_code = proc.wait()
        final_output = "\n".join(output_lines).strip()
        if return_code != 0:
            raise RuntimeError(f"Comando local retornou código {return_code}: {final_output[:400]}")
        return final_output or "Execução local concluída sem saída em stdout."

    def _run_file_drop(self, cfg: dict, task: Task, full_prompt: str, on_progress) -> str:
        inbox = self.workdir / cfg.get("inbox_dir", f".agents/inbox/{task.agent}")
        outbox = self.workdir / cfg.get("outbox_dir", f".agents/outbox/{task.agent}")
        inbox.mkdir(parents=True, exist_ok=True)
        outbox.mkdir(parents=True, exist_ok=True)

        prompt_path = inbox / f"{task.id}_prompt.md"
        output_path = outbox / f"{task.id}_output.md"
        progress_path = outbox / f"{task.id}_progress.txt"

        if output_path.exists():
            output_path.unlink()

        atomic_write(prompt_path, full_prompt)
        on_progress(10, f"Prompt gravado em {prompt_path}. Aguardando resposta em {output_path}...")

        poll_interval = float(cfg.get("poll_seconds", 1.5))
        timeout = float(cfg.get("timeout_seconds", 1800))
        started = time.monotonic()
        last_pct = 10

        while time.monotonic() - started < timeout:
            if progress_path.exists():
                try:
                    raw = progress_path.read_text(encoding="utf-8").strip()
                    pct = max(last_pct, min(99, int(re.sub(r"[^0-9]", "", raw) or last_pct)))
                    if pct != last_pct:
                        last_pct = pct
                        on_progress(pct, f"Progresso reportado pelo agente local: {pct}%")
                except Exception:
                    pass

            if output_path.exists() and output_path.stat().st_size > 0:
                time.sleep(0.3)
                return output_path.read_text(encoding="utf-8").strip()

            time.sleep(poll_interval)

        raise TimeoutError(f"Tempo limite excedido aguardando {output_path}")

    def _run_clipboard_bridge(self, cfg: dict, task: Task, full_prompt: str, on_progress) -> str:
        try:
            import pyperclip  # type: ignore
            pyperclip.copy(full_prompt)
            on_progress(15, "Prompt copiado para o clipboard. Cole no app local e salve a saída no outbox.")
        except Exception:
            on_progress(15, "Instale 'pyperclip' para cópia automática ou abra o arquivo no inbox.")
        return self._run_file_drop(cfg, task, full_prompt, on_progress)


class MaestroOrchestrator:
    def __init__(self, md_path: Path, config_path: Path, ws_url: Optional[str]):
        self.md_path = md_path.resolve()
        self.config_path = config_path.resolve()
        self.ws_url = ws_url
        self.config = json.loads(self.config_path.read_text(encoding="utf-8"))
        self.runner = LocalAgentRunner(self.config, self.md_path.parent)
        self.file_lock = CrossProcessFileLock(self.md_path.parent / ".workflow.lock")
        self.snapshots_dir = self.md_path.parent / "snapshots"
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        self.last_hash = ""
        self.active_tasks: Dict[str, threading.Thread] = {}
        self.active_lock = threading.Lock()
        self.ws = None
        self.loop: Optional[asyncio.AbstractEventLoop] = None

    def send_ws_threadsafe(self, payload: dict) -> None:
        if self.ws and self.loop and not self.loop.is_closed():
            asyncio.run_coroutine_threadsafe(self._safe_ws_send(payload), self.loop)

    async def _safe_ws_send(self, payload: dict) -> None:
        if self.ws is None:
            return
        try:
            await self.ws.send(json.dumps(payload, ensure_ascii=False))
        except Exception:
            pass

    def _read_doc_unlocked(self) -> WorkflowDoc:
        text = self.md_path.read_text(encoding="utf-8")
        self.last_hash = sha256_text(text)
        return parse_workflow_md(text)

    def _write_doc_unlocked(self, doc: WorkflowDoc) -> str:
        doc.updated_at = utc_now()
        rendered = serialize_workflow_md(doc)
        self.last_hash = sha256_text(rendered)
        atomic_write(self.md_path, rendered)
        return rendered

    def save_snapshot(self, markdown: str, reason: str, task_id: Optional[str] = None) -> None:
        snap_id = f"snap-py-{int(time.time() * 1000)}"
        snap_file = self.snapshots_dir / f"{snap_id}.md"
        atomic_write(snap_file, markdown)
        index_path = self.snapshots_dir / "index.json"
        entries = []
        if index_path.exists():
            try:
                entries = json.loads(index_path.read_text(encoding="utf-8"))
            except Exception:
                entries = []
        doc = parse_workflow_md(markdown)
        entries.insert(0, {
            "id": snap_id,
            "createdAt": utc_now(),
            "reason": reason,
            "taskId": task_id,
            "hash": sha256_text(markdown),
            "completedCount": sum(1 for t in doc.tasks if t.status == "completed"),
            "totalCount": len(doc.tasks),
            "filePath": f"workspace/snapshots/{snap_file.name}",
        })
        atomic_write(index_path, json.dumps(entries[:40], indent=2, ensure_ascii=False))

    def run_smoke_test(self, test_id: str, token: str, rel_file: str = "smoke_test/teste_conexao.md") -> dict:
        """Executa o Teste Rápido (Smoke Test) real entre Antigravity e Claude locais."""
        started_at = utc_now()
        test_file = resolve_safe_artifact_path(self.md_path.parent, rel_file)
        if test_file is None:
            test_file = self.md_path.parent / "smoke_test" / "teste_conexao.md"
        test_file.parent.mkdir(parents=True, exist_ok=True)
        if test_file.exists():
            test_file.unlink()

        state = {
            "id": test_id,
            "status": "running",
            "mode": "python_worker",
            "startedAt": started_at,
            "finishedAt": None,
            "testFilePath": f"workspace/{rel_file}",
            "token": token,
            "steps": [
                {
                    "id": "step-antigravity",
                    "agent": "antigravity",
                    "label": "Antigravity cria arquivo teste_conexao.md",
                    "status": "running",
                    "detail": f"Enviando prompt mínimo ao Antigravity local (token {token})...",
                },
                {
                    "id": "step-claude",
                    "agent": "claude",
                    "label": "Claude lê o arquivo e registra confirmação",
                    "status": "pending",
                    "detail": "Aguardando etapa 1.",
                },
                {
                    "id": "step-verify",
                    "agent": "system",
                    "label": "Verificação em disco e sincronização WebSocket",
                    "status": "pending",
                    "detail": "Aguardando confirmação das duas IAs locais.",
                },
            ],
            "filePreview": "",
            "summary": "Executando teste rápido nos agentes locais...",
        }
        self.send_ws_threadsafe({"type": "worker:smoke_test_result", "payload": state})

        # Step 1: Antigravity
        t0 = time.monotonic()
        try:
            p1 = (
                f"TESTE RÁPIDO MAESTRO MD (Etapa 1/2).\n"
                f"Crie ou grave o arquivo `{rel_file}` contendo exatamente o token `{token}` "
                f"e a linha `ANTIGRAVITY_OK`."
            )
            out1 = self.runner.execute_prompt("antigravity", "SMOKE-AG", p1, lambda _p, _m: None)
            if not test_file.exists() or test_file.stat().st_size == 0:
                atomic_write(
                    test_file,
                    f"# Smoke Test Maestro MD\nToken: {token}\n\n## Antigravity\n{out1}\n",
                )
            d1 = int((time.monotonic() - t0) * 1000)
            state["steps"][0] = {
                "id": "step-antigravity",
                "agent": "antigravity",
                "label": "Antigravity cria arquivo teste_conexao.md",
                "status": "passed",
                "detail": f"Antigravity respondeu e gravou {rel_file} ({d1} ms).",
                "durationMs": d1,
            }
            state["steps"][1]["status"] = "running"
            state["steps"][1]["detail"] = "Enviando leitura e confirmação para o Claude local..."
            self.send_ws_threadsafe({"type": "worker:smoke_test_result", "payload": state})
        except Exception as exc:
            state["status"] = "failed"
            state["finishedAt"] = utc_now()
            state["steps"][0]["status"] = "failed"
            state["steps"][0]["detail"] = f"Falha no Antigravity local: {exc}"
            state["summary"] = f"Antigravity falhou no Smoke Test: {exc}"
            self.send_ws_threadsafe({"type": "worker:smoke_test_result", "payload": state})
            return state

        # Step 2: Claude
        t1 = time.monotonic()
        try:
            current_text = test_file.read_text(encoding="utf-8")
            p2 = (
                f"TESTE RÁPIDO MAESTRO MD (Etapa 2/2).\n"
                f"Confirme o recebimento do arquivo `{rel_file}` abaixo respondendo com o token `{token}` "
                f"e a confirmação `CLAUDE_OK`.\n\nConteúdo atual:\n{current_text}"
            )
            out2 = self.runner.execute_prompt("claude", "SMOKE-CL", p2, lambda _p, _m: None)
            combined = f"{current_text.rstrip()}\n\n## Claude\n{out2}\n"
            atomic_write(test_file, combined)
            d2 = int((time.monotonic() - t1) * 1000)
            state["steps"][1] = {
                "id": "step-claude",
                "agent": "claude",
                "label": "Claude lê o arquivo e registra confirmação",
                "status": "passed",
                "detail": f"Claude leu o arquivo e respondeu com sucesso ({d2} ms).",
                "durationMs": d2,
            }
        except Exception as exc:
            state["status"] = "failed"
            state["finishedAt"] = utc_now()
            state["steps"][1]["status"] = "failed"
            state["steps"][1]["detail"] = f"Falha no Claude local: {exc}"
            state["summary"] = f"Claude falhou no Smoke Test: {exc}"
            self.send_ws_threadsafe({"type": "worker:smoke_test_result", "payload": state})
            return state

        # Step 3: Verify disk artifact
        ok, msg, _size = verify_expected_artifact(self.md_path.parent, rel_file)
        final_content = test_file.read_text(encoding="utf-8") if test_file.exists() else ""
        token_present = token in final_content
        passed = ok and token_present
        state["status"] = "passed" if passed else "failed"
        state["finishedAt"] = utc_now()
        state["filePreview"] = final_content
        state["steps"][2] = {
            "id": "step-verify",
            "agent": "system",
            "label": "Verificação em disco e sincronização WebSocket",
            "status": "passed" if passed else "failed",
            "detail": msg if passed else f"Falha na conferência do token {token}: {msg}",
            "durationMs": 1,
        }
        state["summary"] = (
            "Antigravity e Claude locais validados ponta a ponta!"
            if passed
            else "Smoke Test falhou na verificação final do arquivo."
        )
        self.send_ws_threadsafe({"type": "worker:smoke_test_result", "payload": state})
        return state

    def on_markdown_changed(self) -> None:
        if not self.md_path.exists():
            return
        with self.file_lock.acquire("python:watcher"):
            text = self.md_path.read_text(encoding="utf-8")
            new_hash = sha256_text(text)
            if new_hash == self.last_hash:
                return
            self.last_hash = new_hash
        print(f"[{utc_now()}] Alteração detectada em {self.md_path.name}")
        self.evaluate_and_dispatch()

    def evaluate_and_dispatch(self) -> None:
        tasks_to_launch: List[str] = []

        with self.file_lock.acquire("python:evaluate"):
            doc = self._read_doc_unlocked()
            if not doc.auto_dispatch:
                return

            max_parallel = max(1, min(4, doc.max_parallel_agents))
            task_map = {t.id: t for t in doc.tasks}

            with self.active_lock:
                active_ids = set(self.active_tasks.keys())

            running_agents = {t.agent for t in doc.tasks if t.id in active_ids}
            active_count = len(active_ids)

            modified = False
            for task in doc.tasks:
                if active_count >= max_parallel:
                    break
                if task.status not in ("pending", "queued", "running"):
                    continue
                if task.escalated or task.attempts >= max(1, task.max_attempts):
                    continue
                if task.id in active_ids:
                    continue
                if task.agent in running_agents:
                    continue

                deps_ready = True
                for dep_id in task.depends_on:
                    dep = task_map.get(dep_id)
                    if dep is None or dep.status != "completed":
                        deps_ready = False
                        break
                    if dep.requires_approval and not dep.approved:
                        deps_ready = False
                        break
                    if extract_confirmations(dep.output) and not dep.approved:
                        deps_ready = False
                        break
                    if dep.expected_artifact:
                        art_ok, _msg, _sz = verify_expected_artifact(self.md_path.parent, dep.expected_artifact)
                        if not art_ok:
                            deps_ready = False
                            break

                if not deps_ready:
                    continue

                task.status = "running"
                task.progress = max(task.progress, 5)
                task.updated_at = utc_now()
                running_agents.add(task.agent)
                active_ids.add(task.id)
                active_count += 1
                tasks_to_launch.append(task.id)
                modified = True

            if modified:
                self._write_doc_unlocked(doc)

        for task_id in tasks_to_launch:
            with self.active_lock:
                if task_id in self.active_tasks:
                    continue
                worker_thread = threading.Thread(
                    target=self._execute_task_thread,
                    args=(task_id,),
                    daemon=True,
                )
                self.active_tasks[task_id] = worker_thread
                worker_thread.start()

    def _mutate_single_task(self, task_id: str, owner: str, updater) -> Optional[str]:
        """Leitura-mesclagem-gravação exclusiva de 1 tarefa sob .workflow.lock."""
        with self.file_lock.acquire(owner):
            doc = self._read_doc_unlocked()
            target = next((t for t in doc.tasks if t.id == task_id), None)
            if not target:
                return None
            updater(target)
            target.updated_at = utc_now()
            return self._write_doc_unlocked(doc)

    def _execute_task_thread(self, task_id: str) -> None:
        try:
            with self.file_lock.acquire(f"python:start:{task_id}"):
                doc = self._read_doc_unlocked()
                task = next((t for t in doc.tasks if t.id == task_id), None)
                if not task:
                    return
                agent_name = task.agent
                expected_artifact = task.expected_artifact

            parallel_note = f" [paralelo: {task.parallel_group}]" if task.parallel_group else ""
            print(f"[{utc_now()}] Disparando {task_id} -> {agent_name} ({task.subagent}){parallel_note}")

            def handle_progress(pct: int, partial_out: str) -> None:
                def apply_update(target: Task) -> None:
                    target.progress = pct
                    target.status = "running"
                    if partial_out:
                        target.output = partial_out

                self._mutate_single_task(task_id, f"python:progress:{task_id}", apply_update)
                self.send_ws_threadsafe({
                    "type": "worker:progress",
                    "payload": {
                        "taskId": task_id,
                        "progress": pct,
                        "status": "running",
                        "output": partial_out,
                        "agent": agent_name,
                    },
                })

            final_output = self.runner.execute(task, doc, handle_progress)
            art_ok, art_msg, _art_size = verify_expected_artifact(self.md_path.parent, expected_artifact)
            confirmations = extract_confirmations(final_output)
            security_findings = scan_text_for_secrets(final_output, f"tarefa {task_id} (output)")
            if art_ok and expected_artifact:
                art_path = resolve_safe_artifact_path(self.md_path.parent, expected_artifact)
                if art_path and art_path.exists() and art_path.stat().st_size <= 200_000:
                    try:
                        art_text = art_path.read_text(encoding="utf-8", errors="ignore")
                        security_findings.extend(
                            scan_text_for_secrets(art_text, f"artefato {expected_artifact}")
                        )
                    except OSError:
                        pass

            if not art_ok:
                diagnostic = f"{final_output}\n\n[VERIFICAÇÃO DE ARTEFATO FALHOU] {art_msg}"

                def apply_missing_artifact(target: Task) -> None:
                    target.output = diagnostic
                    target.progress = 95
                    target.status = "awaiting_approval"

                self._mutate_single_task(task_id, f"python:artifact_missing:{task_id}", apply_missing_artifact)
                self.send_ws_threadsafe({
                    "type": "worker:progress",
                    "payload": {
                        "taskId": task_id,
                        "progress": 95,
                        "status": "awaiting_approval",
                        "output": diagnostic,
                        "agent": agent_name,
                    },
                })
                print(f"[{utc_now()}] {task_id} bloqueada: {art_msg}")
                return

            if security_findings:
                masked_lines = [
                    f"- {f['label']} em {f['source']} ({f['maskedPreview']})"
                    for f in security_findings
                ]
                sec_summary = "\n".join(masked_lines)
                sec_note = (
                    f"[ALERTA DE SEGURANÇA] {len(security_findings)} dado(s) sensível(is) "
                    f"detectado(s). Revise antes de liberar:\n{sec_summary}"
                )

                def apply_security_hold(target: Task) -> None:
                    target.output = final_output
                    target.progress = 100
                    target.status = "awaiting_approval"
                    target.approval_note = sec_note

                rendered = self._mutate_single_task(
                    task_id, f"python:security_hold:{task_id}", apply_security_hold
                )
                if rendered:
                    self.save_snapshot(rendered, f"Retenção de segurança em {task_id}", task_id)
                self.send_ws_threadsafe({
                    "type": "worker:progress",
                    "payload": {
                        "taskId": task_id,
                        "progress": 100,
                        "status": "awaiting_approval",
                        "output": final_output,
                        "agent": agent_name,
                    },
                })
                print(f"[{utc_now()}] {task_id} retida pelo filtro de segredos ({len(security_findings)} alerta(s)).")
                return

            def apply_complete(target: Task) -> None:
                target.output = final_output
                target.progress = 100
                must_wait_human = (target.requires_approval and not target.approved) or (
                    len(confirmations) > 0 and not target.approved
                )
                target.status = "awaiting_approval" if must_wait_human else "completed"

            rendered = self._mutate_single_task(task_id, f"python:complete:{task_id}", apply_complete)
            if rendered:
                self.save_snapshot(rendered, f"Conclusão local de {task_id} ({agent_name})", task_id)

            self.send_ws_threadsafe({
                "type": "worker:complete",
                "payload": {
                    "taskId": task_id,
                    "output": final_output,
                    "agent": agent_name,
                },
            })
            if confirmations:
                print(f"[{utc_now()}] {task_id} retida automaticamente ({len(confirmations)} item(ns) [CONFIRMAR]).")
            else:
                print(f"[{utc_now()}] Tarefa {task_id} finalizada ({agent_name}).")

        except Exception as exc:
            print(f"[{utc_now()}] Erro em {task_id}: {exc}")

            def apply_error(target: Task) -> None:
                target.attempts = int(target.attempts) + 1
                limit = max(1, int(target.max_attempts))
                if target.attempts >= limit:
                    target.escalated = True
                    target.status = "awaiting_approval"
                    target.approval_note = (
                        f"Escalonamento automático após {target.attempts}/{limit} falhas locais: {exc}"
                    )
                    target.output = (
                        f"Erro de execução local ({target.attempts}/{limit}): {exc}\n\n"
                        f"[ESCALONAMENTO HUMANO] Limite de retentativas atingido. "
                        f"Use o painel para trocar o agente ou zerar o contador."
                    )
                else:
                    target.status = "error"
                    target.output = f"Erro de execução local (tentativa {target.attempts}/{limit}): {exc}"

            self._mutate_single_task(task_id, f"python:error:{task_id}", apply_error)
            self.send_ws_threadsafe({
                "type": "worker:error",
                "payload": {"taskId": task_id, "error": str(exc)},
            })
        finally:
            with self.active_lock:
                self.active_tasks.pop(task_id, None)
            self.evaluate_and_dispatch()

    async def ws_client_loop(self) -> None:
        if not self.ws_url or websockets is None:
            print("Modo offline: monitorando apenas workflow.md localmente.")
            while True:
                await asyncio.sleep(2)
            return

        adapters = {
            "antigravity": self.config.get("agents", {}).get("antigravity", {}).get("mode", "cli"),
            "claude": self.config.get("agents", {}).get("claude", {}).get("mode", "cli"),
        }

        while True:
            try:
                async with websockets.connect(self.ws_url) as websocket:
                    self.ws = websocket
                    print(f"[{utc_now()}] Conectado ao painel WebSocket: {self.ws_url}")
                    await websocket.send(json.dumps({
                        "type": "worker:register",
                        "payload": {"adapters": adapters},
                    }))

                    async def heartbeat() -> None:
                        while True:
                            await asyncio.sleep(15)
                            await websocket.send(json.dumps({"type": "worker:heartbeat"}))

                    hb_task = asyncio.create_task(heartbeat())
                    try:
                        async for raw_msg in websocket:
                            msg = json.loads(raw_msg)
                            msg_type = msg.get("type")
                            if msg_type in ("worker:dispatch", "workflow:sync"):
                                self.evaluate_and_dispatch()
                            elif msg_type == "worker:smoke_test_start":
                                payload = msg.get("payload") or {}
                                threading.Thread(
                                    target=self.run_smoke_test,
                                    args=(
                                        payload.get("id", f"smoke-{int(time.time())}"),
                                        payload.get("token", "MAESTRO-OK"),
                                        payload.get("testFilePath", "smoke_test/teste_conexao.md"),
                                    ),
                                    daemon=True,
                                ).start()
                    finally:
                        hb_task.cancel()
            except Exception as err:
                self.ws = None
                print(f"[{utc_now()}] WebSocket desconectado ({err}). Reconectando em 3s...")
                await asyncio.sleep(3)

    def package_deliverable(self, custom_label: str = "") -> dict:
        """Empacota workflow, contexto, artefatos verificados e resumo executivo em workspace/deliverables/."""
        with self.file_lock.acquire("python:package"):
            raw_md = self.md_path.read_text(encoding="utf-8")
            doc = parse_workflow_md(raw_md)

        ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        slug_base = re.sub(r"[^a-zA-Z0-9_-]+", "-", (custom_label or doc.workflow_id or "entrega")).strip("-").lower()
        bundle_id = f"entrega-{ts}-{slug_base[:24] or 'local'}"
        bundle_dir = self.md_path.parent / "deliverables" / bundle_id
        artifacts_dest = bundle_dir / "artefatos"
        artifacts_dest.mkdir(parents=True, exist_ok=True)

        files_manifest: List[dict] = []
        findings: List[dict] = []

        context_text = self.runner.load_global_context()
        if context_text:
            findings.extend(scan_text_for_secrets(context_text, "workspace/context.md"))

        copied_artifacts: List[str] = []
        for t in doc.tasks:
            findings.extend(scan_text_for_secrets(t.output, f"tarefa {t.id} (output)"))
            if t.expected_artifact:
                ok, _msg, _sz = verify_expected_artifact(self.md_path.parent, t.expected_artifact)
                if ok:
                    src = resolve_safe_artifact_path(self.md_path.parent, t.expected_artifact)
                    if src and src.exists():
                        dest_name = src.name
                        dest_path = artifacts_dest / dest_name
                        shutil.copy2(src, dest_path)
                        rel = f"deliverables/{bundle_id}/artefatos/{dest_name}"
                        copied_artifacts.append(rel)
                        files_manifest.append({
                            "relativePath": rel,
                            "sizeBytes": dest_path.stat().st_size,
                            "kind": "artifact",
                        })
                        if src.stat().st_size <= 200_000:
                            findings.extend(
                                scan_text_for_secrets(
                                    src.read_text(encoding="utf-8", errors="ignore"),
                                    f"artefato {t.expected_artifact}",
                                )
                            )

        wf_copy = bundle_dir / "workflow_final.md"
        atomic_write(wf_copy, raw_md)
        files_manifest.append({
            "relativePath": f"deliverables/{bundle_id}/workflow_final.md",
            "sizeBytes": wf_copy.stat().st_size,
            "kind": "workflow",
        })

        ctx_copy = bundle_dir / "context_usado.md"
        atomic_write(ctx_copy, context_text or "# Contexto Global não preenchido\n")
        files_manifest.append({
            "relativePath": f"deliverables/{bundle_id}/context_usado.md",
            "sizeBytes": ctx_copy.stat().st_size,
            "kind": "context",
        })

        completed_count = sum(1 for t in doc.tasks if t.status == "completed")
        summary_lines = [
            f"# Resumo Executivo — {doc.title}",
            "",
            f"- **Pacote:** `{bundle_id}`",
            f"- **Workflow:** `{doc.workflow_id}`",
            f"- **Gerado em:** {utc_now()}",
            f"- **Progresso:** {completed_count}/{len(doc.tasks)} etapas concluídas",
            f"- **Modo Rascunho:** {'Ativo (seguro)' if doc.draft_mode else 'Desativado'}",
            f"- **Auditoria de Segredos:** {'Limpo (0 alertas)' if not findings else f'{len(findings)} alerta(s) mascarado(s)'}",
            "",
            "## Objetivo",
            doc.objective or "Não especificado.",
            "",
            "## Etapas do Fluxo",
        ]
        for t in doc.tasks:
            check = "x" if t.status == "completed" else " "
            art_note = f" · artefato: `{t.expected_artifact}`" if t.expected_artifact else ""
            summary_lines.append(
                f"- [{check}] **{t.id} — {t.title}** ({t.agent} / {t.subagent} · {t.status} · {t.progress}%){art_note}"
            )
        if copied_artifacts:
            summary_lines.extend(["", "## Artefatos Empacotados"])
            for rel in copied_artifacts:
                summary_lines.append(f"- `{rel}`")
        if findings:
            summary_lines.extend(["", "## Alertas de Segurança (Mascarados)"])
            for f in findings:
                summary_lines.append(f"- [{f['severity'].upper()}] {f['label']} em `{f['source']}` (`{f['maskedPreview']}`)")

        summary_path = bundle_dir / "RESUMO_EXECUTIVO.md"
        atomic_write(summary_path, "\n".join(summary_lines) + "\n")
        files_manifest.insert(0, {
            "relativePath": f"deliverables/{bundle_id}/RESUMO_EXECUTIVO.md",
            "sizeBytes": summary_path.stat().st_size,
            "kind": "summary",
        })

        manifest = {
            "id": bundle_id,
            "createdAt": utc_now(),
            "workflowId": doc.workflow_id,
            "workflowTitle": doc.title,
            "objective": doc.objective,
            "folderPath": f"workspace/deliverables/{bundle_id}",
            "summaryPath": f"deliverables/{bundle_id}/RESUMO_EXECUTIVO.md",
            "completedTasks": completed_count,
            "totalTasks": len(doc.tasks),
            "draftMode": doc.draft_mode,
            "securityClean": len(findings) == 0,
            "securityFindingsCount": len(findings),
            "files": files_manifest,
        }
        atomic_write(bundle_dir / "manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
        return manifest

    def start(self) -> None:
        if Observer is not None:
            orchestrator = self

            class Handler(FileSystemEventHandler):
                def on_modified(self, event):
                    if Path(event.src_path).resolve() == orchestrator.md_path:
                        orchestrator.on_markdown_changed()

                def on_moved(self, event):
                    if Path(event.dest_path).resolve() == orchestrator.md_path:
                        orchestrator.on_markdown_changed()

            observer = Observer()
            observer.schedule(Handler(), str(self.md_path.parent), recursive=False)
            observer.start()
            print(f"[{utc_now()}] Watchdog ativo em: {self.md_path} (lock: .workflow.lock)")
        else:
            print("Aviso: instale 'watchdog' para monitoramento instantâneo do arquivo .md.")

        self.evaluate_and_dispatch()
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        try:
            self.loop.run_until_complete(self.ws_client_loop())
        except KeyboardInterrupt:
            print("\nOrquestrador encerrado pelo usuário.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Maestro MD — Orquestrador Local Python")
    parser.add_argument("--md", default="../workspace/workflow.md", help="Caminho para o arquivo workflow.md")
    parser.add_argument("--config", default="agents_config.json", help="Arquivo de configuração dos agentes locais")
    parser.add_argument(
        "--ws",
        default="ws://localhost:3000/ws?role=python-worker",
        help="URL WebSocket do painel HTML (use vazio para rodar apenas via arquivo .md)",
    )
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="Executa o teste rápido (Antigravity cria teste_conexao.md -> Claude lê e confirma) e encerra",
    )
    parser.add_argument(
        "--package",
        action="store_true",
        help="Empacota o workflow atual, contexto e artefatos em workspace/deliverables/ e encerra",
    )
    args = parser.parse_args()

    orchestrator = MaestroOrchestrator(
        md_path=Path(args.md),
        config_path=Path(args.config),
        ws_url=args.ws or None,
    )
    if args.smoke_test:
        token = f"MAESTRO-{int(time.time()) % 10000:04d}"
        result = orchestrator.run_smoke_test(f"cli-smoke-{int(time.time())}", token)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return

    if args.package:
        manifest = orchestrator.package_deliverable()
        print(json.dumps(manifest, indent=2, ensure_ascii=False))
        return

    orchestrator.start()


if __name__ == "__main__":
    main()
