"""A real MCP server (official SDK, FastMCP) used by the integration tests.

stdio:  python mcp_test_server.py
http :  python mcp_test_server.py http <port>      (Streamable HTTP at http://127.0.0.1:<port>/mcp)
"""
import os
import sys
import time

from mcp.server.fastmcp import FastMCP

port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
server = FastMCP("aamir-test-server", host="127.0.0.1", port=port)


@server.tool()
def add(a: int, b: int) -> int:
    """Add two integers."""
    return a + b


@server.tool()
def fail(message: str) -> str:
    """Always raises, to exercise tool-error handling."""
    raise ValueError(message)


@server.tool()
def slow(seconds: float) -> str:
    """Sleep, to exercise timeouts."""
    time.sleep(seconds)
    return "finished"


@server.tool()
def read_env(name: str) -> str:
    """Return an environment variable of the server process (proves secrets are delivered)."""
    return os.environ.get(name, "<unset>")


@server.resource("config://greeting")
def greeting() -> str:
    """A static resource."""
    return "hello from the resource"


@server.prompt()
def review(topic: str) -> str:
    """A prompt template with one argument."""
    return f"Please review {topic} carefully."


if __name__ == "__main__":
    server.run(transport="streamable-http" if len(sys.argv) > 1 and sys.argv[1] == "http" else "stdio")
