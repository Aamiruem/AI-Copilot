import React, { useEffect, useState } from "react";
import { BookOpen, FolderSearch, Plus, Search, Trash2 } from "lucide-react";
import { api, type RagDocument, type RagResult } from "./api";

export const NeuralMemory: React.FC = () => {
  const [docs, setDocs] = useState<RagDocument[]>([]);
  const [stats, setStats] = useState<{
    document_count: number;
    chunk_count: number;
    lsa_dimensions: number;
    model_type: string;
  } | null>(null);

  const [question, setQuestion] = useState("How does Skydive protect Windows commands and schedule social posts?");
  const [answer, setAnswer] = useState("");
  const [engine, setEngine] = useState("");
  const [results, setResults] = useState<RagResult[]>([]);

  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [dirPath, setDirPath] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadDocs = async () => {
    const res = await api.getRagDocs();
    setDocs(res.documents);
    setStats(res.stats);
  };

  useEffect(() => {
    void loadDocs();
  }, []);

  const handleQuery = async () => {
    if (!question.trim()) return;
    const res = await api.queryRag(question);
    setAnswer(res.answer);
    setResults(res.results);
    setEngine(res.engine);
  };

  const handleAddNote = async () => {
    if (!noteTitle.trim() || noteContent.trim().length < 10) {
      setStatusMsg("Provide a note title and at least 10 characters of content.");
      return;
    }
    await api.indexRagNote(noteTitle.trim(), noteContent.trim());
    setNoteTitle("");
    setNoteContent("");
    setStatusMsg("Indexed note into hybrid TF-IDF + LSA vector store.");
    await loadDocs();
  };

  const handleIndexDir = async () => {
    try {
      const res = await api.indexRagDirectory(dirPath.trim() || undefined);
      setStatusMsg(`Indexed ${res.indexed_count} files (${res.skipped_count} skipped).`);
      await loadDocs();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Directory indexing failed");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {statusMsg && <span className="pill info" style={{ alignSelf: "flex-start" }}>{statusMsg}</span>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Search size={18} color="#38bdf8" />
              Semantic Local RAG Search
            </h3>
            {stats && (
              <span className="pill info">
                {stats.document_count} docs · {stats.chunk_count} chunks · LSA {stats.lsa_dimensions}d
              </span>
            )}
          </div>

          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input
              className="input"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleQuery();
              }}
              placeholder="Ask your indexed notes & PC documents..."
            />
            <button className="btn btn-primary" onClick={() => void handleQuery()}>
              Query RAG
            </button>
          </div>

          {answer && (
            <div className="card" style={{ marginTop: 14, background: "rgba(8,13,27,0.85)" }}>
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                <strong>Synthesized Answer</strong>
                {engine && <span className="pill ok">{engine}</span>}
              </div>
              <div style={{ whiteSpace: "pre-wrap", fontSize: "0.88rem", lineHeight: 1.5 }}>{answer}</div>
            </div>
          )}

          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            {results.map((r, idx) => (
              <div key={`${r.doc_id}-${r.chunk_index}-${idx}`} className="card" style={{ padding: 12 }}>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <strong>{r.title}</strong>
                  <div className="row">
                    <span className="pill">{r.category}</span>
                    <span className="pill ok">sim {(r.score * 100).toFixed(1)}%</span>
                  </div>
                </div>
                <div style={{ fontSize: "0.83rem", color: "var(--text-secondary)" }}>{r.snippet}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Plus size={18} color="#34d399" />
                Add Knowledge Note
              </h3>
            </div>
            <label className="label">Note Title</label>
            <input
              className="input"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="e.g., Q1 Automation Strategy"
            />
            <label className="label" style={{ marginTop: 10 }}>Content</label>
            <textarea
              className="textarea"
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Paste architecture notes, social SOPs, or system commands..."
            />
            <button className="btn btn-primary" style={{ marginTop: 10 }} onClick={() => void handleAddNote()}>
              Index Note
            </button>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <FolderSearch size={18} color="#818cf8" />
                Index Local Folder
              </h3>
            </div>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input
                className="input"
                value={dirPath}
                onChange={(e) => setDirPath(e.target.value)}
                placeholder="Blank = Skydive data/workspace"
              />
              <button className="btn btn-primary" onClick={() => void handleIndexDir()}>
                Scan &amp; Index
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <BookOpen size={18} color="#38bdf8" />
                Indexed Documents &amp; KMeans Clusters
              </h3>
            </div>
            <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Category</th>
                    <th>Cluster</th>
                    <th>Chunks</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>{d.title}</td>
                      <td>{d.category}</td>
                      <td>
                        <span className="pill info">C{d.cluster_id}</span>
                      </td>
                      <td>{d.chunk_count}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => void api.deleteRagDoc(d.id).then(loadDocs)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
