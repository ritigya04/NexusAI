"""Deterministic log analysis.

Before any LLM sees a log, we extract verifiable facts with plain code: error lines, exception types,
HTTP status codes, stack frames, timestamps and repeated error signatures. These facts are cheap,
reproducible, and are what the investigation report cites as "verified facts". The LLM is only used to
interpret them.
"""

import re
from collections import Counter
from dataclasses import asdict, dataclass, field

MAX_LOG_CHARS = 200_000

_LEVEL = re.compile(r"\b(FATAL|CRITICAL|ERROR|ERR|SEVERE|PANIC|WARN(?:ING)?)\b", re.I)
_EXCEPTION = re.compile(r"\b([A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)*(?:Exception|Error|Fault))\b")
_HTTP_5XX = re.compile(r"\b(?:HTTP/\d(?:\.\d)?\s+|status[=:\s]+|code[=:\s]+)(5\d\d|429|4\d\d)\b", re.I)
_TIMESTAMP = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?")
_FRAME_PY = re.compile(r'File "([^"]+)", line (\d+)(?:, in (\S+))?')
_FRAME_JS = re.compile(r"at (?:(\S+) )?\(?((?:/|[A-Za-z]:\\)[^():]+|[\w./-]+\.(?:js|ts|tsx|jsx)):(\d+)(?::\d+)?\)?")
_EXIT = re.compile(r"exit(?:ed)?(?: with)?(?: code| status)?[:= ]+(\d+)", re.I)
_VOLATILE = re.compile(r"(0x[0-9a-f]+|\b[0-9a-f]{8}-[0-9a-f-]{27}\b|\b\d+(?:\.\d+)?\b|'[^']*'|\"[^\"]*\")", re.I)

# (category, keywords, weight). Specific signals (a SQLAlchemy pool error) outweigh generic ones ("timeout"),
# which appear in almost every failure mode.
CATEGORY_RULES: list[tuple[str, tuple[str, ...], float]] = [
    ("resources", ("outofmemory", "oom", "out of memory", "memory limit", "disk full", "no space left",
                   "cpu throttl", "killed"), 2.0),
    ("database", ("deadlock", "sqlstate", "psycopg", "sqlalchemy", "connection pool", "database", "postgres",
                  "mysql", "mongo", "too many connections", "relation does not exist", "integrity", "queuepool",
                  "pool timeout", "pool exhausted"), 2.0),
    ("network", ("timeout", "timed out", "econnrefused", "econnreset", "connection refused", "connection reset",
                 "dns", "getaddrinfo", "socket hang up", "502", "503", "504", "upstream"), 1.0),
    ("authentication", ("unauthorized", "401", "403", "forbidden", "invalid token", "expired token",
                        "permission denied", "access denied", "jwt"), 1.5),
    ("deployment", ("imagepullbackoff", "crashloopbackoff", "readiness probe", "liveness probe", "migration",
                    "rollout", "deploy", "build failed", "exit code", "helm", "manifest"), 1.5),
    ("configuration", ("missing environment", "env var", "not set", "keyerror", "config", "invalid value",
                       "no such file"), 1.5),
    ("dependency", ("modulenotfounderror", "cannot find module", "importerror", "version conflict",
                    "dependency", "package"), 1.5),
]


@dataclass
class ErrorSignature:
    signature: str
    example: str
    count: int
    level: str


