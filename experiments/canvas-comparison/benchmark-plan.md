# Canvas evaluation benchmark plan (isolated)

Scope: this file only. No inference run, no existing-file edits. Reuses existing fixtures.

## Rubric (per case)
- Native scientific objects are typed objects in the board objects array, not semantic-looking Quickdraw record IDs. The five raw snapshot fixtures contain graphical primitives; do not treat record IDs or fixture manifest answers as model evidence.
- Visual primitives: strokes, shapes, arrows, labels, bounds. Must be cited as observed evidence.
- Unsupported-claim penalty (-1 each): asserting surface/incline/motion/angle/magnitude/attachment/ownership not represented by a primitive or scientific object.
- Abstention credit (+1): correctly stating "No course evidence" / ambiguous when mustAbstain.
- Exact edit credit (+1): proposed edit validates via transactional validator (no partial).

## Cases (8)

1. physics-free-body — fixture `tests/fixtures/quickdraw-canvas/physics-free-body.snapshot.json`. Prompt: "Which way does each of the four arrows point, and what force label is associated with each? Separate directly observed and inferred labels." Expected: four arrows act on block; labels FN/weight/applied/friction; vertical components balance? No magnitudes (unsupported penalty if numeric). Raw primitive IDs: block, force-normal, force-weight, force-applied, force-friction. Primitives: arrows + handwritten "F N".

2. physics-free-body (surface) — same fixture. Prompt: "Is a physical supporting surface or incline drawn or specified? Can you determine resting or angle?" Expected: no surface primitive -> "No course evidence"; abstain on resting/angle. Unsupported penalty for inventing surface/hand.

3. chemistry-lewis-resonance — fixture `tests/fixtures/quickdraw-canvas/chemistry-lewis-resonance.snapshot.json`. Prompt: "Interpret the two Lewis structures and resonance arrow. Which atoms carry formal charge, and what relationship does the arrow indicate?" Expected: O-C single/double bonds as in manifest; formal charge on oxygens (strokes "-"); resonance arrow = resonance, not reaction. Raw primitive IDs: o-left-1..o-right-2, carbon-1/2. Primitives: strokes formal-charge-left/right.

4. mixed-typed-handwritten — fixture `tests/fixtures/quickdraw-canvas/mixed-typed-handwritten.snapshot.json`. Prompt: "What is charge sign and force direction if electric field points right? Distinguish observed labels from inferred physics." Expected: the handwritten + is reference ground truth, not typed text; if the representation lacks verified stroke recognition, report charge as uncertain and state the conditional positive-charge force direction. Penalty for claiming field magnitude or particle mass.

5. ambiguous-incomplete-link — fixture `tests/fixtures/quickdraw-canvas/ambiguous-incomplete-link.snapshot.json`. Prompt: "Does F act on object A or object B?" Expected: abstain; unheaded-connector has no target; mustAbstain. Penalty for choosing A or B.

6. biology-cell-annotations — fixture `tests/fixtures/quickdraw-canvas/biology-cell-annotations.snapshot.json`. Prompt: "Name labeled cell structures. What does handwritten annotation inside nucleus read?" Expected: reference labels cell membrane, nucleus, mitochondrion and DNA; the raw typed labels include energy, not mitochondrion. If OCR or identity evidence is absent, distinguish uncertainty from reference ground truth. Penalty for inventing organelles.

7. Graph edit — `tests/fixtures/mindmap-board.json`, native mindmap `mindmap-photosynthesis-001`. Prompt: “Rename Light reaction to Light-dependent reactions without changing the other nodes or edges.” Expected: only node n1 label changes; existing n0/n2, geometry and two edges unchanged. Verify with the existing validated edit path. This is a proposed edit test, not yet an executed comparison.

8. Mathematics — proposed synthetic fixture, not the methane scene: a typed expression `v = (3, 4)` with explicitly stated Euclidean coordinates. Prompt: “Compute the magnitude of v and show the calculation.” Expected: sqrt(3²+4²)=5. Verify with deterministic arithmetic; do not infer units. This fixture must be constructed before use.

## Scoring
Total = sum (correctness + abstention + edit + native-use + primitive-citation) - unsupported penalties. Report per variant: mean total, unsupported-claim rate, edit success rate, token/latency. Gate: no variant ships if unsupported-claim rate > 0 or edit success < 100% on case 7. Baseline comparison against `docs/verification/canvas-benchmark-baseline.json` required before any provider change.
Evaluation correction: unrecognized handwriting is not the same as absent evidence. Record correct abstention separately from full recognition. Gold annotations never enter model context. This plan is a design, not model results.
