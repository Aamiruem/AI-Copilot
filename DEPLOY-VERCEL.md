# The online app on Vercel

| Part | Vercel project | Folder | Address |
|---|---|---|---|
| Website | `ai-copilot-7jkj` (main) and `ai-copilot` | `frontend` | https://ai-copilot-7jkj.vercel.app |
| Server (FastAPI) | `autopilot-api` | `backend` | https://autopilot-api-one.vercel.app |
| Database (PostgreSQL) | `autopilot-db`, Neon, free plan | | connected to `autopilot-api` |

**Updates:** every push to `main` deploys by itself. The server is only published when its code loads
(`buildCommand` in `backend/vercel.json`), so the working version stays online otherwise.

**First account:** while the database has no account, creating one needs the private link
`https://ai-copilot-7jkj.vercel.app/register#setup=<OWNER_SETUP_CODE>`. That account becomes the Super Admin.

**Settings** are environment variables of `autopilot-api`: `DATABASE_URL` (set by Neon), `JWT_SECRET`, `SECRETS_KEY`,
`CRON_SECRET`, `OWNER_SETUP_CODE`, `LLM_*`, `CORS_ORIGINS` (every website address that may use the server). Redeploy after
a change. Keep `SECRETS_KEY`: saved passwords and tokens cannot be read without it.

**Scheduled work:** `.github/workflows/live-check.yml` wakes the server every 30 minutes, so a scheduled post, reminder
or workflow can run up to about half an hour late while nobody has the app open.

**Limits of the free plans**

- One request may take at most 5 minutes, and an upload at most 4.5 MB.
- Files written on the server are temporary. What must stay belongs in the database.
- Vercel's free plan has a monthly allowance of server time. An open app tab uses it, and so does a PC that stays linked
  to the online server day and night. Check **Usage** in Vercel; when the allowance is used up, the server pauses.
- PC control always needs that PC to be on.

**Going back to an earlier version:** `vercel rollback <deployment address>`, later `vercel promote <deployment address>`.
