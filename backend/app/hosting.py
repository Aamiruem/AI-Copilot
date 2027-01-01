"""Where the server runs. On Vercel several copies can run at once, each for at most five minutes per request, and only
/tmp can be written. Everywhere else one copy owns all running work."""
import os
from datetime import UTC, datetime, timedelta

SERVERLESS = bool(os.environ.get("VERCEL"))
LONGEST_REQUEST = timedelta(minutes=6)  # a little over Vercel's limit, so what is older has no copy behind it


def abandoned(column):
    """The rows a starting server may take over: all of them on one server, only long-silent ones between copies."""
    if SERVERLESS:
        return (column.is_(None)) | (column < datetime.now(UTC) - LONGEST_REQUEST)
    return True
