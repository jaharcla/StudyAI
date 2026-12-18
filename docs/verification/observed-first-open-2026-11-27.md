# Observed first-open check (wakeup #3, 2026-11-27)

Ran the real dev stack (`npm run dev`) and loaded `http://127.0.0.1:5183/` in a fresh browser at 762×428, then captured a screenshot and a student-perspective vision review. This is the first *observed* check toward the "student wants it" goal — prior iterations only verified tests.

## What the live screen actually showed (seeded CHEM 120 / Quantum theory)
- Top: breadcrumb CHEM 120 > Quantum theory; view tabs Canvas/Lecture/Split (+Notes); global Study/Studio/Concepts.
- A due-review strip: "Plan 2026-11-28, step 1 of 2 — A review of c120-module5 is due…" with a strong **Continue** button.
- Board: "Board 8", Objects, More, Check diagram, Analyze board, Labels; content includes Vector 564.26, Force 200.75, equations, a clipped "New concept / Add a definition" card; Narrate board top-right.
- Tutor: "opencode-go · hy4-flash-free", LESSON CONTEXT card, the same plan repeated under "Recommended in Today" with "Open step", START WITH chips, and **two** "AI can make mistakes" disclaimers.
- **My orientation copy and showcase tip were NOT present** — they only render in the empty-state overlay, which never appears in the seeded course (`canvas-empty-state` / `canvas-showcase` / `canvas-orientation` all absent in DOM).

## Honest student verdict from the screenshot
- "Continue" makes the first click easy. Breadcrumb and tutor scoping are reassuring. Cited pages promise is cool *if it works*.
- But: **"where is my PDF?"** — no PDF title/thumbnail/viewer; "Lecture" is a guess. The same plan is repeated twice (strip + tutor) with two CTAs ("Continue" / "Open step"). Text is clipped ("c120-mod…", "Stud…", recommendation cut off). Internal labels ("Board 8", "Check diagram" on an empty board, "Narrate board" on an empty board). At 762px the view labels are hidden by CSS (`@media max-width:760px .view-label{display:none}`), leaving icon-only tabs. Chat input not visible in the screenshot.

## Why I did not change code this iteration
Every candidate fix is a pinned contract: view-tab names are used by 10+ e2e specs (exact accessible names); the review-strip/Coach split is a deliberate ownership decision (`shell-ownership:58`); board action buttons are asserted visible on fresh boards by 7+ specs; empty-state has a one-button contract. The narrow-width icon-only tabs are an intentional mobile space tradeoff. Changing any of them without observed student evidence that it helps is churn, not product work.

## Real next step
The goal requires observed student behavior, not more code guesses. Put this exact first-open flow in front of an actual student and record where they hesitate; then change only what the observation proves confusing. Until then the goal is NOT complete.

Note: dev stack was started for this observation and left running (PID from proc_8ea639197537); stop it when done to free ports.
