# Render consolidation (Dekarsön)
 
The production server retains its existing climate verification routes and adds two separately authenticated, read-only bridges compatible with the existing Homey clients. Nothing is scheduled by the Node process.
 
- Energy: `POST /shadow-ingest`, `GET /shadow-feedback`. Only attempt-bound, unacknowledged queue entries may authorize feedback; complete source reads and exact wire-row/attempt matches are required. Empty queues cause no Google requests; only necessary tabs are read. The separate legacy scratch workbook retains its existing copy/cleanup guard.
- NIBE: `GET /api/private/nibe-snapshot`. Authorized requests only. At most one collection is in flight, successful data is cached for 55 seconds, the device identity for one hour, and the OAuth token until its expiry margin. Stale data over 180 seconds is not returned. A source failure backs off at least a minute (or longer if indicated by Retry-After); no synthetic data or refreshed timestamps are generated.
 
## Secret configuration (Render UI, never in Git)
 
Keep the existing production environment variables untouched. Copy the following existing values into production securely, without publishing them or saving them in source:
 
| Source | Source key | Production key |
| --- | --- | --- |
| dekarson-dev | ENERGY_SHADOW_INGEST_TOKEN_HASH | ENERGY_SHADOW_INGEST_TOKEN_HASH |
| dekarson-dev | ENERGY_VERIFIER_SHEETS | ENERGY_VERIFIER_SHEETS |
| dekarson-dev | ENERGY_VERIFIER_235_BUFFER | ENERGY_VERIFIER_235_BUFFER |
| dekarson-dev | ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT | ENERGY_SHADOW_GOOGLE_SERVICE_ACCOUNT |
| home-control-preview | MYUPLINK_CLIENT_ID | MYUPLINK_CLIENT_ID |
| home-control-preview | MYUPLINK_CLIENT_SECRET | MYUPLINK_CLIENT_SECRET |
| home-control-preview | NIBE_BRIDGE_TOKEN | NIBE_BRIDGE_TOKEN |
 
The energy credential uses a separate key from production climate to preserve the existing distinct access scopes. All variables must be present before operational cutover. No Supabase or Homey OAuth settings from home-control-preview are needed by the NIBE bridge.
 
## Ordered activation and rollback
 
1. Run `node --test tests/energy-verifier.test.mjs tests/climate-verifier.mjs preview/climate-verifier.test.mjs tests/consolidated-prod.test.mjs`, then deploy production once; verify the exact deployed commit and existing climate health/receipts. Until credentials are configured, added routes fail closed.
2. Keep the two original Render services active. Test the production NIBE endpoint with the existing authenticated Homey client without switching the scheduled flow. Require a recent timestamp, expected points and a valid current snapshot. Switch only the NIBE client's hostname after the separate test; read back the definition and at least two subsequent successful minute updates. If freshness or validity fails, restore the previous flow definition immediately.
3. For energy, avoid overlapping any old and new work that accesses the same scratch workbook. Wait for the old hourly job to finish, then move exactly one scheduled client to production. Verify a fresh receipt, exact attempt identities and complete selected source coverage; compare queue behavior and absence handling across a full cycle. Never change the Homey collection schedule or discard unverified historical rows. Restore the original flow if the verification fails.
4. Only when each corresponding client is proven healthy may its old service be suspended. Resume before any development session that needs it. Keep the production service and source archives unchanged.
5. The old dev health prewarm is unnecessary once production is continuously available through NIBE; remove it only after successful live cutover, preserving an explicit failure/retry path for cold starts or outages. Do not reduce the NIBE minute schedule until every downstream freshness contract (including the 120-second thermal power/COP threshold) can support the new interval.
 
Do not change the climate control steps, the Modbus setup or the 15-minute source collection.
