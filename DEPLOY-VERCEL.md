# The online app on Vercel

| Part | Vercel project | Folder | Address |
|---|---|---|---|
| Website | `ai-copilot-7jkj` (main) and `ai-copilot` | `frontend` | https://ai-copilot-7jkj.vercel.app |
| Server (FastAPI) | `autopilot-api` | `backend` | https://autopilot-api-one.vercel.app |
| Database (PostgreSQL) | `autopilot-db`, Neon, free plan | | connected to `autopilot-api` |

**Updates:** every push to `main` deploys by itself. The server is only published when its code loads
(`buildCommand` in `backend/vercel.json`), so the working version stays online otherwise.

**Accounts:** anybody can sign up with a name, email and password and gets a normal account. The owner (Super Admin) is
whoever uses `OWNER_SETUP_CODE` first: open `https://ai-copilot-7jkj.vercel.app/register#setup=<OWNER_SETUP_CODE>`
before or after signing up, or paste the code in **Profile**. It works once.

**Without an account:** `ALLOW_GUESTS=true` shows "Continue without an account" on the sign-in page. Each visitor gets a
private, temporary account that is deleted after signing out (or 14 days without a visit). Mail, calls, publishing,
scans, connections, running code and computer control need a real account (`backend/app/security/guests.py`). Guests use
the server's AI key, so they are limited per minute and per day. Set it to `false` and redeploy to switch guests off.

**Sign in with Google:** needs `PUBLIC_API_URL=https://autopilot-api-one.vercel.app`. In Google Cloud Console create an
OAuth client of type *Web application* with the redirect address
`https://autopilot-api-one.vercel.app/api/auth/oauth/google/callback`, then paste its client ID and secret in
**Admin → Sign-in options** as the Super Admin.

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
