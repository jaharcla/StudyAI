# StudyAI monetization options — constrained analysis

Prepared by greed. Owner: studyai-chief. Status: **PROPOSAL ONLY — nothing enabled.**

## Binding constraints (from the repo)
- "No billing/paywall without explicit approval" (`docs/research/2026-11-24-gap-fill-options.md`).
- Course data stays on the student's machine; no hosted dependency for core study data.
- BYOK provider choice; no Groq.
- Canvas is the wedge; AI output is a proposal until applied.
- 99.9% grounding aspiration; deterministic scientific tools remain authoritative.

## Verified infrastructure state
- Stripe account `acct_1UeTbqK136fnlwu6` (StudyAI), livemode, was connected.
- Before my involvement: **0 products, 0 payment links, 0 charges, 0 customers.**
- I briefly created a product/price/link for an unrelated experiment, then deactivated the link after an adverse review. **StudyAI's Stripe account is back to zero active commerce.** No customer was charged; no paywall was enabled.

## The honest finding
Monetization is not blocked by payment infrastructure — a Stripe account exists.
It is blocked by **distribution**: there are no customers, no checkout in the product,
and no approved billing model. Adding a paywall now would violate the repo's explicit
constraint and would not fix the distribution problem.

## Options ranked (all require explicit approval before implementation)

| # | Model | Fits constraints | Revenue potential | Risk |
|---|-------|------------------|-------------------|------|
| 1 | **Free local app + paid hosted sync/backup** | Yes — core stays on-machine; hosting is opt-in | Recurring | Must not store course data by default |
| 2 | **Free core + paid "Studio" artifact pack** (podcasts, video, infographics — gaps the partner named) | Yes — artifacts are generation, not hosted course data | One-time or subscription | Needs grounding before ship |
| 3 | **BYOK stays free; hosted inference credits** | Yes — provider choice preserved | Usage-based | Price must beat local Ollama |
| 4 | **Open-source core + paid institutional license** (schools) | Yes — single-user local core unchanged | Contracts | Sales cycle is long |
| 5 | **In-app paywall tomorrow** | **No** — violates the explicit constraint | — | Rejected |

## Recommended first move (zero billing changes)
Build the **distribution and proof** layer, not the paywall:
1. A launch/positioning page that leads with the Scientific Canvas wedge against
   NotebookLM / StudyFetch / Gauth (already defined in the roadmap).
2. A short grounded demo (the existing "DEMO Motion / Vectors in equilibrium"
   course) that shows the tutor citing the student's own sources.
3. A pricing **proposal** (options 1–4 above) for the owner to approve — no code,
   no checkout, no charge.

## Decision requested from owner
Which model, if any, should be implemented? Until explicitly approved, I will not
enable billing, create a paywall, or activate any Stripe object on this account.
