# Egypt government tender source — isolated rollout

## Verified official source

- Public e-Procurement System of Egypt (EONEPS): https://www.eps-gags.gov.eg/
- The public landing page exposes recent operations across works, goods, services and other categories.
- The EONEPS introduction describes the system as the Egyptian government e-procurement channel for goods, works and services.
- A separate government procurement portal is referenced by Egyptian government materials at https://etenders.gov.eg/.

## Import safety rules

1. Egypt records use `country=EG` and `source_key=egypt-eoneps`.
2. Deduplication is scoped to the Egypt source using `(source_key, external_id)`.
3. Existing record status is deliberately excluded from the UPSERT update clause.
4. No records are deleted or closed because they disappear from a source response.
5. A failed or empty parse must stop before any database write.
6. No authentication, supplier registration, bid submission, or restricted documents are accessed.

## Rollout status

The isolated persistence adapter and unit tests are staged on `feature/egypt-tender-import-isolated`.
The live public list/detail response structure still requires a verified fixture before the fetch/parser can be enabled or added to the scheduler. Do not enable a production cron or merge this branch until that validation and preview-database isolation are complete.
