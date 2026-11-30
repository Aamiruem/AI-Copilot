# Deploying the frontend on Vercel

**What can go on Vercel:** only the **React frontend** (a static Vite build). It is a single-page app that talks
to the backend over HTTPS, so it works as a static site.

**What cannot go on Vercel:** the **FastAPI backend**. It runs long-lived background workers (the job queue, the
workflow/support/social/Jarvis schedulers), WebSockets, and a persistent database. Vercel's serverless functions are
short-lived, stateless and have an ephemeral filesystem, so the backend must stay on a real server — Render (the
included `render.yaml`), Railway, Fly.io, or any VM/container host. Deploy the backend there first and note its URL.

## 1. Deploy the backend (once)

Use the existing `render.yaml` (one click: the "Deploy to Render" button in `README.md`), or any host that can run
`uvicorn app.main:app`. After it is live, copy the API URL, e.g. `https://aamir-ai-api.onrender.com`.

## 2. Create the Vercel project (frontend)

1. Push this repo to GitHub (your editor already auto-commits).
2. In Vercel: **Add New → Project → Import** this GitHub repo.
3. **Root Directory:** set it to `frontend` (this repo has the backend in it too; `frontend/vercel.json` holds the
   build settings — framework Vite, `npm ci`, output `dist`, and the single-page-app rewrite).
4. **Environment Variables** (Production and Preview):

   | Name | Value | Needed |
   |---|---|---|
   | `VITE_API_BASE` | your backend URL, e.g. `https://aamir-ai-api.onrender.com` | **required** — without it the app calls `127.0.0.1:8000` and every request fails |
   | `VITE_SITE_URL` | your Vercel URL, e.g. `https://your-app.vercel.app` | optional — enables `sitemap.xml`, canonical URLs and Open Graph |
   | `VITE_GOOGLE_SITE_VERIFICATION` | Search Console tag value | optional |

   These are **build-time** variables, so after changing one you must **redeploy**.
5. **Deploy.**

## 3. Point the backend at the Vercel domain (required, or the browser blocks API calls)

On the **backend** host, set its CORS allow-list to include the Vercel domain, then redeploy the backend:

```
CORS_ORIGINS=https://your-app.vercel.app
```

(Include your custom domain too if you add one, comma-separated.) If you use "Continue with Google", also update the
OAuth redirect/base to the backend's own public URL and add the Vercel origin in Google Cloud Console.

## 4. Verify

- Open the Vercel URL → the public site loads; deep links like `/features` and `/app/jarvis` work (the SPA rewrite
  serves `index.html` for them, while `robots.txt`, `sitemap.xml` and assets are served directly).
- Create the first account (it becomes Super Admin) → the dashboard, JARVIS, Command/Control Center and the rest load.
- If API calls fail in the browser console with CORS or `ERR_CONNECTION` errors, re-check `VITE_API_BASE` (step 2) and
  `CORS_ORIGINS` (step 3).

## CLI alternative

From the `frontend` folder, with the Vercel CLI installed and logged in (`npm i -g vercel`, `vercel login`):

```
cd frontend
vercel link          # pick/create the project, set Root Directory to the current folder
vercel env add VITE_API_BASE production      # paste the backend URL
vercel --prod
```
