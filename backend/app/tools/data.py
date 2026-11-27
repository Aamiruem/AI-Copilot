"""Data-science tools: read-only SQL over SQLite files and CSV profiling, inside the workspace."""
import csv
import sqlite3
import statistics

from .base import ToolError, register, schema
from .files import safe_path

MAX_ROWS = 200


@register("sql_query", "Run a read-only SQL query against a SQLite database file in the workspace.",
          schema({"database": {"type": "string", "description": "e.g. data/sales.db"},
                  "query": {"type": "string"}}, ["database", "query"]), category="data")
def sql_query(ctx, database: str, query: str) -> str:
    path = safe_path(database, ctx, must_exist=True)
    stripped = query.strip().rstrip(";")
    if ";" in stripped:
        raise ToolError("Only a single statement is allowed.")
    if not stripped.lower().startswith(("select", "with", "pragma", "explain")):
        raise ToolError("Only read-only SELECT / WITH / PRAGMA / EXPLAIN queries are allowed.")
    try:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, timeout=5)
        try:
            cur = conn.execute(stripped)
            cols = [d[0] for d in cur.description or []]
            rows = cur.fetchmany(MAX_ROWS + 1)
        finally:
            conn.close()
    except sqlite3.Error as exc:
        raise ToolError(f"SQL error: {exc}") from exc
    more = len(rows) > MAX_ROWS
    rows = rows[:MAX_ROWS]
    lines = [" | ".join(cols), " | ".join("---" for _ in cols)]
    lines += [" | ".join("" if v is None else str(v) for v in r) for r in rows]
    return "\n".join(lines) + (f"\n...(first {MAX_ROWS} rows shown)" if more else f"\n({len(rows)} rows)")


@register("profile_csv", "Profile a CSV file in the workspace: columns, types, missing values and numeric stats.",
          schema({"path": {"type": "string"}}, ["path"]), category="data")
def profile_csv(ctx, path: str) -> str:
    file = safe_path(path, ctx, must_exist=True)
    with file.open(newline="", encoding="utf-8", errors="replace") as fh:
        reader = csv.DictReader(fh)
        cols = reader.fieldnames or []
        values: dict[str, list[str]] = {c: [] for c in cols}
        count = 0
        for row in reader:
            count += 1
            if count > 100_000:
                break
            for c in cols:
                values[c].append((row.get(c) or "").strip())
    if not cols:
        raise ToolError("CSV has no header row.")
    out = [f"File: {path}", f"Rows: {count}", f"Columns: {len(cols)}", ""]
    for c in cols:
        vals = values[c]
        missing = sum(1 for v in vals if v == "")
        nums = []
        for v in vals:
            try:
                nums.append(float(v))
            except ValueError:
                pass
        present = len(vals) - missing
        if nums and len(nums) >= 0.9 * max(present, 1):
            out.append(f"- {c}: numeric | missing {missing} | min {min(nums):g} | max {max(nums):g} | "
                       f"mean {statistics.fmean(nums):.4g} | median {statistics.median(nums):g}"
                       + (f" | std {statistics.stdev(nums):.4g}" if len(nums) > 1 else ""))
        else:
            uniq = len(set(vals))
            top = max(set(vals), key=vals.count) if vals else ""
            out.append(f"- {c}: text | missing {missing} | unique {uniq} | most common '{top[:40]}'")
    return "\n".join(out)
