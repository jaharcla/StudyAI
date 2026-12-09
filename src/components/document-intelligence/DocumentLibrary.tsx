import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronRight, CloudUpload, FileText, LoaderCircle, RefreshCw, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { Citation } from "./Citation.js";
import { DocumentViewer } from "./DocumentViewer.js";
import { DOCUMENT_API, sourceAssetUrl, type LibraryDocument, type SearchHit, parseSourceReference, requestJson, uploadOne } from "./api.js";

type Course = { id: string; title: string };
type EmbeddingJob = { id: string; courseId: string; status: "queued" | "running" | "completed" | "failed"; totalDocuments: number; processedDocuments: number; indexedItems: number; skippedItems: number; currentDocumentId?: string; error?: string; attempts: number; createdAt: string; updatedAt: string };
type Upload = { id: string; file: File; status: "queued" | "uploading" | "imported" | "duplicate" | "error"; progress: number; stage?: "uploading" | "indexing"; message?: string; documentId?: string };
type Notebook = { id: string; courseId: string; title: string; createdAt: string; documentCount: number; documentIds: string[] };
type Props = { courseId: string; lessonId?: string; notebookId?: string; onNotebookChange?: (notebookId: string | undefined) => void; courses?: Course[]; onCourseChange?: (courseId: string) => void; initialDocumentId?: string; initialSourceRef?: string; initialSourceKey?: number; initialQuery?: string };