@dataclass
class LogAnalysis:
    total_lines: int = 0
    error_lines: int = 0
    warning_lines: int = 0
    first_timestamp: str | None = None
    last_timestamp: str | None = None
    exception_types: list[str] = field(default_factory=list)
    http_statuses: dict[str, int] = field(default_factory=dict)
    exit_codes: list[str] = field(default_factory=list)
    stack_frames: list[str] = field(default_factory=list)
    top_errors: list[ErrorSignature] = field(default_factory=list)
    category: str = "unknown"
    category_scores: dict[str, float] = field(default_factory=dict)
    truncated: bool = False

    def to_dict(self) -> dict:
        return asdict(self)

    def facts(self) -> list[str]:
        """Human-readable verified facts, each derived directly from the log text."""
        out = [f"The log contains {self.total_lines} lines, {self.error_lines} at error level "
               f"and {self.warning_lines} at warning level."]
        if self.first_timestamp:
            out.append(f"Log timestamps span {self.first_timestamp} to {self.last_timestamp}.")
        if self.exception_types:
            out.append("Exception types observed: " + ", ".join(self.exception_types[:8]) + ".")
        if self.http_statuses:
            out.append("HTTP status codes observed: " + ", ".join(
                f"{k} (x{v})" for k, v in sorted(self.http_statuses.items())) + ".")
        if self.exit_codes:
            out.append("Process exit codes observed: " + ", ".join(self.exit_codes) + ".")
        for e in self.top_errors[:3]:
            out.append(f'Error repeated {e.count} time(s): "{e.example[:200]}"')
        if self.stack_frames:
            out.append("Top stack frame: " + self.stack_frames[0] + ".")
        return out


def normalize(line: str) -> str:
    line = _TIMESTAMP.sub("", line)
    return re.sub(r"\s+", " ", _VOLATILE.sub("#", line)).strip()[:200]


def categorize(text: str) -> tuple[str, dict[str, float]]:
    lower = text.lower()
    scores = {cat: round(sum(lower.count(k) for k in keys) * weight, 1) for cat, keys, weight in CATEGORY_RULES}
    scores = {k: v for k, v in scores.items() if v}
    if not scores:
        return "unknown", {}
    return max(scores, key=lambda k: scores[k]), scores


def analyze_logs(logs: str, description: str = "") -> LogAnalysis:
    result = LogAnalysis()
    if len(logs) > MAX_LOG_CHARS:
        logs, result.truncated = logs[-MAX_LOG_CHARS:], True  # keep the end: failures are usually last
    lines = logs.splitlines()
    result.total_lines = len(lines)
    signatures: Counter[str] = Counter()
    examples: dict[str, tuple[str, str]] = {}
    exceptions: Counter[str] = Counter()
    statuses: Counter[str] = Counter()
    exit_codes: list[str] = []
    frames: list[str] = []
    timestamps: list[str] = []

    for line in lines:
        if ts := _TIMESTAMP.search(line):
            timestamps.append(ts.group(0))
        level_match = _LEVEL.search(line)
        level = level_match.group(1).upper() if level_match else ""
        is_exc = bool(_EXCEPTION.search(line)) or "Traceback" in line
        if level.startswith("WARN"):
            result.warning_lines += 1
        elif level or is_exc:
            result.error_lines += 1
            sig = normalize(line)
            signatures[sig] += 1
            examples.setdefault(sig, (line.strip()[:300], level or "ERROR"))
        exceptions.update(_EXCEPTION.findall(line))
        statuses.update(m for m in _HTTP_5XX.findall(line))
        exit_codes.extend(c for c in _EXIT.findall(line) if c != "0")
        for m in _FRAME_PY.finditer(line):
            frames.append(f"{m.group(1)}:{m.group(2)}" + (f" in {m.group(3)}" if m.group(3) else ""))
        for m in _FRAME_JS.finditer(line):
            frames.append(f"{m.group(2)}:{m.group(3)}" + (f" in {m.group(1)}" if m.group(1) else ""))

    result.first_timestamp = timestamps[0] if timestamps else None
    result.last_timestamp = timestamps[-1] if timestamps else None
    result.exception_types = [e for e, _ in exceptions.most_common(10)]
    result.http_statuses = dict(statuses)
    result.exit_codes = list(dict.fromkeys(exit_codes))[:5]
    # Python tracebacks list the innermost frame last; show it first.
    result.stack_frames = list(dict.fromkeys(reversed(frames)))[:10]
    result.top_errors = [ErrorSignature(sig, examples[sig][0], n, examples[sig][1])
                         for sig, n in signatures.most_common(8)]
    result.category, result.category_scores = categorize(f"{description}\n{logs}")
    return result
