# Ficha de Contexto Global — Maestro MD

## Projeto
Pipeline de Conciliação Financeira Local em Python (uso interno para conferência diária de extratos bancários CSV e PDF).

## Objetivo e Escopo
Ler extratos locais em lote, padronizar datas e valores monetários com precisão decimal exata e produzir relatório de divergências sem intervenção manual repetitiva.

## Stack e Ambiente Local
- Python 3.11+ rodando localmente na estação de trabalho (sem servidores externos).
- Agentes de IA locais: Antigravity (arquitetura, QA e empacotamento) e Claude (implementação core e revisão de segurança).
- Dependências mínimas: biblioteca padrão (`csv`, `decimal`, `hashlib`, `pathlib`, `dataclasses`) + `pytest` para testes.

## Regras e Convenções
- Toda quantia monetária deve usar `decimal.Decimal` — nunca `float`.
- Toda tarefa com `expected_artifact` só termina quando o arquivo real existe no disco e não está vazio.
- Se faltar qualquer regra de negócio, formato de entrada ou tolerância, NÃO invente: sinalize explicitamente com `[CONFIRMAR: sua pergunta objetiva]`.

## O que NÃO fazer (Restrições)
- Não chamar APIs pagas de IA em nuvem nem enviar extratos financeiros para serviços externos.
- Não apagar arquivos originais de extratos ou sobrescrever histórico sem snapshot prévio.
- Não embutir senhas, tokens ou dados bancários reais em código ou arquivos `.md`.

## Fatos Confirmados pelo Usuário
- A arquitetura modular em `pipeline/` (`ingest.py`, `normalize.py`, `reconcile.py`) foi aprovada na etapa T-01.
