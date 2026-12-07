# Arquitetura Modular — Pipeline de Conciliação Financeira (T-01)

## Estrutura de Módulos
- `pipeline/ingest.py`: leitura incremental em streaming de CSV/PDF com autodetecção UTF-8/Latin-1 e delimitador (`;` ou `,`).
- `pipeline/normalize.py`: normalização de datas para ISO-8601 (`YYYY-MM-DD`), valores monetários com `Decimal` e chave SHA-256 idempotente por lançamento.
- `pipeline/reconcile.py`: conferência de saldo inicial + somatório de movimentações = saldo final com relatório estruturado de divergências.

## Contrato de Transação
```python
@dataclass(frozen=True)
class Transaction:
    booking_date: str   # ISO-8601
    description: str
    amount: Decimal     # 2 casas decimais
    category: str
    dedup_hash: str     # SHA-256
```
