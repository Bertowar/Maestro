"""Módulo de ingestão e normalização financeira (T-02 — gerado localmente pelo Claude)."""

from __future__ import annotations

import csv
import hashlib
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Iterator


@dataclass(frozen=True)
class NormalizedTransaction:
    booking_date: str
    description: str
    amount: Decimal
    dedup_hash: str


def normalize_amount(raw: str) -> Decimal:
    cleaned = raw.strip().replace("R$", "").replace(" ", "")
    negative = cleaned.startswith("(") and cleaned.endswith(")")
    if negative:
        cleaned = cleaned[1:-1]
    if "," in cleaned and "." in cleaned:
        cleaned = cleaned.replace(".", "").replace(",", ".")
    elif "," in cleaned:
        cleaned = cleaned.replace(",", ".")
    value = Decimal(cleaned)
    return -abs(value) if negative else value


def normalize_date(raw: str) -> str:
    value = raw.strip()
    for fmt in ("%d/%m/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    raise ValueError(f"Formato de data não suportado: {raw!r}")


def stream_csv_transactions(csv_path: Path) -> Iterator[NormalizedTransaction]:
    raw_text = csv_path.read_text(encoding="utf-8-sig")
    dialect = csv.Sniffer().sniff(raw_text[:2048], delimiters=";,")
    reader = csv.DictReader(raw_text.splitlines(), dialect=dialect)
    for row in reader:
        booking_date = normalize_date(row["data"])
        description = " ".join(row["descricao"].split())
        amount = normalize_amount(row["valor"])
        dedup_hash = hashlib.sha256(f"{booking_date}|{description}|{amount}".encode("utf-8")).hexdigest()
        yield NormalizedTransaction(
            booking_date=booking_date,
            description=description,
            amount=amount,
            dedup_hash=dedup_hash,
        )
