# Competitive verdict — why a student would *want* StudyAI (2026-11-27)

Goal: a student prefers StudyAI over NotebookLM / StudyFetch / Gauth.

## What competitors actually deliver (web evidence, not vibes)

- **NotebookLM (Gemini Notebook):** free, one URL + Google login, clickable citations to the exact passage, source-scoped answers, Audio Overviews (the iconic hands-off review feature), mind maps, slide decks, flashcards, quizzes, video overviews, and now Interactive Learning Overviews that recommend which Studio output fits the material. Reviewers repeatedly say the features "earn their keep" and map to real study routines; its own weak spot is that the student still stitches the pieces into a study session. (xda-developers, makeuseof, Google blog, lynote.ai, simplilearn)
- **StudyFetch:** uploads PDF/slides/recordings/handwriting → flashcards, quizzes, summaries, tutor. Base $7.99/mo, Premium $11.99/mo; Premium is positioned for STEM/heavy users. (studyfetch.com, dupple, ask-maeve)
- **Gauth:** 100M+ students, phone app, photograph a problem → OCR → step-by-step answer. Homework-answer speed is the product; no deep understanding loop. (howtogeek, nibble)

## Honest parity assessment

| Student job | NotebookLM | StudyFetch | Gauth | StudyAI |
|---|---|---|---|---|
| Grounded Q&A with clickable source | Excellent, free, instant | Yes | Answer-first | Good (FTS5 + citations) |
| Audio / video overview | Excellent | Partial | No | Narration only (board walkthrough) |
| Flashcards / quizzes from upload | Excellent | Excellent | No | Yes, gated by review |
| Photograph homework → answer | No | Partial | Excellent | No (Gauth's core) |
| **Understand + check a student's own scientific drawing** | **No** | **No** | **No** | **Yes — unique** |
| **Drawing error → durable mastery → targeted practice** | **No** | **No** | **No** | **Yes — unique** |

## Chief decision: the wedge is the only defensible reason to prefer us

NotebookLM wins on zero friction, free, and breadth of polished outputs. We cannot out-Google it on audio, citations, or distribution. StudyFetch wins on guided artifact breadth; Gauth wins on homework speed. Chasing parity is a losing game.

The one thing no competitor does is **reason about the student's own hand-drawn scientific work and turn an error into practice** (`tests/e2e/canvas-check-journey.spec.ts`: draw wrong normal force → Check diagram → detects misconception → creates a "Normal force direction" recommendation; `server/learning/service.ts:145-194` makes it durable and deduplicated). That is our "want" moment.

## What blocks the want today

1. **The student cannot find it.** First run is a bare canvas; the check action and its payoff are undiscoverable. NotebookLM's Interactive Overviews literally recommend the next useful artifact — we need the equivalent for the canvas check.
2. **The student cannot reach it.** clone → npm ci → API key → four services → localhost. NotebookLM is a URL.
3. **No passive re-engagement.** NotebookLM's Audio Overview pulls students back; our narration exists but is not a first-class recall loop.

## Decision order (product, not revenue)

1. Make the canvas-check payoff discoverable and legible on first use — the "wow" must happen inside one minute.
2. Remove the install/key barrier (one-command local start or hosted demo).
3. Add a passive review loop that brings students back (narration/audio as a first-class artifact).
4. Only then revisit monetization of the open-core edition.

Verification of this verdict requires observed student behavior, not a green test suite.
