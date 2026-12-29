import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Check, ExternalLink, PlugZap, RefreshCw, Send, Sparkles, Trash2, Wand2 } from "lucide-react";
import { api, type EngagementPrediction, type SocialConnector, type SocialPost } from "./api";
import { autopilot, type AutopilotPost, type AutopilotSocial } from "./bridge";
import { errorText, NoticeBar, type Notice, useAsk, usePolling, when } from "./ui";

const LOCAL_PLATFORMS = ["linkedin", "x", "instagram", "youtube", "discord", "slack"];
const PRACTICE = "conn-local-sim";
const HOOK_LABEL: Record<string, string> = { discord: "Discord", slack: "Slack", webhook: "Zapier / n8n / Make" };
const LIVE = ["success", "pending", "verification_required"]; // Autopilot's words for a post that has gone out
const STATUS: Record<string, string> = {
  success: "Published",
  pending: "Sent, being checked",
  verification_required: "Sent, please check it",
  pending_approval: "Waiting for you",
  scheduled: "Scheduled",
  failed: "Not sent",
};
const statusOf = (p: AutopilotPost) =>
  p.status === "scheduled" ? `Scheduled for ${when(p.scheduled_at)}` : (STATUS[p.status] ?? p.status_label);

const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nextAt = (hour: number) => {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= Date.now() + 120_000) d.setDate(d.getDate() + 1);
  return d;
};

