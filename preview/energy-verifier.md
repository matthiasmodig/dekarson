# Energy export verification (development shadow mode)

This read-only verifier keeps the existing Homey export jobs as the sole writers.
It compares complete Google Sheets tabs against the original Homey queue records;
sent status alone never proves that a row was received. It never schedules a
retry, changes a Logic variable, compacts an archive, appends a row, or runs a
Homey flow. An already compacted record is reported as archived, not re-verified.

## Development use

The authenticated endpoint is `GET /preview-api/energy-verification` in the
existing preview server. It requires the caller's existing upstream administrator
session; only counts are returned, never full rows or credentials. Concurrent
requests are rejected and successful reports are cached for two minutes.

Set the following in Render's environment (not in source):
- `ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT`: the private service-account JSON, with
  access as **Viewer** to only the four relevant private spreadsheets.
- `ENERGY_VERIFIER_SHEETS`: JSON mapping keys `legacy235`, `legacy236`,
  `v2235`, `v2236` to the four actual spreadsheet IDs.

The service obtains a short-lived access token with the Sheets read-only OAuth
scope. It reads metadata, then the full known table width and row range.
Unreadable, oversized or unrecognised tables cannot prove missing values.
There is no public sharing requirement and no sheet write API.

## Before transfer of operational responsibility

1. Configure and verify the private Google connection and a successful live
   read-only run with all ten tables available.
2. Run parallel comparisons over at least one full day including hour/day
   boundaries and recovery from an interrupted source. Treat a missing result
   younger than 15 minutes as pending; conflicts/duplicates require review.
3. Establish an independently scheduled durable runner with narrow source
   credentials. The current free preview web service is not such a runner.
4. Implement a separate, durable, single-writer recovery/acknowledgment workflow:
   persist exact rows before dispatch; use property/period idempotency keys,
   re-read the target after any uncertain request, and only acknowledge the
   original attempt when exact data and attempt identity match. Test outages
   and rollback. Existing legacy queues and v2 archive consumers must keep
   historical data until verified durable storage is proven.
5. Switch ownership one series at a time; retain a rollback and do not disable
   Homey collection or local control. No cutover is part of this shadow build.

Run tests with `node tests/energy-verifier.test.mjs`; they are also imported by the
existing preview build regression test. Tests use synthetic records and mock
source reads; real private snapshots must remain out of the public repository.
