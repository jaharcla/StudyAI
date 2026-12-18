# Action ownership audit

## Rule

Tutor and analyzers propose. ApplicationService validates and executes canvas writes.
LearningService is the only mastery/FSRS authority. The existing recommender is the only
practice-scheduling authority. Persistence happens once, in `saveCanvasDocument`.

## Write paths found before this change

| Path | Authority problem | Resolution |
| --- | --- | --- |
| `POST /api/canvases` handler (`server/api.ts`) | Second, revision-blind board writer behind the revision-aware handler | Removed; unreachable duplicate |
| `POST /api/canvases` (`canvas-persistence/http.ts`) | Wrote directly through `saveCanvasDocument` | Delegates to `ApplicationService.execute` |
| Tutor edit, QuickDraw, object and artifact apply (`CanvasStudio.tsx`) | Four UI paths applied proposals locally | Still prepare locally, but all persist through `postDocument` with explicit `intent`/`source` and a stable `actionId` |
| Freehand/autosave, import, board actions | Student writes | Same `postDocument` path, `canvas_save` / `student` |
| `recordActivityEvidence`, `submit`, `rate`, `recordPracticeAnswer` | All already inside `LearningService` | Unchanged; new `recordCanvasMisconception` reuses `recordActivityEvidence` |

## Action contract

`{ actionId, expectedRevision, intent, source, target, payload }` is validated in
`server/application-service.ts`. The service:

- rejects a stale `expectedRevision` with `409 stale_revision`;
- returns the stored result for a previously seen `actionId` (`replayed: true`) with no write, and rejects reuse of an id whose payload (document or board name) differs with `409 action_id_conflict`;
- records one ledger row per successful action (`canvas_actions`), giving observable history;
- commits the board write and the ledger insert in a single immediate transaction, so a failure between them rolls the board back instead of leaving an advanced board with no ledger row (which would make the client's retry fail `409 stale_revision`);
- routes every actual write through `saveCanvasDocument`, which still rejects stale revisions
  and treats an unchanged document as a no-op.

## Deliberate second authority

Learning-activity boards are created and saved by `LearningActivityService`
(`server/learning/activities/service.ts:136` and `:293`). They are owned by an activity
attempt, validated by `validateActivityCanvasWrite`, and each create/save is wrapped in its
own immediate transaction. They are scoped by `attemptId` rather than an action id, so they
do not go through the action ledger; forcing them through it would mix two ownership models
without adding safety. The persistence handler's no-`application` fallback is only exercised
by unit tests (`tests/canvas-persistence.test.ts`); production `server/api.ts` always supplies
the `ApplicationService`.

## Remaining notes

- Physics-correction edits from the object editor still reach the boundary as `canvas_save`
  from `student`; they are not yet labelled `physics_correction` / `analyzer` because the editor
  commit callback is shared with ordinary edits. Mastery is unaffected either way.
- FSRS card scheduling for canvas misconceptions is created through `LearningService.ensureCard`;
  no second scheduler was introduced.