export function DocumentLibrary({ courseId, lessonId, notebookId, onNotebookChange, courses = [], onCourseChange, initialDocumentId, initialSourceRef, initialSourceKey, initialQuery }: Props) {
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [query, setQuery] = useState("");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notebookTitle, setNotebookTitle] = useState("");
  const [notebookBusy, setNotebookBusy] = useState(false);
  const [embeddingJob, setEmbeddingJob] = useState<EmbeddingJob>();
  const [semanticEnabled, setSemanticEnabled] = useState<boolean>();
  const [semanticBusy, setSemanticBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewer, setViewer] = useState<{ documentId: string; sourceRef?: string }>();
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async (search = query) => {
    const currentRequest = ++requestId.current;
    if (!courseId) { setDocuments([]); setHits([]); setLoading(false); return; }
    setLoading(true);
    try {
      const data = await requestJson<{ documents: LibraryDocument[]; results: SearchHit[] }>(DOCUMENT_API + "/documents?course=" + encodeURIComponent(courseId) + "&q=" + encodeURIComponent(search));
      if (notebookId && search.trim()) {
        const scoped = await requestJson<{ results: SearchHit[] }>(DOCUMENT_API + "/retrieve?course=" + encodeURIComponent(courseId) + "&notebook=" + encodeURIComponent(notebookId) + "&q=" + encodeURIComponent(search));
        data.results = scoped.results;
      }
      if (currentRequest === requestId.current) {
        setDocuments(data.documents);
        setHits(data.results);
        setError("");
      }
    } catch (reason) {
      if (currentRequest === requestId.current) setError(reason instanceof Error ? reason.message : "Could not load the document library.");
    } finally { if (currentRequest === requestId.current) setLoading(false); }
  }, [courseId, query, notebookId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(query); }, 180);
    return () => window.clearTimeout(timer);
  }, [refresh, query]);

  useEffect(() => {
    let live = true;
    if (!courseId) { setNotebooks([]); return; }
    void requestJson<{ notebooks: Notebook[] }>(DOCUMENT_API + "/notebooks?course=" + encodeURIComponent(courseId))
      .then((data) => {
        if (!live) return;
        setNotebooks(data.notebooks);
        if (notebookId && !data.notebooks.some((item) => item.id === notebookId)) onNotebookChange?.(undefined);
      })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : "Could not load notebooks."); });
    return () => { live = false; };
  }, [courseId, notebookId, onNotebookChange]);

  useEffect(() => {
    setSemanticEnabled(undefined);
    setEmbeddingJob(undefined);
  }, [courseId]);

  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const data = await requestJson<{ job: EmbeddingJob | null }>(DOCUMENT_API + "/embeddings/jobs?course=" + encodeURIComponent(courseId));
        if (!live) return;
        setSemanticEnabled(true);
        setEmbeddingJob(data.job ?? undefined);
        if (data.job?.status === "queued" || data.job?.status === "running") timer = window.setTimeout(() => void poll(), 1200);
      } catch (reason) {
        if (!live) return;
        const message = reason instanceof Error ? reason.message : "Could not read indexing status.";
        if (/Semantic retrieval is disabled/i.test(message)) setSemanticEnabled(false);
        else {
          setError(message);
          timer = window.setTimeout(() => void poll(), 2500);
        }
      }
    };
    if (courseId) void poll();
    return () => { live = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [courseId, embeddingJob?.status]);

  const startSemanticIndexing = async (retry = false) => {
    if (!courseId || semanticBusy || !semanticEnabled) return;
    setSemanticBusy(true);
    try {
      const result = await requestJson<{ job: EmbeddingJob }>(DOCUMENT_API + (retry ? "/embeddings/jobs/retry" : "/embeddings/reindex"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(retry ? { courseId, jobId: embeddingJob?.id } : { courseId }),
      });
      setEmbeddingJob(result.job);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not start semantic indexing."); }
    finally { setSemanticBusy(false); }
  };

  useEffect(() => {
    if (initialDocumentId) { setViewer({ documentId: initialDocumentId }); return; }
    if (!initialSourceRef) return;
    const source = parseSourceReference(initialSourceRef);
    if (source) setViewer({ documentId: source.documentId, sourceRef: initialSourceRef });
  }, [initialSourceRef, initialSourceKey, initialDocumentId]);

  useEffect(() => { if (initialQuery !== undefined) setQuery(initialQuery); }, [initialQuery]);

  const runUpload = async (job: Upload) => {
    if (!courseId) return;
    setUploads((current) => current.map((item) => item.id === job.id ? { ...item, status: "uploading", stage: "uploading", progress: 0, message: undefined } : item));
    const result = await uploadOne(job.file, courseId, (progress) => setUploads((current) => current.map((item) => item.id === job.id ? { ...item, progress, stage: progress >= 100 ? "indexing" : "uploading" } : item)), lessonId);
    setUploads((current) => current.map((item) => item.id === job.id ? { ...item, status: result.status, stage: undefined, progress: result.status === "error" ? item.progress : 100, message: result.message, documentId: result.documentId } : item));
    if (result.status === "imported") await refresh(query);
  };

  const importFiles = async (files: File[]) => {
    if (!files.length || !courseId) return;
    const accepted: File[] = [];
    const rejected: Upload[] = [];
    let bytes = 0;
    for (const file of files.slice(0, 20)) {
      bytes += file.size;
      const validType = /\.(pdf|docx|pptx|txt|md|markdown)$/i.test(file.name);
      const message = !validType ? "Supported formats: PDF, DOCX, PPTX, TXT, Markdown." : file.size > 20 * 1024 * 1024 ? `${file.name} exceeds 20 MB.` : bytes > 50 * 1024 * 1024 ? "Batch exceeds 50 MB. Delete documents or split the batch." : "";
      if (message) rejected.push({ id: crypto.randomUUID(), file, status: "error", progress: 0, message });
      else accepted.push(file);
    }
    if (files.length > 20) rejected.push({ id: crypto.randomUUID(), file: files[20], status: "error", progress: 0, message: "A batch can contain at most 20 files." });
    const jobs: Upload[] = [...rejected, ...accepted.map((file) => ({ id: crypto.randomUUID(), file, status: "queued" as const, progress: 0 }))];
    setUploads((current) => [...jobs, ...current].slice(0, 40));
    for (const job of jobs) {
      if (job.status === "error") continue;
      await runUpload(job);
    }
  };

  const activeNotebook = notebooks.find((item) => item.id === notebookId);

  const createNotebook = async () => {
    const title = notebookTitle.trim();
    if (!title || notebookBusy) return;
    setNotebookBusy(true);
    try {
      const result = await requestJson<{ notebook: Notebook }>(DOCUMENT_API + "/notebooks", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId, title }),
      });
      setNotebooks((current) => [result.notebook, ...current]);
      setNotebookTitle("");
      onNotebookChange?.(result.notebook.id);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not create notebook."); }
    finally { setNotebookBusy(false); }
  };

  const toggleNotebookDocument = async (document: LibraryDocument) => {
    if (!activeNotebook || notebookBusy) return;
    const documentIds = activeNotebook.documentIds.includes(document.id)
      ? activeNotebook.documentIds.filter((id) => id !== document.id)
      : [...activeNotebook.documentIds, document.id];
    setNotebookBusy(true);
    try {
      await requestJson<{ updated: boolean }>(DOCUMENT_API + "/notebooks/" + encodeURIComponent(activeNotebook.id) + "/documents", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId, documentIds }),
      });
      setNotebooks((current) => current.map((item) => item.id === activeNotebook.id
        ? { ...item, documentIds, documentCount: documentIds.length }
        : item));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update notebook sources."); }
    finally { setNotebookBusy(false); }
  };

  const storageFull = uploads.some((upload) => upload.status === "error" && /storage is full/i.test(upload.message ?? ""));

  const deleteItem = async (document: LibraryDocument) => {
    if (!window.confirm("Delete “" + document.filename + "” and its indexed text?")) return;
    try {
      await requestJson<{ deleted: boolean }>(DOCUMENT_API + "/documents/" + encodeURIComponent(document.id) + "?course=" + encodeURIComponent(courseId), { method: "DELETE" });
      if (viewer?.documentId === document.id) setViewer(undefined);
      setNotebooks((current) => current.map((notebook) => {
        if (!notebook.documentIds.includes(document.id)) return notebook;
        const documentIds = notebook.documentIds.filter((id) => id !== document.id);
        return { ...notebook, documentIds, documentCount: documentIds.length };
      }));
      await refresh(query);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete document."); }
  };

  const openSource = (sourceRef: string) => {
    const source = parseSourceReference(sourceRef);
    if (source) setViewer({ documentId: source.documentId, sourceRef });
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void importFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <section className={`di-library${viewer ? " di-library-reading" : ""}`}>
      {viewer ? <DocumentViewer documentId={viewer.documentId} courseId={courseId} sourceRef={viewer.sourceRef} onClose={() => setViewer(undefined)} /> : <>
      <header className="di-library-header">
        <div><span className="di-eyebrow">COURSE KNOWLEDGE</span><h2>Document library</h2><p>Import and search the materials you want to study.</p></div>
        {courses.length > 0 && onCourseChange && <label className="di-course-select"><span>Course</span><select value={courseId} onChange={(event) => onCourseChange(event.target.value)}>{courses.map((course) => <option value={course.id} key={course.id}>{course.title}</option>)}</select></label>}
      </header>

      <div className="di-notebook-bar">
        <label><span>Notebook scope</span><select aria-label="Notebook scope" value={notebookId ?? ""} onChange={(event) => onNotebookChange?.(event.target.value || undefined)}>
          <option value="">All course sources</option>
          {notebooks.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.documentCount}</option>)}
        </select></label>
        <input aria-label="New notebook name" value={notebookTitle} onChange={(event) => setNotebookTitle(event.target.value)} maxLength={120} placeholder="New notebook name" onKeyDown={(event) => { if (event.key === "Enter") void createNotebook(); }} />
        <button type="button" className="di-text-button" disabled={!notebookTitle.trim() || notebookBusy} onClick={() => void createNotebook()}>Create notebook</button>
        {activeNotebook && <span className="di-notebook-hint">Tutor and passage search use this notebook. The full course source list stays visible so you can add or remove sources.</span>}
      </div>

      {semanticEnabled !== false && <div className="di-semantic-index" aria-live="polite">
        <div className="di-semantic-copy">
          <strong>Multimodal semantic index</strong>
          <span>{semanticEnabled === undefined ? "Checking local embedding status…" : embeddingJob?.status === "running" ? `Indexing document ${embeddingJob.processedDocuments + 1} of ${embeddingJob.totalDocuments}…` : embeddingJob?.status === "queued" ? "Indexing is queued and will resume if the server restarts." : embeddingJob?.status === "failed" ? "Indexing needs a retry." : embeddingJob ? `Last run: ${embeddingJob.indexedItems} indexed · ${embeddingJob.skippedItems} skipped.` : "Local CLIP can index course text and extracted PDF and slide images for semantic search."}</span>
          {embeddingJob && (embeddingJob.status === "running" || embeddingJob.status === "queued") && <small>{embeddingJob.processedDocuments} / {embeddingJob.totalDocuments} documents · {embeddingJob.indexedItems} items indexed · {embeddingJob.skippedItems} skipped</small>}
          {embeddingJob?.error && <small className="di-semantic-error">{embeddingJob.error}</small>}
        </div>
        {embeddingJob?.status === "running" || embeddingJob?.status === "queued"
          ? <LoaderCircle size={17} className="di-muted-icon" aria-label="Indexing" />
          : embeddingJob?.status === "failed" || (embeddingJob?.status === "completed" && embeddingJob.skippedItems > 0)
            ? <button type="button" className="di-text-button" disabled={!semanticEnabled || semanticBusy} onClick={() => void startSemanticIndexing(true)}><RefreshCw size={14} /> Retry</button>
            : <button type="button" className="di-text-button" disabled={!semanticEnabled || semanticBusy} onClick={() => void startSemanticIndexing()}>{semanticBusy ? "Starting…" : embeddingJob ? "Reindex course" : "Build semantic index"}</button>}
      </div>}
      {semanticEnabled === false && <div className="di-semantic-index di-semantic-disabled" role="status"><div className="di-semantic-copy"><strong>Semantic indexing is disabled</strong><span>Enable RETRIEVAL_CLIP_SEMANTIC=1 and restart the local server to use on-device text and PDF/slide image embeddings. Lexical search remains available.</span></div></div>}

      <div className={"di-dropzone" + (dragging ? " di-dropzone-active" : "")} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={handleDrop}>
        <input ref={inputRef} className="di-file-input" type="file" accept=".pdf,.docx,.pptx,.txt,.md,.markdown" multiple onChange={(event) => { void importFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        <div className="di-upload-mark"><CloudUpload size={23} /></div>
        <div><strong>Drop course materials here</strong><span>PDF, DOCX, PPTX, TXT, Markdown · up to 20 files · 20 MB per file</span></div>
        <button type="button" className="di-primary-button" onClick={() => inputRef.current?.click()}>Choose files</button>
      </div>

      {uploads.length > 0 && <div className="di-upload-list" aria-live="polite">
        <div className="di-section-heading"><h3>Recent imports</h3><button className="di-text-button" onClick={() => setUploads([])}>Clear</button></div>
        {uploads.map((upload) => <div className="di-upload-row" data-testid="di-upload-row" key={upload.id}>
          <FileText size={16} /><div className="di-upload-copy"><strong>{upload.file.name}</strong><span>{upload.stage === "indexing" ? "Indexing…" : upload.status === "uploading" ? "Uploading…" : upload.message || upload.status}</span>{(upload.status === "uploading" || upload.stage === "indexing") && <div className="di-progress"><i style={{ width: upload.progress + "%" }} /></div>}</div>
          {upload.status === "uploading" && <span className="di-upload-percent">{upload.progress}%</span>}
          {upload.status === "imported" && <Check className="di-success-icon" size={16} />}
          {upload.status === "duplicate" && <span className="di-duplicate-pill">Duplicate</span>}
          {upload.status === "error" && <><TriangleAlert className="di-error-icon" size={16} /><button type="button" className="di-text-button" data-testid="di-upload-retry" onClick={() => void runUpload(upload)}>Retry</button></>}
          {upload.status === "queued" && <LoaderCircle className="di-muted-icon" size={16} />}
        </div>)}
      </div>}

      {storageFull && <div className="di-error di-inline-error" data-testid="di-storage-help" role="status"><TriangleAlert size={16} />Course storage is full. Delete a document below or remove a course in the course list to free space.</div>}

      {error && <div className="di-error di-inline-error"><TriangleAlert size={16} />{error}<button className="di-icon-button" onClick={() => setError("")} aria-label="Dismiss error"><X size={14} /></button></div>}

      <div className="di-library-toolbar">
        <div className="di-library-count"><h3>Sources</h3><span>{documents.length}</span></div>
        <label className="di-library-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles and document text" /><kbd>⌘ K</kbd></label>
      </div>

      {query.trim() && hits.length > 0 && <div className="di-search-results">
        <span className="di-eyebrow">MATCHING PASSAGES</span>
        {hits.map((hit) => <div className="di-search-hit" key={hit.sourceRef}>
          <button className="di-search-hit-main" onClick={() => openSource(hit.sourceRef)}>{hit.modality === "visual" && hit.assetId && <img className="di-search-hit-image" src={sourceAssetUrl(hit.assetId, courseId)} alt={hit.excerpt || "Retrieved course visual"} loading="lazy" />}<span className="di-hit-copy"><strong>{hit.filename}</strong><small>{hit.modality === "visual" ? `Course visual · ${hit.unitType} ${hit.unitNumber} · meaning not independently verified` : hit.excerpt}</small></span></button>
          <Citation sourceRef={hit.sourceRef} title="" compact onOpen={openSource} />
        </div>)}
      </div>}

      {loading ? <div className="di-library-state">Loading course sources…</div>
        : documents.length ? <div className="di-document-grid">{documents.map((document) => <article className="di-document-card" key={document.id}>
          <button className="di-document-open" onClick={() => setViewer({ documentId: document.id })}>
            <span className="di-document-icon"><FileText size={19} /></span><span className="di-document-main"><strong>{document.filename}</strong></span><ChevronRight size={16} className="di-document-chevron" />
          </button>
          {activeNotebook && <label className="di-notebook-membership"><input type="checkbox" checked={activeNotebook.documentIds.includes(document.id)} disabled={notebookBusy} onChange={() => void toggleNotebookDocument(document)} /> In {activeNotebook.title}</label>}
          <div className="di-document-meta"><span>{formatType(document.mimeType)}</span><span>{document.unitCount} {document.mimeType.includes("presentation") ? "slides" : document.mimeType === "application/pdf" ? "pages" : "text units"}</span><time>{formatDate(document.importedAt)}</time><button className="di-delete-button" title="Delete document" onClick={() => void deleteItem(document)}><Trash2 size={14} /></button></div>
        </article>)}</div>
        : <div className="di-library-state" data-testid="di-library-empty"><BookOpen size={25} /><strong>{query ? "No matching documents" : "No documents yet"}</strong><span>{query ? "Try another title or phrase." : "Add a PDF, presentation, document, or text file to begin."}</span></div>}

      </>}
    </section>
  );
}

function formatType(mime: string) { return mime === "application/pdf" ? "PDF" : mime.includes("presentation") ? "PPTX" : mime.includes("wordprocessingml") ? "DOCX" : "TXT"; }
function formatDate(value: string) { const date = new Date(value); return Number.isNaN(date.valueOf()) ? "" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date); }