export const SocialStudio: React.FC = () => {
  const [dialog, ask] = useAsk();
  const [notice, setNotice] = useState<Notice>(null);
  const fail = (e: unknown, text: string) => setNotice({ text: errorText(e, text), bad: true });

  // real accounts come from the Autopilot page around this app; null = not inside it
  const [linked, setLinked] = useState<boolean | null>(null);
  const [social, setSocial] = useState<AutopilotSocial | null>(null);
  const [linkError, setLinkError] = useState("");
  const [connectors, setConnectors] = useState<SocialConnector[]>([]);
  const [posts, setPosts] = useState<SocialPost[]>([]);

  const load = useCallback(async () => {
    const [p, c] = await Promise.all([api.getSocialPosts(), api.getConnectors()]);
    setPosts(p.posts);
    setConnectors(c.connectors);
    const on = await autopilot.linked();
    setLinked(on);
    if (!on) return;
    try {
      setSocial(await autopilot.social());
      setLinkError("");
    } catch (e) {
      setLinkError(errorText(e, "Autopilot did not answer."));
    }
  }, []);
  usePolling(load, 20000);
  const refresh = () => load().catch((e) => fail(e, "Could not refresh."));

  // ---- writing
  const [topic, setTopic] = useState("");
  const [platform, setPlatform] = useState("linkedin");
  const [tone, setTone] = useState("builder");
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState<EngagementPrediction | null>(null);
  const [hours, setHours] = useState<number[]>([]);
  const [time, setTime] = useState(() => localInput(nextAt(10)));
  const [target, setTarget] = useState(""); // "autopilot" or a connector id
  const [sending, setSending] = useState("");

  const channels = social?.channels.filter((c) => c.publish) ?? [];
  const channel = channels.find((c) => c.id === platform);
  const platforms = channels.length
    ? channels.map((c) => ({ id: c.id, name: `${c.name}${c.connected ? "" : " (not connected)"}` }))
    : LOCAL_PLATFORMS.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
  const hooks = connectors.filter((c) => c.connector_type !== "simulation");
  const chosen = target || (social ? "autopilot" : (hooks[0]?.id ?? PRACTICE));
  const hook = connectors.find((c) => c.id === chosen);
  const isReal = chosen === "autopilot" || (hook !== undefined && hook.connector_type !== "simulation");

  // start on an account that can really post, unless the person has already picked a platform
  const picked = useRef(false);
  const firstConnected = channels.find((c) => c.connected)?.id;
  useEffect(() => {
    if (firstConnected && !picked.current) setPlatform(firstConnected);
  }, [firstConnected]);

  useEffect(() => {
    let alive = true;
    void api
      .getSocialHeatmap(platform)
      .then((r) => alive && setHours(r.hours.filter((h) => h.is_peak).map((h) => h.hour)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [platform]);

  useEffect(() => {
    if (!draft.trim()) {
      setCheck(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      const hour = new Date(time).getHours();
      void api
        .predictEngagement({ content: draft, platform, media_type: "none", hour: Number.isNaN(hour) ? 10 : hour })
        .then((r) => alive && setCheck(r))
        .catch(() => undefined);
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [draft, platform, time]);

  const write = async () => {
    setWriting(true);
    setNotice(null);
    try {
      if (social) {
        const r = await autopilot.write({ topic: topic.trim(), platform, tone });
        const missing = r.hashtags.filter((h) => !r.caption.toLowerCase().includes(`#${h.replace(/^#/, "").toLowerCase()}`));
        setDraft([r.caption, missing.map((h) => `#${h.replace(/^#/, "")}`).join(" ")].filter(Boolean).join("\n\n"));
        if (!r.ai) setNotice({ text: "No AI model is connected in Autopilot, so this is a template. Fill in the [brackets]." });
      } else {
        const r = await api.generateSocial({ topic: topic.trim(), platform, tone, goal: "engagement", media_type: "none", variants: 1 });
        setDraft(r.variants[0].content);
        if (r.variants[0].engine === "skydive-ml-offline")
          setNotice({ text: "No AI is connected, so this is a template. Fill in the [brackets]." });
      }
    } catch (e) {
      fail(e, "Writing failed.");
    } finally {
      setWriting(false);
    }
  };

  // ---- sending
  const limit = chosen === "autopilot" ? channel?.max_chars : hook?.connector_type === "discord" ? 2000 : undefined;
  const length = [...draft].length;
  const problem = useMemo(() => {
    if (!draft.trim()) return "Write something first.";
    if (/\[[^\]\n]{3,}\]/.test(draft)) return "Fill in the text in [brackets] first.";
    if (limit && length > limit) return `Too long: ${length} of ${limit} characters.`;
    if (chosen !== "autopilot") return "";
    if (social?.paused) return "Publishing is stopped in Autopilot. Turn it on again there.";
    if (!channel) return "Choose a platform.";
    if (channel.needs_media) return `${channel.name} needs a picture or video. Make this post on Autopilot's Create page.`;
    if (!channel.connected) return `Connect your ${channel.name} account in Autopilot first.`;
    return "";
  }, [draft, length, limit, chosen, social?.paused, channel]);

  const send = async (mode: "save" | "schedule" | "now") => {
    const at = new Date(time);
    if (mode === "schedule" && !(at.getTime() > Date.now() + 60_000)) {
      setNotice({ text: "Choose a time in the future.", bad: true });
      return;
    }
    setSending(mode);
    try {
      if (chosen === "autopilot") {
        const r = await autopilot.send({
          platform,
          title: topic.trim(),
          caption: draft,
          when: mode === "now" ? "now" : mode === "schedule" ? at.toISOString() : "",
        });
        if (r.cancelled || !r.post) return;
        const bad = r.post.status === "failed";
        setNotice({ text: `${r.post.platform_name}: ${statusOf(r.post)}. ${r.post.error || ""}`.trim(), bad });
        if (!bad) setDraft("");
      } else {
        if (mode !== "save" && isReal) {
          const ok = await ask({
            title: mode === "now" ? `Send to ${hook?.name} now?` : `Schedule for ${hook?.name}?`,
            body: mode === "now" ? "Everyone in that channel sees it right away." : `It is sent ${when(at.toISOString())}, while this PC is on.`,
            action: mode === "now" ? "Send now" : "Schedule",
          });
          if (!ok) return;
        }
        const saved = await api.createSocialPost({
          platform: ["discord", "slack"].includes(hook?.connector_type ?? "") ? hook!.connector_type : platform,
          topic: topic.trim(),
          content: draft,
          media_type: "none",
          status: mode === "schedule" ? "scheduled" : "pending_approval",
          scheduled_at: mode === "schedule" ? at.toISOString() : null,
          connector_id: chosen,
        });
        const done = mode === "now" ? await api.publishSocialPost(saved.id, chosen) : saved;
        const bad = done.status === "failed";
        setNotice({
          text: mode === "now" ? done.delivery_log : mode === "schedule" ? `Scheduled for ${when(done.scheduled_at)}.` : "Saved for approval.",
          bad,
        });
        if (!bad) setDraft("");
      }
    } catch (e) {
      fail(e, "It was not sent.");
    } finally {
      setSending("");
      await refresh();
    }
  };

  // ---- queue
  const [working, setWorking] = useState("");
  const work = async (id: string, fn: () => Promise<{ text: string; bad?: boolean } | null>) => {
    setWorking(id);
    try {
      const r = await fn();
      if (r) setNotice(r);
    } catch (e) {
      fail(e, "That did not work.");
    } finally {
      setWorking("");
      await refresh();
    }
  };
  const actReal = (p: AutopilotPost, action: "approve" | "publish" | "delete") =>
    work(p.id, async () => {
      const r = await autopilot.post(p.id, action);
      if (r.cancelled) return null;
      if (r.deleted) return { text: "Deleted." };
      return { text: `${p.platform_name}: ${r.post ? statusOf(r.post) : ""}. ${r.post?.error || ""}`.trim(), bad: r.post?.status === "failed" };
    });
  const sendLocal = (p: SocialPost) =>
    work(p.id, async () => {
      const via = connectors.find((c) => c.id === p.connector_id);
      if (via && via.connector_type !== "simulation") {
        const again = p.status === "failed" ? " If an earlier try did arrive, it will appear twice." : "";
        if (!(await ask({ title: `Send to ${via.name} now?`, body: `Everyone in that channel sees it.${again}`, action: "Send now" }))) return null;
      }
      const r = await api.publishSocialPost(p.id);
      return { text: r.delivery_log, bad: r.status === "failed" };
    });

  // ---- webhooks
  const [hookName, setHookName] = useState("");
  const [hookType, setHookType] = useState("discord");
  const [hookUrl, setHookUrl] = useState("");
  const addHook = async () => {
    await work("add-hook", async () => {
      const c = await api.createConnector({
        name: hookName.trim() || HOOK_LABEL[hookType],
        platform: "multi",
        connector_type: hookType,
        config: { webhook_url: hookUrl.trim() },
      });
      setHookName("");
      setHookUrl("");
      return { text: `${c.name} added. Press Test to check it.` };
    });
  };

  const localTone = (s: string) =>
    s === "published" ? "ok" : s === "failed" ? "danger" : s === "simulated" ? "" : "warn";
  const open = (view: string) => void autopilot.open(view).catch((e) => fail(e, "Could not open that page."));
  const connected = channels.filter((c) => c.connected);

  return (
    <div className="stack">
      {dialog}
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      <section className="card">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <h3 className="card-title">
            <PlugZap size={18} color="#34d399" /> Your accounts
          </h3>
          {social && (
            <button className="btn btn-sm" onClick={() => open("social-accounts")}>
              Connect or manage
            </button>
          )}
        </div>
        {linked === null && <p className="metric-sub">Looking for your accounts…</p>}
        {linked === false && (
          <p className="metric-sub">
            To post to LinkedIn, X, Facebook and the rest, open Skydive inside Autopilot (SkyDive page, Skydive OS tab) and sign in.
            Here you can post to Discord, Slack and other webhooks.
          </p>
        )}
        {linkError && <p className="metric-sub bad-text">{linkError}</p>}
        {social && (
          <>
            {social.paused && <p className="metric-sub bad-text">Publishing is stopped in Autopilot. Nothing goes out until you turn it on.</p>}
            <div className="row">
              {connected.map((c) => (
                <span key={c.id} className="pill ok">
                  <Check size={12} /> {c.name}
                  {c.account ? ` · ${c.account}` : ""}
                </span>
              ))}
              {channels
                .filter((c) => c.problem)
                .map((c) => (
                  <span key={c.id} className="pill danger" title={c.problem}>
                    {c.name}: needs attention
                  </span>
                ))}
              {connected.length === 0 && <span className="metric-sub">No account is connected yet. Connect one to post for real.</span>}
            </div>
          </>
        )}
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Wand2 size={18} color="#38bdf8" /> New post
            </h3>
            {check && (
              <span className={`pill ${check.score >= 68 ? "ok" : "warn"}`} title={check.model}>
                Writing check {Math.round(check.score)}/100
              </span>
            )}
          </div>
          <label className="label" htmlFor="topic">
            What is it about?
          </label>
          <input
            id="topic"
            className="input"
            value={topic}
            maxLength={300}
            placeholder="e.g. 3 things I check before I ship a website"
            onChange={(e) => setTopic(e.target.value)}
          />
          <div className="row" style={{ margin: "10px 0 14px" }}>
            <select className="select" style={{ flex: 1, minWidth: 150 }} aria-label="Platform" value={platform} onChange={(e) => {
                picked.current = true;
                setPlatform(e.target.value);
              }}>
              {platforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select className="select" style={{ flex: 1, minWidth: 130 }} aria-label="Style" value={tone} onChange={(e) => setTone(e.target.value)}>
              <option value="builder">What I learned</option>
              <option value="storytelling">Story</option>
              <option value="tactical">Practical tips</option>
            </select>
            <button className="btn btn-primary" disabled={writing || topic.trim().length < 2} onClick={() => void write()}>
              <Sparkles size={15} /> {writing ? "Writing…" : social ? "Write with AI" : "Write"}
            </button>
          </div>
          <textarea
            className="textarea"
            style={{ minHeight: 190 }}
            aria-label="Post text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write here, or let the AI write a draft you can edit."
          />
          <div className="row metric-sub" style={{ justifyContent: "space-between", marginTop: 6 }}>
            <span>{check?.suggestions[0] ?? ""}</span>
            <span className={limit && length > limit ? "bad-text" : ""}>
              {length}
              {limit ? ` / ${limit}` : ""} characters
            </span>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Send size={18} color="#818cf8" /> Send it
            </h3>
            <span className={`pill ${isReal ? "ok" : ""}`}>{isReal ? "Real posting" : "Practice: nothing is sent"}</span>
          </div>
          <label className="label" htmlFor="target">
            Where
          </label>
          <select id="target" className="select" value={chosen} onChange={(e) => setTarget(e.target.value)}>
            {social && (
              <option value="autopilot">
                {channel ? `${channel.name}${channel.account ? ` · ${channel.account}` : ""}` : "My account"}
              </option>
            )}
            {connectors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.connector_type === "simulation" ? "Practice (send nothing)" : `${c.name} (${HOOK_LABEL[c.connector_type] ?? c.connector_type})`}
              </option>
            ))}
          </select>
          <label className="label" htmlFor="time" style={{ marginTop: 12 }}>
            When
          </label>
          <input
            id="time"
            className="input"
            type="datetime-local"
            value={time}
            min={localInput(new Date())}
            onChange={(e) => setTime(e.target.value)}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <span className="metric-sub">Usually busy:</span>
            {hours.map((h) => (
              <button key={h} className="btn btn-sm" onClick={() => setTime(localInput(nextAt(h)))}>
                {pad(h)}:00
              </button>
            ))}
          </div>
          <p className={`metric-sub ${problem && draft.trim() ? "bad-text" : ""}`} style={{ minHeight: 18 }}>
            {problem}
          </p>
          <div className="row">
            <button className="btn" disabled={Boolean(sending) || !draft.trim()} onClick={() => void send("save")}>
              {sending === "save" ? "Saving…" : "Save for approval"}
            </button>
            <button className="btn btn-success" disabled={Boolean(sending || problem) || !isReal} onClick={() => void send("schedule")}>
              <CalendarClock size={14} /> {sending === "schedule" ? "Scheduling…" : "Schedule"}
            </button>
            <button className="btn btn-primary" disabled={Boolean(sending || problem)} onClick={() => void send("now")}>
              <Send size={14} /> {sending === "now" ? "Sending…" : isReal ? "Publish now" : "Practice run"}
            </button>
          </div>
          {social && (
            <div className="row" style={{ marginTop: 14 }}>
              <span className="metric-sub">With a picture or video:</span>
              <button className="btn btn-sm" onClick={() => open("social-create")}>
                Create page
              </button>
              <button className="btn btn-sm" onClick={() => open("social-video")}>
                Video studio
              </button>
              <button className="btn btn-sm" onClick={() => open("social-calendar")}>
                Calendar
              </button>
            </div>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">Posts</h3>
            <button className="btn btn-sm" onClick={() => void refresh()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="scroll-list" style={{ maxHeight: 460 }}>
            {!social?.posts.length && posts.length === 0 && (
              <p className="metric-sub">No posts yet. Write your first one above.</p>
            )}
            {social?.posts.map((p) => (
              <article key={p.id} className="item">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <div className="row">
                    <span className="pill info">{p.platform_name}</span>
                    <span className={`pill ${LIVE.includes(p.status) ? "ok" : p.status === "failed" ? "danger" : "warn"}`}>{STATUS[p.status] ?? p.status_label}</span>
                    <span className="metric-sub">{when(p.published_at || p.scheduled_at)}</span>
                  </div>
                  <div className="row">
                    {p.post_url && (
                      <a className="btn btn-sm" href={p.post_url} target="_blank" rel="noreferrer">
                        <ExternalLink size={12} /> Open
                      </a>
                    )}
                    {p.status === "pending_approval" && (
                      <button className="btn btn-sm btn-success" disabled={working === p.id} onClick={() => void actReal(p, "approve")}>
                        <Check size={13} /> Approve
                      </button>
                    )}
                    {["approved", "scheduled"].includes(p.status) && p.can_publish && (
                      <button className="btn btn-sm btn-primary" disabled={working === p.id} onClick={() => void actReal(p, "publish")}>
                        <Send size={13} /> Publish now
                      </button>
                    )}
                    {!LIVE.includes(p.status) && p.status !== "publishing" && (
                      <button className="btn btn-sm btn-danger" aria-label="Delete post" disabled={working === p.id} onClick={() => void actReal(p, "delete")}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="post-text">{p.caption}</div>
                {p.error && <div className="metric-sub bad-text">{p.error}</div>}
              </article>
            ))}
            {posts.map((p) => (
              <article key={p.id} className="item">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <div className="row">
                    <span className="pill info">{connectors.find((c) => c.id === p.connector_id && c.connector_type !== "simulation")?.name ?? "Practice"}</span>
                    <span className={`pill ${localTone(p.status)}`}>
                      {{ simulated: "practice, not sent", pending_approval: "waiting for you", published: "sent" }[p.status] ?? p.status}
                    </span>
                    <span className="metric-sub">{when(p.published_at || p.scheduled_at)}</span>
                  </div>
                  <div className="row">
                    {!["published", "publishing"].includes(p.status) && (
                      <button className="btn btn-sm btn-primary" disabled={working === p.id} onClick={() => void sendLocal(p)}>
                        <Send size={13} /> {p.status === "failed" ? "Try again" : "Send now"}
                      </button>
                    )}
                    <button
                      className="btn btn-sm btn-danger"
                      aria-label="Delete post"
                      disabled={working === p.id}
                      onClick={() =>
                        void work(p.id, async () => {
                          if (!(await ask({ title: "Delete this post from Skydive?", action: "Delete", danger: true }))) return null;
                          await api.deleteSocialPost(p.id);
                          return { text: "Deleted." };
                        })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div className="post-text">{p.content}</div>
                {p.delivery_log && <div className={`metric-sub ${p.status === "failed" ? "bad-text" : ""}`}>{p.delivery_log}</div>}
              </article>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <PlugZap size={18} color="#fbbf24" /> Discord, Slack and other webhooks
            </h3>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addHook();
            }}
          >
            <div className="row">
              <select className="select" style={{ flex: 1, minWidth: 150 }} aria-label="Type" value={hookType} onChange={(e) => setHookType(e.target.value)}>
                {Object.entries(HOOK_LABEL).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <input className="input" style={{ flex: 1, minWidth: 150 }} aria-label="Name" placeholder="Name, e.g. Team channel" value={hookName} onChange={(e) => setHookName(e.target.value)} />
            </div>
            <div className="row" style={{ marginTop: 10, flexWrap: "nowrap" }}>
              <input className="input" type="password" autoComplete="off" aria-label="Webhook address" placeholder="Paste the webhook address (https://…)" value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} />
              <button className="btn btn-primary" disabled={!hookUrl.trim() || working === "add-hook"}>
                Add
              </button>
            </div>
          </form>
          <div className="scroll-list" style={{ marginTop: 12 }}>
            {hooks.length === 0 && (
              <p className="metric-sub">
                Discord: channel settings → Integrations → Webhooks → New webhook → Copy URL, then paste it here.
              </p>
            )}
            {hooks.map((c) => (
              <div key={c.id} className="item row" style={{ justifyContent: "space-between" }}>
                <span>
                  <strong>{c.name}</strong> <span className="metric-sub">{HOOK_LABEL[c.connector_type] ?? c.connector_type}</span>
                </span>
                <span className="row">
                  <button
                    className="btn btn-sm"
                    disabled={working === c.id}
                    onClick={() =>
                      void work(c.id, async () => {
                        const ok = await ask({ title: `Send a test message to ${c.name}?`, body: "It posts “Skydive is connected.” there.", action: "Send test" });
                        return ok ? { text: (await api.testConnector(c.id)).log } : null;
                      })
                    }
                  >
                    Test
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    aria-label={`Remove ${c.name}`}
                    disabled={working === c.id}
                    onClick={() =>
                      void work(c.id, async () => {
                        if (!(await ask({ title: `Remove ${c.name}?`, body: "Posts scheduled for it will not be sent.", action: "Remove", danger: true }))) return null;
                        await api.deleteConnector(c.id);
                        if (target === c.id) setTarget("");
                        return { text: "Removed." };
                      })
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
