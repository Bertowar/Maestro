---
workflow_id: wf-bu6fc
title: Validar agendamento local e decomposição automática.
objective: Validar agendamento local e decomposição automática.
orchestrator: Orquestrador Python Local
auto_dispatch: true
max_parallel_agents: 2
draft_mode: true
updated_at: 2026-12-07T13:49:31.273Z
---

# Fluxo de Tarefas

## [ ] T-01 | Especificação técnica e contratos de entrada/saída
- agent: antigravity
- subagent: Arquiteto de Sistemas
- profile: arquiteto-sistemas
- status: running
- progress: 10
- requires_approval: true
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: none
- expected_artifact: artifacts/wf-bu6fc_arquitetura.md
- updated_at: 2026-12-07T13:49:31.272Z

### Prompt
Analise o objetivo abaixo e defina a arquitetura dos módulos Python, esquemas de entrada/saída e estratégia de tratamento de erros:

Validar agendamento local e decomposição automática.

### Output
_Aguardando resposta do Antigravity local..._

### Checklist de Aprovação
- [ ] Contratos de entrada e saída estão claros e completos
- [ ] Nenhum dado foi inventado (dúvidas marcadas com [CONFIRMAR])
- [ ] Artefato de arquitetura existe no disco

---

## [ ] T-02 | Implementação do núcleo de processamento em Python
- agent: claude
- subagent: Engenheiro Python Sênior
- profile: engenheiro-python
- status: pending
- progress: 0
- requires_approval: true
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-01
- parallel_group: execucao-paralela
- expected_artifact: artifacts/wf-bu6fc_core.py
- updated_at: 2026-12-07T13:49:31.272Z

### Prompt
Implemente os módulos Python definidos em T-01 para atender integralmente:

Validar agendamento local e decomposição automática.

Inclua tipagem estrita, logs estruturados e execução 100% local.

### Output
_Ainda sem saída registrada._

### Checklist de Aprovação
- [ ] Execução 100% local sem chamadas a APIs de nuvem
- [ ] Tratamento de erros e tipagem conferidos
- [ ] Código salvo no artefato esperado em disco

---

## [ ] T-03 | Suíte de testes pytest e fixtures de validação
- agent: antigravity
- subagent: Engenheiro de QA e Testes
- profile: qa-testes
- status: pending
- progress: 0
- requires_approval: false
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-01
- parallel_group: execucao-paralela
- expected_artifact: artifacts/wf-bu6fc_tests.py
- updated_at: 2026-12-07T13:49:31.272Z

### Prompt
Crie a suíte pytest e fixtures de dados para validar casos de borda, integridade de saída e desempenho de:

Validar agendamento local e decomposição automática.

### Output
_Ainda sem saída registrada._

---

## [ ] T-04 | Integração final, auditoria de segurança e guia local
- agent: claude
- subagent: Revisor de Segurança e Qualidade
- profile: revisor-seguranca
- status: pending
- progress: 0
- requires_approval: true
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-02, T-03
- expected_artifact: artifacts/wf-bu6fc_entrega.md
- updated_at: 2026-12-07T13:49:31.272Z

### Prompt
Integre o código de T-02 com os testes de T-03, execute revisão de segurança e redija o guia de execução local.

### Output
_Ainda sem saída registrada._

### Checklist de Aprovação
- [ ] Sem chaves, segredos ou caminhos indevidos expostos
- [ ] Guia de execução local reproduzível no PC
- [ ] Todos os critérios do objetivo foram atendidos
