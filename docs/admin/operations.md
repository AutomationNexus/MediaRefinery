# Operations

This runbook covers day-to-day operation of the MediaRefinery service. For first install steps, read [../getting-started/installation.md](../getting-started/installation.md). For system and per-user settings, read [configuration.md](configuration.md). Review [../security/threat-model.md](../security/threat-model.md) before exposing an instance beyond local validation.

## Runtime Shape

- Backend: FastAPI served by uvicorn.
- Frontend: Vite build served as static files by FastAPI.
- Worker: in-process APScheduler coordinator for optional auto-scan polling.
- System settings: SQLite at `/data/databases/config.db`.
- Per-user state: SQLite at `/data/state.db`.
- Analysis: derived asset signals are stored in SQLite (`asset_analysis`); media bytes are not persisted.
- Encryption: `/data/master.key` (auto-created on first boot).
- Container port: `8765`.
- Local development port: commonly `8080`.

## System configuration

Deployment knobs (Immich URL, base URL, demo mode, sampling, OCR, rate limits) live in `config.db`. See [configuration.md](configuration.md#system-settings-configdb). An admin edits them in the dashboard or with `PATCH /api/admin/config/{key_path}`; demo mode and the ffmpeg path can only be changed on the server. Restart the service after a change.

## Local Service

Seed `config.db` under `/data` (see [development/local-development.md](../development/local-development.md)), then:

```powershell
.\.venv\Scripts\python.exe -m uvicorn --factory mediarefinery.service.app:create_app --host 0.0.0.0 --port 8080
```

Demo mode: set `system.demo_mode` true in `config.db` before starting (see [configuration.md](configuration.md#common-use-cases)).

## Docker

```bash
docker compose -f templates/docker-compose.example.yml up -d --build
curl --fail http://127.0.0.1:8765/api/health
# set system.immich_base_url / system.base_url, then restart; see configuration.md
```

Notes:

- The image runs as the unprivileged `mediarefinery` user.
- `/data` must persist across container recreates.
- `/config` is reserved for future operator-mounted service configuration.
- The Dockerfile installs service, ONNX classifier, and OCR runtime dependencies.
- Video and GIF sampling is off by default (`system.media_sampling.enabled`). With sampling enabled, originals are downloaded through Immich to a bounded temp file, sampled with ffmpeg, classified with the active model's video aggregation strategy, and deleted after analysis. Oversized, too-long, missing-ffmpeg, and extraction failures fall back to preview classification and are recorded in asset analysis.
- OCR runs locally when the `rapidocr-ppocrv5-english-onnx` bundle is installed from the catalog and `system.ocr.enabled` is true.
- Adult subtype classification is a separate optional model slot. The curated catalog does not ship an act-level model; admins can register a local ONNX profile with explicit output labels, thresholds, preprocessing, and an acknowledgement from the Models tab.
- Semantic asset search calls Immich `POST /api/search/smart` with the signed-in user's bearer token when the dashboard search mode is `semantic`. Returned Immich assets are mapped back to rows already visible to that MediaRefinery user; unknown or other-user rows are skipped. If Immich Smart Search is missing or unavailable, the response falls back to local metadata/OCR search and labels the source as `metadata_fallback`.
- Event groups are stored locally from derived analysis metadata. Manual rename, merge, split, remove, and reset operations change only MediaRefinery review state and audit rows; they do not rename Immich albums or move/delete media.
- Public release images are published by the release workflow on semantic-version tags. For a release tagged `vX.Y.Z`, the expected stable image tags are `vX.Y.Z`, `X` (major only), and `latest`.

## Master Key

Resolution order:

1. `/data/master.key`, exactly 32 raw bytes.
2. First-run generation of `/data/master.key` with mode `0600`.

Back up `state.db`, `databases/config.db`, and `master.key` together. A database backup without the matching key cannot decrypt stored Immich tokens or API keys.

## Upgrade Notes

Before upgrading, stop the service and make a [cold backup](#cold-backup-recommended). It must contain `/data/state.db`, `/data/databases/config.db`, and `/data/master.key` from the same point in time.

If an older service install used `/data/state-v2.db`, rename it to `/data/state.db` while the service is stopped. Keep the matching master key.

## Backup

A complete backup holds three files from the same point in time: `state.db`, `databases/config.db`, and `master.key`. The cold backup also contains the rest of `/data`, such as installed models.

The backup and restore commands are for a Linux or macOS shell, not for PowerShell.

### Cold backup (recommended)

Stop the service and pack the whole data directory. `--volumes-from` takes the volume the container really uses, whatever its name is:

```bash
mkdir -p backups
docker stop mediarefinery
docker run --rm --volumes-from mediarefinery -v "$PWD/backups:/out" alpine \
  tar czf "/out/data-$(date -u +%Y%m%dT%H%M%SZ).tgz" -C / data
docker start mediarefinery
```

Look into the file before you rely on it. The list must contain `data/state.db`, `data/databases/config.db`, and `data/master.key`:

```bash
tar tzf backups/data-20260101T000000Z.tgz
```

A container started with `docker run --rm` is gone after the stop. In that case use `-v mediarefinery_data:/data` (your volume name) instead of `--volumes-from mediarefinery`, and start the service again with your `docker run` command.

### Backup while the service runs

The database runs in write-ahead mode: the newest changes can still be in `state.db-wal` next to `state.db`, so a plain copy of `state.db` is not complete. SQLite's online backup makes a complete copy:

```bash
docker exec mediarefinery python -c "import pathlib, sqlite3; pathlib.Path('/data/backups').mkdir(exist_ok=True); [sqlite3.connect('/data/' + name).backup(sqlite3.connect('/data/backups/' + name.split('/')[-1])) for name in ('state.db', 'databases/config.db')]"
```

The copies of both databases are then in `/data/backups`; the next run overwrites them. Copy them out of the volume, together with the key:

```bash
mkdir -p backups/online
docker cp mediarefinery:/data/backups/. backups/online
docker cp mediarefinery:/data/master.key backups/online/
```

Encrypt backups at rest. They contain secrets.

## Restore

1. Stop the service.
2. Delete `state.db-wal` and `state.db-shm` in the data directory if they exist, then restore `state.db`, `databases/config.db`, and `master.key` from the same backup snapshot. If that snapshot holds a `state.db-wal`, restore it too.
3. Ensure the service user can read/write the data directory and that `master.key` is not world-readable.
4. Start the service.
5. Check `/api/health/ready` and then test login with one known account.

First make a [cold backup](#cold-backup-recommended) of the present data, so that you can go back. On a new machine, create the container first with `docker compose -f templates/docker-compose.example.yml create`.

### From a cold backup

Steps 1 to 4 are as follows. Put in the name of your backup file, in both places:

```bash
docker stop mediarefinery &&
docker run --rm --volumes-from mediarefinery -v "$PWD/backups:/in:ro" alpine \
  sh -c "tar tzf /in/data-20260101T000000Z.tgz data/state.db >/dev/null && rm -f /data/state.db-wal /data/state.db-shm && tar xzf /in/data-20260101T000000Z.tgz -C /" &&
docker start mediarefinery
```

The first `tar` reads the whole archive. If the file is missing or damaged, the command ends there and your data stays as it is; start the service again with `docker start mediarefinery`.

### From a backup made while the service ran

With the three files in `backups/online`, steps 1 to 4 are as follows. The files get the owner of the data directory, which is the service user:

```bash
docker stop mediarefinery &&
docker run --rm --volumes-from mediarefinery -v "$PWD/backups/online:/in:ro" alpine sh -c '
  cd /in && test -s state.db && test -s config.db && test -s master.key &&
  mkdir -p /data/databases &&
  rm -f /data/state.db-wal /data/state.db-shm &&
  cp state.db master.key /data/ && cp config.db /data/databases/ &&
  chown "$(stat -c %u:%g /data)" /data/state.db /data/master.key /data/databases /data/databases/config.db &&
  chmod 600 /data/master.key' &&
docker start mediarefinery
```

If one of the three files is missing or empty, nothing is changed.

## Health

`GET /api/health` returns liveness:

```json
{"status":"ok"}
```

`GET /api/health/ready` checks SQLite plus Immich `GET /api/server/version` and, when publicly readable, `GET /api/server/about`. Some Immich deployments require auth for `server/about`; readiness accepts that when `server/version` reports a supported version. It returns HTTP 200 with a status body such as:

```json
{
  "status": "ok",
  "db": "ok",
  "immich": "ok",
  "compatibility": {
    "status": "ok",
    "reason": "Immich 2.7.5 matches the tested compatibility target.",
    "min_version": "2.7.5",
    "max_tested_version": "2.7.5",
    "last_live_smoke": "2026-05-11",
    "server_version": "2.7.5",
    "server_about_version": "2.7.5"
  }
}
```

or:

```json
{
  "status": "degraded",
  "db": "ok",
  "immich": "unsupported",
  "compatibility": {
    "status": "unsupported",
    "reason": "Immich 2.8.0 is newer than the maximum tested 2.7.5; run the live Immich smoke and update compatibility docs before release."
  }
}
```

Operators should treat `degraded` as a readiness warning, not as process death. `immich: unsupported` means the connected Immich version is outside the tested range; `immich: fail` means the load-bearing version endpoint was unreachable, returned an unexpected shape, or `server/about` returned an unexpected non-auth failure.

## Logging

The service emits JSON logs to stdout through `configure_json_logging`. Docker log rotation is host-side. For the default Docker `json-file` driver, configure a cap such as:

```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "50m",
    "max-file": "5",
    "compress": "true"
  }
}
```

## Auto-Scan Polling

Immich 2.7.5 does not expose outbound webhooks for new assets. MediaRefinery therefore has a polling coordinator:

- One APScheduler job runs every 60 seconds.
- Each user's stored settings decide whether that user is due.
- Polling calls Immich `POST /api/search/metadata` with the user's stored API key and asks for assets by upload time (`createdAfter`). A logout does not stop it.
- A scan starts only when there is an asset that is not analysed yet. It skips assets that already have a result for the same checksum and model. A scan started by hand looks at every asset; use it after changing categories, policies, or the OCR or subtype model.
- The remembered upload time moves on only when nothing new was found or the scan really started. A refused scan is tried again at the next poll.
- When a scan fails, is cut off by a restart, or gets an error for some assets, the next poll starts another scan, and further ones follow about 1, 4 and 12 hours after the first failure. An asset that always fails causes at most these four extra scans. After that it is tried again whenever another scan runs. All scans count towards the daily limit.
- 401 (API key rejected) in two polls in a row disables that user's auto-scan setting. After the first one it stays on and shows `api_key_rejected`.
- 5xx and network errors keep the remembered upload time unchanged so the next tick retries.

Auto-scan dispatches through the same production runner factories as manual scans. A user must have an active installed model and a stored Immich API key; otherwise the coordinator skips that user and waits for the next due window (`last_error_code` `no_active_model` or `api_key_required`).

## Model Slots

Model registry rows use task-specific active slots:

- `primary_safety`: the active image/video classifier used for the primary scan result. Older `classifier` rows are still read for compatibility.
- `adult_subtype`: optional admin-registered ONNX profile for detailed adult subtype review queues. Binary-only `sfw/nsfw` models cannot be activated here. Labels must come from the profile's configured `output_labels`, unknown outputs fail closed, and low-confidence top labels enter `review_needed`.
- `ocr`: optional RapidOCR/PaddleOCR bundle for derived text extraction.
- `semantic_embedding`: reserved for a future local CLIP/SigLIP embedding bundle.

Adult subtype profile schema:

```json
{
  "model_id": "local-subtypes",
  "name": "Local Subtypes",
  "model_path": "/data/imports/subtypes.onnx",
  "output_labels": ["user_label_one", "user_label_two"],
  "thresholds": {"user_label_one": 0.7, "user_label_two": 0.8},
  "admin_acknowledgement": true,
  "input_size": 224,
  "input_mean": [0.0, 0.0, 0.0],
  "input_std": [1.0, 1.0, 1.0],
  "input_name": null,
  "output_name": null
}
```

Registration copies the server-local ONNX file into `/data/models/<model_id>.onnx`, computes a SHA256, stores only model/profile metadata in SQLite, and activates the `adult_subtype` slot. Subtype labels are review signals only; primary-category policies remain the only path to actions.

## Asset Search

`GET /api/me/assets` accepts `q`, `search_mode`, `queue`, `media_kind`, and `event_id`:

- `search_mode=metadata` searches stored analysis JSON, derived OCR text, and asset IDs.
- `search_mode=semantic` first calls Immich Smart Search with `POST /api/search/smart`, body `{"query": "...", "page": 1, "size": N, "withDeleted": false, "withExif": true, "withPeople": true, "withStacked": true}` and the current user's bearer token.
- Semantic results include `search_source` and `search_score` per asset. Immich does not guarantee a numeric score in all responses, so score can be `null` while ordering still follows Immich's returned rank.
- If Smart Search is unavailable, the API returns metadata/OCR matches with `search_source=metadata_fallback`, `search_score=null`, and `search_unavailable_reason` set to a safe reason code.
- `event_id` restricts results to assets currently assigned to that local event group.
- Local CLIP/SigLIP embeddings are intentionally not enabled because no ONNX embedding bundle has been license-reviewed and SHA256-pinned.

## Event Groups

Automatic event grouping is derived during asset analysis and stored in two local tables:

- `event_groups`: one row per reviewable group, keyed by `event_id`; automatic rows keep the analyzer `auto_key`, title, status, sort timestamp, and source metadata.
- `asset_event_memberships`: one current local event assignment per asset, including the original automatic event key and whether the assignment is automatic, manual, or manually removed.

Automatic grouping uses the available derived signals only: date bucket, city/country, Immich People names or IDs, album names, and metadata semantic terms. MediaRefinery does not create a biometric identity store and does not call Immich write APIs for event edits.

Manual conflict policy:

- Renaming an automatic event marks the group `manual`; later rescans refresh source metadata but do not overwrite the title unless the event is reset.
- Merging events pins current memberships to the target event and marks source events as merged. New assets matching a merged source key join the target until reset.
- Splitting selected assets creates a manual event and pins only those selected assets.
- Removing an asset records a local `removed` membership so a rescan does not immediately re-add it.
- Resetting an event replays automatic grouping from the latest stored analysis for that event's assets.

Every manual event edit writes an `audit_log` row with an `event.*` action. Event APIs are tenant scoped under `/api/me/events`.

## Asset Analysis

Each completed classification now records additive signals for review/search:

- media kind (`image`, `video`, or `gif`), MIME type, dimensions, duration, albums, and basic dates;
- safety label, confidence, threshold, and `review_needed`;
- Immich People names/IDs when `withPeople` returns them;
- duplicate IDs/checksums and a preview hash;
- quality flags such as low resolution, plus optional blur/brightness scores when Pillow and NumPy are available;
- media sampling status, source, sampled frame count, aggregation method, and a safe error code when preview fallback was needed;
- OCR status, text, confidence, source frame indexes, analyzer version, and OCR model hash when local OCR or trusted metadata provides text;
- document/screenshot/receipt/invoice heuristics from filename, metadata, and OCR text if present;
- adult subtype status, labels, confidence, thresholds, and model hash when an acknowledged subtype profile is active and the primary classifier marks the asset sensitive;
- metadata-based semantic terms for search and automatic event group keys.

The curated AdamCodd model remains binary `sfw/nsfw`; MediaRefinery does not invent detailed adult labels from it.
