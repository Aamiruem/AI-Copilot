document.addEventListener("DOMContentLoaded", () => {
  // Initialize Lucide icons
  lucide.createIcons();

  const messagesContainer = document.getElementById("messages-container");
  const queryForm = document.getElementById("query-form");
  const queryInput = document.getElementById("query-input");
  const btnSend = document.getElementById("btn-send");

  const btnSeed = document.getElementById("btn-seed");
  const btnReset = document.getElementById("btn-reset");
  const indexedCountEl = document.getElementById("indexed-count");

  const ingestForm = document.getElementById("ingest-form");
  const btnSubmitIngest = document.getElementById("btn-submit-ingest");

  const toggleRerank = document.getElementById("toggle-rerank");
  const toggleHyde = document.getElementById("toggle-hyde");
  const sliderTopK = document.getElementById("slider-top-k");
  const topKValEl = document.getElementById("top-k-val");

  const citationsContainer = document.getElementById("citations-container");
  const citationCountEl = document.getElementById("citation-count");

  // Telemetry elements
  const metricFaithfulness = document.getElementById("metric-faithfulness");
  const barFaithfulness = document.getElementById("bar-faithfulness");
  const metricRelevance = document.getElementById("metric-relevance");
  const barRelevance = document.getElementById("bar-relevance");
  const metricPrecision = document.getElementById("metric-precision");
  const barPrecision = document.getElementById("bar-precision");
  const metricLatency = document.getElementById("metric-latency");

  // Top-K Slider Listener
  sliderTopK.addEventListener("input", (e) => {
    topKValEl.textContent = e.target.value;
  });

  // Fetch status on boot
  async function refreshStatus() {
    try {
      const res = await fetch("/api/status");
      const data = await res.json();
      indexedCountEl.textContent = `${data.total_chunks_indexed} Chunks Indexed`;
    } catch (err) {
      console.error("Status fetch error:", err);
    }
  }
  refreshStatus();

  // Load Seed Data
  btnSeed.addEventListener("click", async () => {
    btnSeed.disabled = true;
    btnSeed.innerHTML = `<span class="animate-spin mr-1">⏳</span> Loading...`;
    try {
      const res = await fetch("/api/seed", { method: "POST" });
      const data = await res.json();
      alert(`Success: ${data.message} (${data.total_chunks} total chunks indexed)`);
      await refreshStatus();
    } catch (err) {
      alert("Failed to seed sample documents.");
    } finally {
      btnSeed.disabled = false;
      btnSeed.innerHTML = `<i data-lucide="database" class="w-3.5 h-3.5"></i><span>Load Sample Data</span>`;
      lucide.createIcons();
    }
  });

  // Reset Knowledge Base
  btnReset.addEventListener("click", async () => {
    if (!confirm("Are you sure you want to clear the entire knowledge base index?")) return;
    try {
      await fetch("/api/reset", { method: "POST" });
      await refreshStatus();
      citationsContainer.innerHTML = `<p class="text-xs text-slate-500 italic p-3 text-center border border-dashed border-slate-800 rounded-lg">Knowledge base cleared.</p>`;
      citationCountEl.textContent = "0";
      alert("Knowledge base successfully reset.");
    } catch (err) {
      alert("Failed to reset knowledge base.");
    }
  });

  // Ingest Document Submission
  ingestForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = document.getElementById("doc-title").value.trim();
    const category = document.getElementById("doc-category").value.trim() || "general";
    const fileInput = document.getElementById("doc-file");
    const content = document.getElementById("doc-content").value.trim();

    if (!fileInput.files[0] && !content) {
      alert("Please provide either a file or pasted text.");
      return;
    }

    const formData = new FormData();
    formData.append("title", title);
    formData.append("category", category);
    if (fileInput.files[0]) {
      formData.append("file", fileInput.files[0]);
    }
    if (content) {
      formData.append("text_content", content);
    }

    btnSubmitIngest.disabled = true;
    btnSubmitIngest.innerHTML = `<span>Ingesting...</span>`;

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        body: formData
      });
      const data = await res.json();
      if (res.ok) {
        alert(`Document "${data.title}" indexed into ${data.chunks_created} chunks!`);
        ingestForm.reset();
        await refreshStatus();
      } else {
        alert(`Error: ${data.detail || "Ingestion failed"}`);
      }
    } catch (err) {
      alert("Failed to ingest document.");
    } finally {
      btnSubmitIngest.disabled = false;
      btnSubmitIngest.innerHTML = `<i data-lucide="upload-cloud" class="w-3.5 h-3.5"></i><span>Ingest & Index</span>`;
      lucide.createIcons();
    }
  });

  // Quick Suggested Queries
  document.querySelectorAll(".quick-prompt").forEach((btn) => {
    btn.addEventListener("click", () => {
      queryInput.value = btn.innerText.replace(/["']/g, "").trim();
      queryForm.dispatchEvent(new Event("submit"));
    });
  });

  // Query Execution (SSE Stream)
  queryForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = queryInput.value.trim();
    if (!query) return;

    // Append user message to chat UI
    appendUserMessage(query);
    queryInput.value = "";
    btnSend.disabled = true;

    // Create assistant message container
    const { contentDiv } = appendAssistantMessage();

    // Query parameters
    const params = new URLSearchParams({
      query: query,
      top_k: sliderTopK.value,
      enable_rerank: toggleRerank.checked,
      enable_hyde: toggleHyde.checked
    });

    const eventSource = new EventSource(`/api/query/stream?${params.toString()}`);
    let fullText = "";

    eventSource.addEventListener("telemetry", (e) => {
      const telemetry = JSON.parse(e.data);
      metricLatency.textContent = `${telemetry.latency_ms} ms`;
      renderCitations(telemetry.citations);
    });

    eventSource.addEventListener("token", (e) => {
      const tokenData = JSON.parse(e.data);
      fullText += tokenData.text;
      contentDiv.innerHTML = marked.parse(fullText);
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    });

    eventSource.addEventListener("evaluation", (e) => {
      const metrics = JSON.parse(e.data);
      updateEvaluationMetrics(metrics);
    });

    eventSource.addEventListener("done", () => {
      eventSource.close();
      btnSend.disabled = false;
      lucide.createIcons();
    });

    eventSource.onerror = (err) => {
      console.error("SSE stream error:", err);
      eventSource.close();
      btnSend.disabled = false;
    };
  });

  function appendUserMessage(text) {
    const div = document.createElement("div");
    div.className = "flex items-start justify-end gap-3";
    div.innerHTML = `
      <div class="bg-indigo-600 text-white rounded-xl py-3 px-4 max-w-xl text-sm leading-relaxed shadow-sm">
        ${escapeHtml(text)}
      </div>
      <div class="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
        <i data-lucide="user" class="w-4 h-4 text-slate-300"></i>
      </div>
    `;
    messagesContainer.appendChild(div);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    lucide.createIcons();
  }

  function appendAssistantMessage() {
    const div = document.createElement("div");
    div.className = "flex items-start gap-3";
    div.innerHTML = `
      <div class="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shrink-0 shadow-md">
        <i data-lucide="sparkles" class="w-4 h-4 text-white"></i>
      </div>
      <div class="bg-slate-900 border border-slate-800 rounded-xl p-4 max-w-2xl text-slate-200 text-sm leading-relaxed shadow-sm w-full">
        <div class="markdown-body">
          <span class="inline-block animate-pulse text-indigo-400">Synthesizing retrieved knowledge...</span>
        </div>
      </div>
    `;
    messagesContainer.appendChild(div);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    lucide.createIcons();
    return { contentDiv: div.querySelector(".markdown-body") };
  }

  function renderCitations(citations) {
    citationCountEl.textContent = citations.length;
    if (!citations || citations.length === 0) {
      citationsContainer.innerHTML = `<p class="text-xs text-slate-500 italic p-3 text-center border border-dashed border-slate-800 rounded-lg">No passages retrieved.</p>`;
      return;
    }

    citationsContainer.innerHTML = "";
    citations.forEach((c) => {
      const card = document.createElement("div");
      card.className = "bg-slate-900/80 border border-slate-800 rounded-lg p-3 hover:border-slate-700 transition space-y-1.5 text-xs";
      
      const rankShift = c.rank_shift || 0;
      let badgeClass = "bg-slate-800 text-slate-400";
      let badgeIcon = "=";
      if (rankShift > 0) {
        badgeClass = "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
        badgeIcon = `+${rankShift} ↗`;
      } else if (rankShift < 0) {
        badgeClass = "bg-rose-500/10 text-rose-400 border border-rose-500/20";
        badgeIcon = `${rankShift} ↘`;
      }

      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-semibold text-indigo-300 truncate max-w-[180px]">${escapeHtml(c.source)}</span>
          <span class="text-[10px] px-1.5 py-0.5 rounded font-mono ${badgeClass}" title="Initial rank: ${c.initial_rank}">
            ${badgeIcon}
          </span>
        </div>
        <p class="text-slate-300 text-[11px] leading-relaxed line-clamp-3">
          "${escapeHtml(c.text_snippet)}"
        </p>
        <div class="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-800/60">
          <span>Score: ${c.rerank_score}</span>
          <span class="font-mono">${escapeHtml(c.chunk_id)}</span>
        </div>
      `;
      citationsContainer.appendChild(card);
    });
  }

  function updateEvaluationMetrics(metrics) {
    const fVal = Math.round(metrics.faithfulness * 100);
    const rVal = Math.round(metrics.answer_relevance * 100);
    const pVal = Math.round(metrics.context_precision * 100);

    metricFaithfulness.textContent = `${fVal}%`;
    barFaithfulness.style.width = `${fVal}%`;

    metricRelevance.textContent = `${rVal}%`;
    barRelevance.style.width = `${rVal}%`;

    metricPrecision.textContent = `${pVal}%`;
    barPrecision.style.width = `${pVal}%`;
  }

  function escapeHtml(str) {
    return (str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
});
