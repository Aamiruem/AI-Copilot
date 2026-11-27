import sqlite3

import pytest

from app.config import settings
from app.tools import REGISTRY, ToolContext, ToolError, invoke
from app.tools.files import safe_path, user_root
from app.tools.utility import safe_eval
from app.tools.web import check_url


async def run(db, name, **args):
    return await invoke(REGISTRY[name], args, ToolContext(db, agent="test"))


@pytest.mark.parametrize("bad", ["../secret.txt", "a/../../x", "/etc/passwd", "C:/Windows/win.ini", ".runs/x.py"])
def test_path_traversal_blocked(bad):
    with pytest.raises(ToolError):
        safe_path(bad)


async def test_write_read_list_roundtrip(db):
    assert "Created" in await run(db, "write_file", path="notes/hello.txt", content="hi there")
    assert await run(db, "read_file", path="notes/hello.txt") == "hi there"
    assert "notes/hello.txt" in await run(db, "list_files", path="notes")


async def test_argument_validation(db):
    with pytest.raises(ToolError, match="Missing required"):
        await run(db, "read_file")
    with pytest.raises(ToolError, match="must be one of"):
        await run(db, "list_tasks", status="bogus")


def test_calculator_is_safe():
    assert safe_eval("2**10 + sqrt(16)") == 1028
    for evil in ["__import__('os').system('x')", "open('f')", "(1).__class__", "9**9**9"]:
        with pytest.raises(ToolError):
            safe_eval(evil)


@pytest.mark.parametrize("url", ["http://127.0.0.1:8000/health", "http://localhost/", "http://169.254.169.254/latest",
                                 "http://10.0.0.5/", "file:///etc/passwd", "ftp://example.com"])
def test_ssrf_protection(url):
    with pytest.raises(ToolError):
        check_url(url)


async def test_security_scan_finds_issues(db):
    await run(db, "write_file", path="scan/app.py", content=(
        'API_KEY = "sk_live_1234567890abcdef"\n'
        "import subprocess\nsubprocess.run(cmd, shell=True)\n"
        "result = eval(user_input)\n"))
    report = await run(db, "security_scan", path="scan")
    assert "Hard-coded secret" in report and "Shell injection" in report and "Dynamic code" in report


async def test_sql_query_is_read_only(db):
    path = user_root(None) / "shop.db"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE IF NOT EXISTS orders (id INTEGER, total REAL)")
    conn.execute("INSERT INTO orders VALUES (1, 9.5), (2, 20.0)")
    conn.commit()
    conn.close()
    out = await run(db, "sql_query", database="shop.db", query="SELECT COUNT(*) AS n, SUM(total) AS s FROM orders")
    assert "29.5" in out
    with pytest.raises(ToolError):
        await run(db, "sql_query", database="shop.db", query="DELETE FROM orders")
    with pytest.raises(ToolError):
        await run(db, "sql_query", database="shop.db", query="SELECT 1; DROP TABLE orders")


async def test_profile_csv(db):
    await run(db, "write_file", path="d.csv", content="name,score\na,1\nb,3\nc,\n")
    out = await run(db, "profile_csv", path="d.csv")
    assert "Rows: 3" in out and "score: numeric" in out


async def test_run_python_subprocess(db):
    out = await run(db, "run_python", code="print(sum(range(10)))")
    assert "exit_code: 0" in out and "45" in out


async def test_tasks_and_email_draft(db):
    assert "Task created" in await run(db, "create_task", title="Call supplier", priority="high")
    assert "Call supplier" in await run(db, "list_tasks")
    assert "Not sent" in await run(db, "draft_email", to="a@example.com", subject="Hi", body="Hello")
    with pytest.raises(ToolError):
        await run(db, "draft_email", to="not-an-email", subject="Hi", body="x")
