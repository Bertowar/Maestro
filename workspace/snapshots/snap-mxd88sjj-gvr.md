---
workflow_id: wf-fin-01
title: Pipeline de Conciliação Financeira em Python
objective: Projetar, implementar e auditar um pipeline local em Python para ingestão de extratos CSV/PDF, normalização de lançamentos e validação contábil automatizada com execução paralela entre Antigravity e Claude.
orchestrator: Orquestrador Python Local
auto_dispatch: true
max_parallel_agents: 2
updated_at: 2026-12-07T12:08:54.648Z
---

# Fluxo de Tarefas

## [x] T-01 | Levantamento de requisitos e arquitetura modular
- agent: antigravity
- subagent: Arquiteto de Sistemas
- status: completed
- progress: 100
- requires_approval: true
- approved: true
- depends_on: none
- updated_at: 2026-12-07T11:12:00.000Z

### Prompt
Analise o objetivo do pipeline de conciliação financeira e defina a arquitetura de diretórios em Python, o contrato de dados das transações (data, descrição, valor decimal, categoria, hash de deduplicação) e a fronteira entre ingestão, normalização e validação.

### Output
Arquitetura definida em `pipeline/`:
1. `ingest.py` — leitura incremental de extratos CSV e PDF com detecção de codificação UTF-8/Latin-1.
2. `normalize.py` — conversão de datas para ISO-8601, padronização monetária com `Decimal` e geração de chave SHA-256 para deduplicação.
3. `reconcile.py` — conferência entre saldo inicial, somatório de lançamentos e saldo final com tolerância zero.
Contrato de schema salvo e pronto para implementação pelo próximo subagente.

### Nota de Aprovação
Arquitetura validada. Prosseguir com a implementação do motor de ingestão e normalização no Claude.

---

## [x] T-02 | Implementação do módulo de ingestão e normalização
- agent: claude
- subagent: Engenheiro Python
- status: completed
- progress: 100
- requires_approval: true
- approved: true
- depends_on: T-01
- updated_at: 2026-12-07T12:08:54.645Z

### Prompt
Com base na arquitetura definida em T-01, escreva `pipeline/ingest.py` e `pipeline/normalize.py` em Python 3.11+ usando `Decimal` para precisão monetária, tratamento explícito de linhas malformadas e log estruturado de rejeições sem interromper o lote.

### Output
Módulos implementados com tipagem estrita (`dataclasses` + `Decimal`):
- `ingest.py` processa lotes CSV com detecção automática de delimitador (`;` ou `,`) e encodificação.
- `normalize.py` converte formatos `DD/MM/YYYY` e `YYYY-MM-DD`, normaliza valores negativos entre parênteses `(120,50)` e gera hash idempotente por transação.
- 14 casos de borda cobertos (linhas vazias, separador de milhar brasileiro, duplicatas exatas).
Ao aprovar esta etapa, T-03 (Antigravity) e T-04 (Claude) serão disparadas em paralelo automaticamente.

### Nota de Aprovação
OK

---

## [ ] T-03 | Validador contábil e suíte de testes pytest
- agent: antigravity
- subagent: Engenheiro de QA e Testes
- status: running
- progress: 10
- requires_approval: false
- approved: false
- depends_on: T-02
- parallel_group: validacao-paralela
- updated_at: 2026-12-07T12:08:54.647Z

### Prompt
Em paralelo com a auditoria de T-04, implemente `pipeline/reconcile.py` e a suíte de testes `tests/test_pipeline.py` com fixtures de extratos reais, verificando precisão decimal, idempotência de deduplicação e relatório de divergências.

### Output
_Ainda sem saída registrada._

---

## [ ] T-04 | Auditoria de segurança, streaming e performance
- agent: claude
- subagent: Revisor de Segurança
- status: running
- progress: 10
- requires_approval: false
- approved: false
- depends_on: T-02
- parallel_group: validacao-paralela
- updated_at: 2026-12-07T12:08:54.648Z

### Prompt
Em paralelo com os testes de T-03, audite `ingest.py` e `normalize.py` quanto a path traversal, limites de memória em lotes grandes (streaming por geradores) e sanitização de CSV contra fórmulas maliciosas.

### Output
_Ainda sem saída registrada._

---

## [ ] T-05 | Consolidação final e pacote executável local
- agent: antigravity
- subagent: Engenheiro de Release
- status: pending
- progress: 0
- requires_approval: true
- approved: false
- depends_on: T-03, T-04
- updated_at: 2026-12-07T11:24:00.000Z

### Prompt
Consolide os resultados paralelos de T-03 (testes e reconciliação) e T-04 (auditoria de segurança), aplique os ajustes finais de empacotamento e gere o relatório executivo para aprovação final do usuário.

### Output
_Ainda sem saída registrada._
