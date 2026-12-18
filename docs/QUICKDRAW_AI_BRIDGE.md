# Quickdraw AI Bridge

This bridge is integrated in `CanvasStudio.tsx`. It uses the Quickdraw store/editor, Zod, and CopilotKit v2 to provide canvas context, read tools, and reviewable action proposals. The user must apply a proposal before it changes the board.

## Exports

- `buildCanvasAIContext(options)` in `src/canvas/ai/canvas-context.ts`
- `canvasActionSchema`, `validateCanvasAction`, `proposeCanvasAction`, `approveCanvasProposal`, `canvasFingerprint` in `src/canvas/ai/canvas-actions.ts`
- `useQuickdrawAIBridge(options)` in `src/canvas/ai/canvas-bridge.ts`

Context includes board/course/lesson scope, selected shapes, visible native shapes, typed text, arrow endpoints, spatial relationships, and nearby structured scientific objects. Raw draw/highlight strokes include point count, bounds, and at most six sampled points; coordinates are not interpreted as scientific handwriting. Text bounds are marked as approximations because Quickdraw's native text-layout helper requires a browser canvas.

Actions allow native geo, arrow, line, text, and note shapes. Updates only allow validated geometry and per-type properties. Every action is Zod parsed, scope checked, and captured against a canonical board fingerprint. Approval rejects changed boards, stale proposals, missing IDs, unsupported shapes, and invalid geometry. Approved mutations use one Quickdraw store transaction, retaining native IDs on updates and using store history for undo/redo. Connections create a native arrow between two shape centers and record both IDs in arrow props.

## CanvasStudio integration

`CanvasStudio` calls `useQuickdrawAIBridge` with the active board, course, lesson, selection, viewport, and structured objects. CopilotKit receives bounded context and exposes `get_canvas_state` and `propose_canvas_action`. The handler records proposals for review; the Apply path checks the authoritative board revision before saving. Stale or cross-board proposals are rejected. Math and scientific-object proposals use their own validated approval paths.

## Verification

- `npx vitest run tests/canvas-ai-bridge.test.ts`: 6 tests passed.
- `npx tsc -b --pretty false`: passed.

The recorded focused test covers selected/visible context, typed text, arrow and rotated bounds, stroke summaries, nearby objects, size limits, create/update/move/delete/connect, invalid inputs, stale proposals, board isolation, and undo/redo. This is a historical focused result, not a fresh full-checkout verification; see [INTEGRATION_VERIFICATION.md](INTEGRATION_VERIFICATION.md).

## Limitations

- Handwriting interpretation is not implemented; freehand stroke coordinates are summarized only.
- Text bounds are approximate and do not account for browser-specific glyph metrics or line wrapping.
- Connectors are native arrows with endpoint IDs in metadata; endpoints do not auto-follow later shape moves.
- Image creation, arbitrary Quickdraw props, cross-board edits, and automatic AI edit execution are unsupported.
