import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { API } from "../api";
import { useDialogFocus } from "../components/useDialogFocus";
import { makeGuidedActivitySpec } from "./activities/guided-template";
import type { ActivityAttempt, ActivitySpec } from "./activities/contracts";

type SourceHit = { sourceRef: string; excerpt: string; title: string; unitType: string; unitNumber: number };
type ActivityRow = { id: string; version: number; title: string };
type AttemptRow = { attempt: ActivityAttempt; activityTitle: string };
type ActivitySession = { spec: ActivitySpec; attempt: ActivityAttempt; canvas: { id: string; revision: number; document?: unknown }; currentTask?: ActivitySpec["tasks"][number] | null; latestResult?: { status: string; summary: string } | null };

type Props = { courseId: string; lessonId: string; onClose: () => void; onStart: (session: ActivitySession) => void };

export function ActivityLibrary({ courseId, lessonId, onClose, onStart }: Props) {
  const [specs, setSpecs] = useState<ActivityRow[]>([]);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourceHits, setSourceHits] = useState<SourceHit[]>([]);
  const [selectedSource, setSelectedSource] = useState<SourceHit>();
  const [json, setJson] = useState("");
  const [preview, setPreview] = useState<{ spec: ActivitySpec; document: { objects: Array<{ id: string; kind: string; label?: string; value?: number; units?: string }> } }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus(true, dialogRef);

  const refresh = useCallback(async () => {
    const response = await fetch(`${API}/activities?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`);
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "Activities could not be loaded.");
    setSpecs(value.specs ?? []);
    setAttempts(value.attempts ?? []);
  }, [courseId, lessonId]);

  useEffect(() => { void refresh().catch((reason) => setError(reason instanceof Error ? reason.message : "Activities could not be loaded.")); }, [refresh]);

  const searchSource = async () => {
    setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/document-intelligence/search?course=${encodeURIComponent(courseId)}&q=${encodeURIComponent(sourceQuery)}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Course source search failed.");
      setSourceHits(value.results ?? []);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Course source search failed."); }
  };

  const chooseSource = async (hit: SourceHit) => {
    setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/document-intelligence/source?course=${encodeURIComponent(courseId)}&ref=${encodeURIComponent(hit.sourceRef)}`);
      const value = await response.json();
      if (!response.ok || typeof value.content !== "string") throw new Error(value.error || "The exact course excerpt could not be loaded.");
      setSelectedSource({ ...hit, excerpt: value.content.trim().slice(0, 900) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The exact course excerpt could not be loaded."); }
  };


  const insertTemplate = (domain: "force" | "graph") => {
    if (!selectedSource) { setError("Search this course and select a source excerpt first."); return; }
    const spec = makeGuidedActivitySpec(courseId, lessonId, domain, selectedSource);
    setJson(JSON.stringify(spec, null, 2)); setPreview(undefined); setError(""); setNotice("Template loaded. Edit the JSON, then preview or save it.");
  };

  const startGuidedActivity = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/activities/guided-source?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`);
      const value = await response.json() as { match?: { domain: "force" | "graph"; source: SourceHit } | null; error?: string };
      if (!response.ok) throw new Error(value.error || "Course sources could not be loaded.");
      if (!value.match) { setError("No indexed source in this lesson or its shared course material matches a guided force or linear graph activity yet. Add relevant material, or use Advanced."); return; }
      const { domain, source } = value.match;
      setSelectedSource(source);
      const spec = makeGuidedActivitySpec(courseId, lessonId, domain, source);
      setJson(JSON.stringify(spec, null, 2));
      // preview
      const previewRes = await fetch(`${API}/activities/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, spec }) });
      const previewValue = await previewRes.json();
      if (!previewRes.ok) throw new Error(previewValue.error || "Activity preview failed.");
      setPreview({ spec: previewValue.spec, document: previewValue.document });
      // save
      const saveRes = await fetch(`${API}/activities/specs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, spec }) });
      const saveValue = await saveRes.json();
      if (!saveRes.ok) throw new Error(saveValue.error || "Activity could not be saved.");
      // start
      const startRes = await fetch(`${API}/activities/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, activityId: saveValue.id }) });
      const startValue = await startRes.json();
      if (!startRes.ok) throw new Error(startValue.error || "Activity could not be started.");
      onStart(startValue);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Activity could not be started.");
    } finally {
      setBusy(false);
    }
  };

  const parseEditor = () => {
    const spec = JSON.parse(json) as ActivitySpec;
    if (spec.courseId !== courseId || spec.lessonId !== lessonId) throw new Error("Set courseId and lessonId to the selected course and lesson.");
    return spec;
  };

  const previewSpec = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const spec = parseEditor();
      const response = await fetch(`${API}/activities/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, spec }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Activity preview failed.");
      setPreview({ spec: value.spec, document: value.document });
      setNotice("Spec, source scope, capabilities, and generated canvas validated.");
    } catch (reason) { setPreview(undefined); setError(reason instanceof Error ? reason.message : "Activity preview failed."); }
    finally { setBusy(false); }
  };

  const saveSpec = async () => {
    const spec = parseEditor();
    const response = await fetch(`${API}/activities/specs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, spec }) });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "Activity could not be saved.");
    await refresh();
    const loaded = await fetch(`${API}/activities/specs/${encodeURIComponent(value.id)}?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`).then(async (result) => { const body = await result.json(); if (!result.ok) throw new Error(body.error || "Saved activity could not be loaded."); return body.spec as ActivitySpec; });
    setJson(JSON.stringify(loaded, null, 2));
    return value as { id: string; version: number };
  };

  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    try { const saved = await saveSpec(); setNotice(`Saved version ${saved.version}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Activity could not be saved."); }
    finally { setBusy(false); }
  };

  const start = async (activityId?: string) => {
    setBusy(true); setError("");
    try {
      let target = activityId;
      if (!target) target = (await saveSpec()).id;
      const response = await fetch(`${API}/activities/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lessonId, activityId: target }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Activity could not be started.");
      onStart(value);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Activity could not be started."); }
    finally { setBusy(false); }
  };

  const resume = async (attemptId: string) => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/activities/attempts/${encodeURIComponent(attemptId)}?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Attempt could not be resumed.");
      onStart(value);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Attempt could not be resumed."); }
    finally { setBusy(false); }
  };

  const loadSpec = async (id: string) => {
    setError("");
    try {
      const response = await fetch(`${API}/activities/specs/${encodeURIComponent(id)}?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Activity could not be loaded.");
      setJson(JSON.stringify(value.spec, null, 2)); setPreview(undefined); setNotice(`Loaded ${value.spec.title} v${value.spec.version}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Activity could not be loaded."); }
  };

  return <div className="modal-shade activity-library-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} tabIndex={-1} className="activity-library" role="dialog" aria-modal="true" aria-label="Learning activities">
      <header className="activity-library-head"><div><span className="eyebrow">THIS LESSON</span><h2>Learning activities</h2><p>Use a course-backed specification to create a structured canvas task.</p></div><div><button className="button-primary" disabled={busy} onClick={() => void startGuidedActivity()}>{busy ? "Working…" : "Start a guided activity"}</button><button className="icon-button" aria-label="Close activities" onClick={onClose}><X size={18} /></button></div></header>
      <div className="activity-library-grid">
        <section className="activity-library-list"><h3>Saved activities</h3>{specs.length ? specs.map((row) => <article className="activity-list-row" key={row.id}><div><b>{row.title}</b><small>Version {row.version}</small></div><button className="button-soft" disabled={busy} onClick={() => void loadSpec(row.id)}>Inspect</button><button className="button-primary" disabled={busy} onClick={() => void start(row.id)}>Start</button></article>) : <p className="activity-muted">No activities for this lesson yet.</p>}
          <h3>Recent attempts</h3>{attempts.length ? attempts.map(({ attempt, activityTitle }) => <article className="activity-list-row" key={attempt.id}><div><b>{activityTitle}</b><small>{attempt.status} · {attempt.responses.length} checked</small></div><button className="button-soft" disabled={busy} onClick={() => void resume(attempt.id)}>Resume</button></article>) : <p className="activity-muted">Attempts appear here after you start an activity.</p>}
        </section>
        <details className="activity-advanced">
          <summary>Advanced</summary>
          <section>
          <h3>Course source</h3><div className="activity-source-search"><input aria-label="Search course sources" value={sourceQuery} onChange={(event) => setSourceQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void searchSource(); }} placeholder="Search indexed course material" /><button className="button-soft" disabled={!sourceQuery.trim()} onClick={() => void searchSource()}>Search</button></div>
          {sourceHits.map((hit) => <button className={`activity-source-hit ${selectedSource?.sourceRef === hit.sourceRef ? "selected" : ""}`} key={hit.sourceRef} onClick={() => void chooseSource(hit)}><b>{hit.title} · {hit.unitType} {hit.unitNumber}</b><span>{hit.excerpt}</span></button>)}
          {selectedSource && <div className="activity-template-actions"><button className="button-soft" onClick={() => insertTemplate("force")}>Use in force template</button><button className="button-soft" onClick={() => insertTemplate("graph")}>Use in graph template</button></div>}
        </section>
        <section className="activity-spec-editor"><div className="activity-editor-heading"><div><h3>Specification JSON</h3><small>Versioned data · registered capabilities only</small></div><button className="button-soft" disabled={busy || !json.trim()} onClick={() => void previewSpec()}>{busy ? "Checking…" : "Preview"}</button></div>
          <textarea aria-label="Activity specification JSON" spellCheck={false} value={json} onChange={(event) => { setJson(event.target.value); setPreview(undefined); }} placeholder="Select a source excerpt, then load a demonstration template or paste an ActivitySpec." />
          <div className="activity-editor-actions"><button className="button-soft" disabled={busy || !json.trim()} onClick={() => void save()}>Save version</button><button className="button-primary" disabled={busy || !json.trim()} onClick={() => void start()}>{busy ? "Working…" : "Save and start"}</button></div>
          {notice && <p className="activity-notice" role="status">{notice}</p>}{error && <p className="activity-error" role="alert">{error}</p>}
          {preview && <div className="activity-preview"><b>{preview.spec.title}</b><small>{preview.document.objects.length} generated canvas objects · {preview.spec.objectives.length} objectives · {preview.spec.tasks.length} tasks</small><div className="activity-preview-objects">{preview.document.objects.map((object) => <span key={object.id}>{object.label || object.kind}{object.kind === "measurement" ? ` · ${object.value} ${object.units}` : ` · ${object.kind}`}</span>)}</div><ol>{preview.spec.tasks.map((task) => <li key={task.id}>{task.prompt}</li>)}</ol></div>}
        </section>
        </details>
      </div>
    </section>
  </div>;
}

export type { ActivitySession };
