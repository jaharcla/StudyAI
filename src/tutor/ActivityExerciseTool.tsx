import { useCallback, useEffect, useRef } from "react";
import { z } from "zod";
import { useFrontendTool } from "@copilotkit/react-core/v2";
import { API } from "../api";
import type { ActivitySession } from "../learning/ActivityLibrary";
import { makeGuidedActivitySpec } from "../learning/activities/guided-template";

const schema = z.object({ domain: z.enum(["force", "graph"]) }).strict();
type Input = z.infer<typeof schema>;
type Match = { domain: Input["domain"]; source: { sourceRef: string; excerpt: string } };
async function json<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${url}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error("Activity request failed");
  return response.json() as Promise<T>;
}
export function ActivityExerciseTool({ courseId, lessonId, onStart }: { courseId: string; lessonId: string; onStart: (session: ActivitySession) => void }) {
  const mounted = useRef(true);
  const busy = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const handler = useCallback(async (input: Input) => {
    if (!schema.safeParse(input).success || !courseId || !lessonId || !mounted.current) return { status: "error", message: "Select a supported exercise and lesson first." };
    if (busy.current) return { status: "error", message: "An exercise is already being prepared." };
    busy.current = true;
    let saved = false;
    try {
      const scope = { courseId, lessonId };
      const query = new URLSearchParams({ course: courseId, lesson: lessonId, domain: input.domain });
      const { match } = await json<{ match: Match | null }>(`/activities/guided-source?${query}`);
      if (!match || match.domain !== input.domain) return { status: "error", message: "No matching course evidence for this supported exercise. No activity was created." };
      if (!mounted.current) return { status: "error", message: "The lesson changed; no exercise was created." };
      const spec = makeGuidedActivitySpec(courseId, lessonId, match.domain, match.source);
      await json("/activities/preview", { ...scope, spec });
      if (!mounted.current) return { status: "error", message: "The lesson changed; no exercise was created." };
      const result = await json<{ id: string }>("/activities/specs", { ...scope, spec });
      saved = true;
      if (!mounted.current) return { status: "error", message: "The lesson changed. The exercise was saved in the original lesson but was not opened." };
      const session = await json<ActivitySession>("/activities/start", { ...scope, activityId: result.id });
      if (!mounted.current) return { status: "error", message: "The lesson changed. The activity was saved in the original lesson, but was not opened." };
      onStart(session);
      return { status: "ok", message: `Opened ${session.spec.title} on a new activity board. This is a generated practice template linked to your course source, not a copy of a course question.` };
    } catch {
      return { status: "error", message: saved ? "The exercise was saved but could not be opened. Check Activities in the original lesson." : "The exercise could not be created. Your existing board is unchanged." };
    } finally { busy.current = false; }
  }, [courseId, lessonId, onStart]);
  useFrontendTool({ name: "make_course_activity", description: "Open a generated, course-linked force and motion or linear graph practice exercise on a new board, only on explicit request.", parameters: schema, handler }, [handler]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const host = window as Window & { __studyaiMakeCourseActivity?: typeof handler };
    host.__studyaiMakeCourseActivity = handler;
    return () => { delete host.__studyaiMakeCourseActivity; };
  }, [handler]);
  return null;
}
