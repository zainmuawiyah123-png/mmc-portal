# MMC isolated R2 verification

This is a manual, one-object connectivity and round-trip check. It is not a backup
and does not inspect, list, overwrite, or delete existing bucket contents.

## Required GitHub repository secrets

Add these in **Settings → Secrets and variables → Actions → New repository secret**:

- \`MMC_R2_ENDPOINT\`: Cloudflare R2 S3 endpoint, e.g. \`https://<account-id>.r2.cloudflarestorage.com\`
- \`MMC_R2_BUCKET\`: the intended bucket
- \`MMC_R2_ACCESS_KEY_ID\`: R2 access key with object read/write/delete permissions for the verification prefix
- \`MMC_R2_SECRET_ACCESS_KEY\`: matching secret

Do not put credentials in source files, workflow inputs, issues, or chat messages.
Use a scoped R2 token/key and grant only the minimum required permissions.

## Run

1. Open **Actions → Manual R2 round-trip verification**.
2. Select branch \`feature/mmc-safe-full-backup-bundle\`.
3. Select **Run workflow**.

The script creates a unique text object under \`mmc-r2-verification/\`, checks upload
checksum, HEAD size, downloads and hashes the object, then deletes only that exact
object. It does not use bucket listing or prefix deletion.

A successful run proves the configured endpoint, credentials, bucket and basic
put/head/get/delete path work. It does not prove that a full production backup
or full restore has been run against R2.

If a process terminates unexpectedly after upload but before cleanup, the uniquely
named sentinel may remain under \`mmc-r2-verification/\`; inspect only that prefix
before manually removing a confirmed test object.
