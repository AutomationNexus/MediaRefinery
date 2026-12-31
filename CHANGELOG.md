# Changelog

All notable changes to this project will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.0.16] - 2026-12-31

### Changed

- MediaRefinery itself works as before. This version only changes how the project is checked: a pull request that adds a key or a password fails, and so does one with a serious finding of the code scan.
- The settings of the documentation no longer name a website that does not exist.

## [0.0.15] - 2026-12-26

### Changed

- One threshold now decides whether a policy applies and whether a result needs a review: `threshold` in the policy, else in the category, else what the model catalog recommends for the active model, else `0.5`. Before, a policy applied at any confidence, and the recommendation of the catalog was not used. Command-line scans follow the same rule with the threshold of the policy or `0.5`, so they now leave unsure results alone.
- A threshold that is not a number from 0 to 1 is refused. One that is already stored is ignored: each scan warns about it in the log, and the answers of `GET /api/me/categories` and `GET /api/me/policies` list it in `ignored_thresholds`. A new category from the dashboard no longer sets `0.5` by itself.
- A config file with a `threshold` in a category is refused, and the message names the policy where it belongs. Before, the command line ignored that value without a word. Categories in the dashboard keep their threshold.
- `classifier.thresholds` is gone from the example config files, because it was never used. A config file that still has it works and shows a warning.

### Fixed

- A dry run on the command line no longer hides assets from a later real run. Before, `scan --dry-run` marked them as done, and the real run skipped them. State files that dry runs already marked are put right: the next real run takes these assets. It may also repeat an asset that had both a real run and a later dry run. An asset that changed and could not be read is tried again, also when the failure is already in the state file. So is an asset whose scan stopped after the classification and before the first action. Finished assets without a matching policy are not analysed again.
- When an action of a command-line scan fails, for example because the album cannot be reached, the next real runs try the asset again. Before, the asset counted as done and was skipped for good. After five real runs in a row with a failed action the asset is skipped, and the run report lists it under "Given Up". Failures in existing state files are tried again too.
- One asset that Immich cannot deliver, for example a photo without a preview, no longer ends a command-line scan. It is counted as an error, the scan goes on, and the next real runs try it again, with the same limit of five. A scan still ends when Immich rejects the API key, cannot be reached, or answers with a server error or not in time for 20 assets in a row.
- A result whose confidence is not a number no longer gets the actions of its policy.
- A scan in demo mode analyses its three sample assets. Before, it recorded an error for each of them.
- The dashboard is easier to read and to use with a screen reader: license links are underlined, the time of a run in the Locked Folder list has enough contrast in the dark theme, so has the number of assets of the selected event in the light theme, and the model choice of the setup is announced as one group.

## [0.0.14] - 2026-12-25

### Changed

- The state database now runs in write-ahead mode. A copy of `state.db` alone, taken while the service runs, is not a complete backup; see the backup section in `docs/admin/operations.md`.
- The image is built from pinned Python packages, checked by hash, and from pinned base images.

### Fixed

- A state database written by a newer release is refused with a clear message and stays unchanged.
- The service uses one database connection per thread.
- A scan cut off by a restart is marked as failed at the next start (`error_code` `interrupted` in its summary), so a new scan can start. When the service stops, it waits up to 5 seconds for a running scan to end after its current asset, and stores the same result.
- The limit of 24 scans per user and day counts now. The day is the UTC day, and automatic and failed scans count too. Two start requests at the same moment start one scan.
- An error from Immich for one asset no longer ends the scan. It is recorded and counted in `errors`, and the scan goes on. The scan stops when Immich rejects the API key or after 20 such errors in a row. The summary of a failed run has a short `error_code`, for example `immich_auth_failed` or `immich_unavailable`.
- Auto-scan starts a scan only when Immich has an asset that is not analysed yet, and that scan skips assets already analysed with the same checksum and model. It asks by upload time, so an old photo uploaded today is found. A refused scan is tried again at the next poll. After a failed or interrupted scan, or an error for one asset, up to four more scans try again within about 12 hours. A scan started by hand still looks at every asset.
- Auto-scan uses the stored API key of the user, so it goes on after a logout. `last_error_code` has the new values `api_key_required` and `api_key_rejected` instead of `no_active_session`, `session_decrypt_failed` and `upstream_session_expired`. Immich has to reject the key in two polls in a row before auto-scan is switched off.
- Without an active model no scan starts: `POST /api/scans` answers 409 `no model installed`, and auto-scan skips the user with `last_error_code` `no_active_model`. Before, such a scan stored two invented assets and reported success. Demo mode is unchanged.
- The confidence of a classifier result is always between 0 and 1. Raw model scores were stored as they are, so the review queue for unsure results was wrong. The model catalog has the new field `output_kind`. A single raw score is scaled with the sigmoid function. Older results keep their values until the next scan started by hand.
- System settings can only be read and changed by an admin, and a change needs the CSRF token. Only known settings with the right type are accepted; other changes answer 422. Demo mode and the ffmpeg path can only be changed on the server. The answer has `restart_required`, and the docs now say that a change needs a restart. Settings that are already stored stay as they are.
- A new Immich API key replaces the stored one, and you can enter it in Settings. Older keys of the same user are deleted from the database.
- The confirm button of the Locked Folder dialog has enough contrast.
- "Reverse Locked Folder moves" ignores dry runs and lists only runs that really moved an asset. The actions of a run in `GET /api/scans/{run_id}` have the new field `dry_run`.
- The first sign-in works on a new install.
- When the session has ended, the dashboard goes back to the sign-in page and says why.
- Merging, resetting, and removing in the Events tab ask for confirmation first.
- The dashboard follows the dark mode of the system, and text that was hard to read has enough contrast.
- The dashboard shows when demo mode is on, when a changed setting needs a restart, and why a scan failed or a setting was refused.
- When the answer to a changed system setting is lost, the dashboard says that it is not known whether it was saved, and loads the stored values again. A run, the model list, or the first setup step that fails to load or save is reported in a plain sentence.

