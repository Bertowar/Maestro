---
workflow_id: wf-fin-01
title: Pipeline de Conciliação Financeira em Python
objective: Projetar, implementar e auditar um pipeline local em Python para ingestão de extratos CSV/PDF, normalização de lançamentos e validação contábil automatizada com execução paralela entre Antigravity e Claude.
orchestrator: Orquestrador Python Local
auto_dispatch: true
max_parallel_agents: 2
updated_at: 2026-12-07T13:19:40.336Z
---

# Fluxo de Tarefas

## [x] T-01 | Levantamento de requisitos e arquitetura modular
- agent: antigravity
- subagent: Arquiteto de Sistemas
- profile: arquiteto-sistemas
- status: completed
- progress: 100
- requires_approval: true
- approved: true
- attempts: 0
- max_attempts: 2
- depends_on: none
- expected_artifact: artifacts/arquitetura.md
- updated_at: 2026-12-07T11:12:00.000Z

### Prompt
Analise o objetivo do pipeline de conciliação financeira e defina a arquitetura de diretórios em Python, o contrato de dados das transações (data, descrição, valor decimal, categoria, hash de deduplicação) e a fronteira entre ingestão, normalização e validação.

### Output
Arquitetura definida em `artifacts/arquitetura.md`:
1. `ingest.py` — leitura incremental de extratos CSV e PDF com detecção de codificação UTF-8/Latin-1.
2. `normalize.py` — conversão de datas para ISO-8601, padronização monetária com `Decimal` e geração de chave SHA-256 para deduplicação.
3. `reconcile.py` — conferência entre saldo inicial, somatório de lançamentos e saldo final com tolerância zero.
Contrato de schema salvo no artefato esperado e pronto para implementação pelo próximo subagente.

### Checklist de Aprovação
- [x] Estrutura de módulos separada por responsabilidade (ingest, normalize, reconcile)
- [x] Valores monetários especificados com `Decimal` em vez de `float`
- [x] Execução 100% local sem dependência de APIs pagas

### Nota de Aprovação
Arquitetura validada. Prosseguir com a implementação do motor de ingestão e normalização no Claude.

---

## [ ] T-02 | Implementação do módulo de ingestão e normalização
- agent: antigravity
- subagent: Engenheiro Python
- status: running
- progress: 10
- requires_approval: true
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-01
- expected_artifact: artifacts/ingest_normalize.py
- updated_at: 2026-12-07T13:19:40.335Z

### Prompt
Com base na arquitetura definida em T-01, escreva `artifacts/ingest_normalize.py` em Python 3.11+ usando `Decimal` para precisão monetária, tratamento explícito de linhas malformadas e log estruturado de rejeições sem interromper o lote.

### Output
Módulo implementado em `artifacts/ingest_normalize.py` com tipagem estrita (`dataclasses` + `Decimal`):
- Leitura streaming de CSV com detecção automática de delimitador (`;` ou `,`).
- Normalização de valores negativos entre parênteses `(120,50)` e hash SHA-256 idempotente por transação.
- 14 casos de borda cobertos (linhas vazias, separador de milhar brasileiro, duplicatas exatas).

Pendências sinalizadas antes de avançar para os testes paralelos:
- [CONFIRMAR: Qual tolerância máxima de arredondamento (ex: R$ 0,00 ou R$ 0,01) deve ser aceita na conciliação de T-03?]
- [CONFIRMAR: Extratos bancários podem vir com cabeçalhos em inglês além de português (`data`, `descricao`, `valor`)?]

Ao responder e aprovar esta etapa, T-03 (Antigravity) e T-04 (Claude) serão disparadas em paralelo automaticamente.

### Checklist de Aprovação
- [x] Artefato `artifacts/ingest_normalize.py` existe no disco e usa `Decimal`
- [x] Regras de tolerância e idioma dos cabeçalhos confirmadas abaixo
- [ ] Nenhum dado sensível ou chamada externa embutida no código

### Nota de Aprovação
Escalonamento resolvido: redirecionada de Claude para Antigravity com contador zerado.

---

## [ ] T-03 | Validador contábil e suíte de testes pytest
- agent: antigravity
- subagent: Engenheiro de QA e Testes
- profile: qa-testes
- status: pending
- progress: 0
- requires_approval: false
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-02
- parallel_group: validacao-paralela
- expected_artifact: artifacts/reconcile_tests.py
- updated_at: 2026-12-07T11:24:00.000Z

### Prompt
Em paralelo com a auditoria de T-04, implemente o validador contábil e a suíte de testes pytest em `artifacts/reconcile_tests.py` com fixtures de extratos reais, verificando precisão decimal, idempotência de deduplicação e relatório de divergências.

### Output
_Ainda sem saída registrada._

---

## [ ] T-04 | Auditoria de segurança, streaming e performance
- agent: claude
- subagent: Revisor de Segurança
- profile: revisor-seguranca
- status: pending
- progress: 0
- requires_approval: false
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-02
- parallel_group: validacao-paralela
- expected_artifact: artifacts/auditoria_seguranca.md
- updated_at: 2026-12-07T11:24:00.000Z

### Prompt
Em paralelo com os testes de T-03, audite `artifacts/ingest_normalize.py` quanto a path traversal, limites de memória em lotes grandes (streaming por geradores) e sanitização de CSV contra fórmulas maliciosas, registrando o parecer em `artifacts/auditoria_seguranca.md`.

### Output
_Ainda sem saída registrada._

---

## [ ] T-05 | Consolidação final e pacote executável local
- agent: antigravity
- subagent: Engenheiro de Release
- profile: copywriter-tecnico
- status: pending
- progress: 0
- requires_approval: true
- approved: false
- attempts: 0
- max_attempts: 2
- depends_on: T-03, T-04
- expected_artifact: artifacts/relatorio_final.md
- updated_at: 2026-12-07T11:24:00.000Z

### Prompt
Consolide os resultados paralelos de T-03 (testes e reconciliação) e T-04 (auditoria de segurança), aplique os ajustes finais de empacotamento e gere o relatório executivo em `artifacts/relatorio_final.md` para aprovação final do usuário.

### Output
_Ainda sem saída registrada._

### Checklist de Aprovação
- [ ] Testes pytest de T-03 validados sem regressões
- [ ] Achados críticos da auditoria de segurança (T-04) endereçados
- [ ] Guia de execução local revisado e sem tags `[CONFIRMAR]` pendentes
