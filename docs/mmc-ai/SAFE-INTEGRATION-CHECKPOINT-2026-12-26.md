# MMC AI — Safe Integration Checkpoint (2026-12-26)

## Scope and safety
- Working branch: `work/mmc-ai-safe-integration-2026-12-26`, created from current `main`.
- No production deployment, database migration, subscription/payment change, tender sync change, or portal UI change is authorized by this checkpoint.
- Render AI staging and construction preview are separate services and must not be treated as proof of the same source revision.

## Verified repository baseline
- Current `main` contains the MMC AI workspace routes, document/takeoff/BOQ/BIM/schedule/risks/contracts modules, and a focused test script `npm run test:mmc-ai`.
- Current `main` focused suite includes UI, PDF preflight/text extraction, DXF takeoff, PDF takeoff, project access, schedule, IFC inspection, and plan calibration tests.
- Current `main` acceptance workflow is configured for the older `feature/mmc-ai-construction-intelligence` branch; it is not automatically a validation workflow for this work branch.
- Latest visible checks on current `main` include failures in unrelated workflows. They do not establish an MMC AI test failure or success.

## Historical engineering branches reviewed
### `feature/mmc-ai-upload-workflow`
- Contains additional quantity-surveying foundations: canonical quantity records, measurement kernels, MEP and finishes kernels, scope evidence discovery, and a deterministic BOQ draft compiler.
- Its comprehensive quantity-surveying specification explicitly requires source traceability, engineering measurement rules, human review, and a distinction between evidence extraction and completed quantities.
- Its last inspected commit is from 2026-11-11. Its checks showed the MMC AI focused test job passing, but a separate general test job failed (87 passed, 2 failed); the logged failure included missing `node-cron` in the runner environment.
- Comparing it to current `main` shows 36 commits ahead and 597 behind, with a divergent history. It must not be merged wholesale.

### `feature/mmc-ai-drawing-reader-integration` and `feature/mmc-ai-boq-import-foundation`
- These branches contain more PDF evidence/vector/OCR integration work and discipline classification/takeoff code.
- They are also highly divergent from current `main` (over 590 commits behind) and include broad unrelated changes. No wholesale merge is acceptable.

### `feature/mmc-ai-v15-takeoff-bim-review`
- Contains a small number of commits but is primarily a separate V15 source bundle and deployment/documentation material, not a safe direct integration base.

## Work added to the isolated branch
- Added the deterministic measurement kernel module from the reviewed historical source: average-end-area earthworks (cut/fill separately), prismoidal volume, rectangular concrete net volume with explicit void deductions, and reinforcement schedule weight by bar diameter and scheduled cut length.
- Added focused tests for the above calculations and included them in `npm run test:mmc-ai`.
- Adapted the quantity-record converter to preserve both array-shaped and named-object measurement inputs.
- Added a real-kernel-to-quantity-record integration test using the prismoidal calculation.
- Unsupported measurement method names are rejected rather than silently classified as a generic rule-based calculation.

## PDF-to-BOQ integration added
- Added `structural-pdf-quantity-bridge.js` to convert the existing explicit structural schedule parser rows into canonical quantity records.
- The bridge requires caller-supplied project ID, document ID and revision; it preserves every source PDF page and source excerpt (including all reinforcement bar schedule pages), formula, parser engine and raw detail inputs.
- Every bridged record remains `measured_ready_for_review`; the bridge does not approve quantities.
- Extended the PDF golden-fixture test to exercise the full parser → quantity-record → BOQ-draft path and assert that all resulting BOQ items remain `draft_requires_review`.
- This is a schedule-layout pilot only: the existing parser rejects scanned/image-only PDFs and does not claim general drawing understanding.

## Integration decision
Use current `main` as the only integration base. Port individual, reviewed MMC AI modules and tests from historical branches as isolated changes. Do not merge historical branches or replace current MMC AI routes/UI wholesale.

## Required sequence and gates
1. Establish a reproducible clean baseline by running `npm ci` and `npm run test:mmc-ai` against this branch.
2. Port canonical quantity record model + adapter + focused tests as one isolated change.
3. Port measurement kernels in small discipline-specific groups, with unit tests and explicit unit/measurement-rule validation.
4. Port BOQ draft compiler only after record model passes; preserve source IDs, derivation formulas, units, duplicate warnings, and review states.
5. Integrate PDF evidence/vector/OCR/calibration separately. OCR/text/vector evidence must not be represented as an approved quantity.
6. Verify DXF and PDF on owner-provided representative drawings against engineer-reviewed ground truth. Reject unclear scale/units and surface failed processing visibly.
7. Only after the above gates pass, prepare a preview deployment for explicit user testing. Production remains blocked pending explicit approval.

## Acceptance rules
- No quantity is final solely because OCR, geometry extraction, or a heuristic classifier returned a result.
- Every quantity must have a source, revision/page or model element, formula/derivation, unit, assumptions, and review state.
- Scope discovery may report evidence detected or not evidenced; it must not claim a discipline is absent solely because keywords were not found.
- BOQ compilation creates a draft and must not silently delete/merge duplicate scope or combine unlike units/specifications.
- Any unsupported format or ambiguous scale must return a visible, actionable failure rather than a success-shaped empty result.