### Documentation

- The docs and the dashboard say that scans of the service only record actions and change nothing in Immich. This was already so; earlier texts promised albums, tags, and Locked Folder moves. A scan from the command line can still carry actions out.
- The API key needs fewer permissions than the docs listed: `asset.read` and `asset.view`, plus `asset.download` for video and GIF sampling.
- One command sets the Immich address before the first sign-in, for Docker and Compose. Commands that did not exist are corrected.
- The backup commands work for Compose installs, and a backup includes the system settings. Before, the Compose example could pack an empty volume. Check your existing backups.
- The docs have restore commands for both kinds of backup, and the upgrade steps replace the container, so that the new image really runs.
- The docs name the only tested Immich version, `2.7.5`.

## [0.0.1] to [0.0.13] - 2026-06-19 to 2026-12-21

The numbering started again at `0.0.1`. The versions 2.1.0 and 2.0.0 below are older, although their numbers are higher. The [releases page](https://github.com/automationnexus/MediaRefinery/releases) lists each release.

### Fixed

- Replaced the hardcoded `2.1.0` version strings in `__init__.py` and the FastAPI app factory with a dynamic lookup against installed package metadata, so the app's reported version always matches `pyproject.toml`/the actual release instead of drifting.
- Corrected matching stale `2.1.0` references across docs (README, installation, operations, Immich compatibility, local development, maintainers guide) to stop asserting a specific unpublished version, and synced `frontend/package.json`/`package-lock.json`'s version field to the real current version. Note: the frontend version field is a manual, point-in-time sync — it isn't wired into the `bump-type` auto-versioning, which only updates `pyproject.toml`.

### Documentation

- Reworked the README as a project front door with Docker quick start, first-run workflow, storage notes, and documentation map.
- Reorganized docs into getting-started, guides, admin, reference, security, development, releases, and architecture sections.
- Added user-facing installation, configuration, dashboard, model-management, API, troubleshooting, repository-structure, support, and maintainer guides.

## [2.1.0] - 2026-05-11

### Changed

- Moved the public service API to version-neutral `/api` routes.
- Renamed the service state module and default SQLite file to version-neutral names.
- Moved operator docs to top-level docs paths.
- Updated package, module, frontend, and FastAPI metadata to `2.1.0`.
- Updated release workflow tagging to use semantic-version tags such as `2.1.0`.

### Documentation

- Refreshed README first-use guidance, operations, release checklist, release audit, security, and compatibility docs for the 2.1.0 release.

## [2.0.0] - 2026-05-11

### Added

- Added optional local OCR through a SHA256-pinned RapidOCR/PaddleOCR ONNX English bundle, with searchable derived OCR text and asset-detail display.
- Added separate OCR model activation so installing an OCR bundle does not replace the active image classifier.
- Added dashboard semantic search through Immich Smart Search with explicit metadata/OCR fallback and per-result source/score fields.
- Added admin-registered adult subtype ONNX profiles in a separate model slot, with explicit labels, thresholds, fail-closed validation, and subtype review queues.
- Added persisted event groups with automatic date/place/people/album/semantic grouping, dashboard rename/merge/split/remove/reset controls, asset filtering by event, and audit entries for manual event edits.

### Fixed

- Set package, module, and FastAPI metadata to the `2.0.0` final release version.
- Added Immich readiness compatibility reporting for `/api/server/version` and `/api/server/about`.
- Included the built dashboard assets and model catalog docs in Python wheels via package/data files.
- Required CSRF validation on `POST /api/auth/logout`.
- Updated the Docker runtime install target to include ONNX dependencies.
- Tightened the Docker CI smoke check so it verifies the installed package web root, not only the source-tree bundle.
- Removed the retired CLI console entrypoint from package metadata so the public package exposes the service entrypoint only.
- Wired production scan factories in service startup so active-model scans use stored user API keys, `HttpImmichClient`, and `ClassifierSessionCache`.
- Required a stored Immich API key before active-model scans and skipped auto-scan users that are not ready.
- Added opt-in Immich API-key validation and a first-run wizard step for saving the key before the first scan.
- Copied the curated model catalog into the Docker image.
- Upgraded Vite/Vitest tooling to clear the Vite/esbuild audit advisory.
- Added CI dependency audits for frontend packages and Python packages.
- Fixed `.dockerignore` so Docker builds include the curated model catalog.
- Added Python-version-specific RapidOCR dependency markers so the optional OCR extra resolves on Python 3.13 while keeping the newer RapidOCR line on Python 3.11/3.12.
- Verified the Docker image and a bounded live Immich `2.7.5` smoke locally.

### Documentation

- Rewrote user-facing README, frontend README, security policy, operations notes, threat model, and Immich compatibility notes to remove stale phase language and current-state overclaims.
- Added [docs/releases/release-readiness-audit.md](docs/releases/release-readiness-audit.md) with local verification results and release blockers.
- Added [docs/releases/release-checklist.md](docs/releases/release-checklist.md) with the release verification commands.
- Pruned retired CLI guidance from user-facing Docker and environment examples.

### Status

- `2.0.0` public release.
- Known limitations remain explicit: no automatic delete/trash actions; no third-party cloud inference by default; adult subtype results require an operator-supplied compatible profile; classifier, OCR, and semantic-search results are probabilistic review signals.
