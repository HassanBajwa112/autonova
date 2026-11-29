"""
AutoNova fraud detection (SRS use case 4.1.1).

Two cooperating parts, using only the Python standard library:

1. An Isolation Forest (Liu, Ting & Zhou, 2008) trained on recent transaction history. It is an
   unsupervised anomaly detector: it needs no labelled fraud examples, and isolates unusual
   transactions in fewer random splits than ordinary ones.
2. Domain rules that turn the numbers into plain-language reasons an admin can act on, and that
   still work when there is little history (a fresh system).

The final score (0 = normal, 1 = very suspicious) blends both.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Optional

FEATURES = [
    "account_age_days",
    "events_24h",
    "events_7d",
    "vehicle_age_hours",
    "vehicle_transfers_30d",
    "counterparty_age_days",
    "off_hours",
]

FLAG_THRESHOLD = 0.6

# Typical, honest behaviour. Used to seed the forest so a brand-new system still has a baseline,
# then topped up with real history as it accumulates.
_BASELINE_PROFILES = [
    # account_age_days, events_24h, events_7d, vehicle_age_hours, vehicle_transfers_30d, counterparty_age_days, off_hours
    (45, 1, 2, 0, 0, 45, 0),
    (200, 1, 3, 4000, 1, 150, 0),
    (90, 2, 4, 900, 1, 60, 0),
    (400, 1, 1, 12000, 0, 300, 0),
    (20, 1, 2, 300, 1, 25, 0),
    (150, 2, 3, 2500, 1, 120, 0),
]


def _baseline(rng: random.Random, n: int = 240) -> list[list[float]]:
    rows = []
    for i in range(n):
        p = _BASELINE_PROFILES[i % len(_BASELINE_PROFILES)]
        rows.append(
            [
                max(0.0, p[0] * rng.uniform(0.6, 1.5)),
                max(1.0, round(p[1] + rng.choice([0, 0, 1]))),
                max(1.0, round(p[2] + rng.choice([0, 1, 1]))),
                max(0.0, p[3] * rng.uniform(0.5, 1.6)),
                float(max(0, p[4] + rng.choice([0, 0, 0, 1]))),
                max(0.0, p[5] * rng.uniform(0.6, 1.5)),
                1.0 if rng.random() < 0.04 else 0.0,
            ]
        )
    return rows


def _c(n: int) -> float:
    """Average path length of an unsuccessful search in a binary search tree of n nodes."""
    if n <= 1:
        return 0.0
    return 2.0 * (math.log(n - 1) + 0.5772156649) - 2.0 * (n - 1) / n


@dataclass
class _Node:
    feature: int = -1
    split: float = 0.0
    left: Optional["_Node"] = None
    right: Optional["_Node"] = None
    size: int = 0


def _build(rows: list[list[float]], depth: int, limit: int, rng: random.Random) -> _Node:
    if depth >= limit or len(rows) <= 1:
        return _Node(size=len(rows))
    candidates = [f for f in range(len(FEATURES)) if min(r[f] for r in rows) < max(r[f] for r in rows)]
    if not candidates:
        return _Node(size=len(rows))
    f = rng.choice(candidates)
    lo, hi = min(r[f] for r in rows), max(r[f] for r in rows)
    split = rng.uniform(lo, hi)
    left = [r for r in rows if r[f] < split]
    right = [r for r in rows if r[f] >= split]
    return _Node(f, split, _build(left, depth + 1, limit, rng), _build(right, depth + 1, limit, rng), len(rows))


def _path(node: _Node, x: list[float], depth: int = 0) -> float:
    if node.left is None or node.right is None:
        return depth + _c(node.size)
    return _path(node.left if x[node.feature] < node.split else node.right, x, depth + 1)


class IsolationForest:
    def __init__(self, trees: int = 100, sample_size: int = 256, seed: int = 7):
        self.trees_n = trees
        self.sample_size = sample_size
        self.seed = seed
        self.trees: list[_Node] = []
        self.psi = 0

    def fit(self, rows: list[list[float]]) -> "IsolationForest":
        rng = random.Random(self.seed)  # fixed seed: the same data always gives the same score
        self.psi = min(self.sample_size, len(rows))
        limit = max(1, math.ceil(math.log2(max(self.psi, 2))))
        self.trees = [_build(rng.sample(rows, self.psi), 0, limit, rng) for _ in range(self.trees_n)]
        return self

    def score(self, x: list[float]) -> float:
        """Anomaly score in (0, 1]: ~0.5 is ordinary, approaching 1 is highly anomalous."""
        mean_path = sum(_path(t, x) for t in self.trees) / len(self.trees)
        return 2.0 ** (-mean_path / _c(self.psi))


@dataclass
class Result:
    score: float
    reasons: list[str] = field(default_factory=list)
    engine: str = "isolation-forest"

    @property
    def flagged(self) -> bool:
        return self.score >= FLAG_THRESHOLD

    @property
    def level(self) -> str:
        return "high" if self.score >= 0.8 else "medium" if self.score >= FLAG_THRESHOLD else "low"

    def to_dict(self) -> dict:
        return {
            "score": round(self.score, 4),
            "level": self.level,
            "flagged": self.flagged,
            "reasons": self.reasons,
            "engine": self.engine,
        }


def rule_signals(kind: str, f: dict) -> tuple[float, list[str]]:
    """Plain-language red flags, each with a weight. Weights add up (capped at 1)."""
    total, reasons = 0.0, []

    def add(weight: float, text: str) -> None:
        nonlocal total
        total += weight
        reasons.append(text)

    transfer = kind.startswith("transfer")
    if transfer and f["vehicle_age_hours"] < 24:
        add(0.35, "Vehicle transferred within 24 hours of being registered")
    elif transfer and f["vehicle_age_hours"] < 72:
        add(0.15, "Vehicle transferred within 3 days of being registered")
    if transfer and f["vehicle_transfers_30d"] >= 3:
        add(0.35, f"Vehicle changed hands {int(f['vehicle_transfers_30d'])} times in 30 days")
    if f["events_24h"] >= 5:
        add(0.3, f"{int(f['events_24h'])} transactions from one wallet in 24 hours")
    elif f["events_24h"] >= 3:
        add(0.15, f"{int(f['events_24h'])} transactions from one wallet in 24 hours")
    if f["events_7d"] >= 12:
        add(0.15, f"{int(f['events_7d'])} transactions from one wallet in a week")
    if f["account_age_days"] < 1:
        add(0.2, "Account created less than a day ago")
    if transfer and f["counterparty_age_days"] < 1:
        add(0.25, "Buyer's account was created less than a day ago")
    if f["off_hours"] >= 1:
        add(0.12, "Made between midnight and 5 am (Pakistan time)")
    return min(1.0, total), reasons


def _robust_reasons(x: list[float], rows: list[list[float]], limit: int = 2) -> list[str]:
    """Explain the model's score with the features that stand furthest from the usual range."""
    labels = {
        0: "unusually new account",
        1: "unusually many transactions in 24 hours",
        2: "unusually many transactions in a week",
        3: "unusual time since registration",
        4: "unusually many transfers of this vehicle",
        5: "unusual counterparty account age",
    }
    scored = []
    for i, label in labels.items():
        col = sorted(r[i] for r in rows)
        med = col[len(col) // 2]
        mad = sorted(abs(v - med) for v in col)[len(col) // 2] or max(1.0, abs(med) * 0.1)
        z = abs(x[i] - med) / (1.4826 * mad)
        if z > 3.5:
            scored.append((z, label))
    scored.sort(reverse=True)
    return [f"Pattern differs from normal activity: {label}" for _, label in scored[:limit]]


def score_event(kind: str, features: dict, history: list[dict]) -> Result:
    x = [float(features.get(name, 0)) for name in FEATURES]
    rng = random.Random(11)
    rows = _baseline(rng)
    for h in history[-500:]:
        try:
            rows.append([float(h.get(name, 0)) for name in FEATURES])
        except (TypeError, ValueError):
            continue

    forest = IsolationForest().fit(rows)
    raw = forest.score(x)
    iso = min(1.0, max(0.0, (raw - 0.5) / 0.3))

    rule, reasons = rule_signals(kind, features)
    score = min(1.0, 0.45 * iso + 0.55 * rule + (0.1 if iso > 0.8 and rule > 0.3 else 0.0))
    if iso >= 0.7:
        reasons += _robust_reasons(x, rows)
    return Result(score=score, reasons=reasons[:5])
