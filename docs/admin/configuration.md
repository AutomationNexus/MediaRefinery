# Configuration

MediaRefinery has two configuration layers:

- **System settings** in SQLite (`/data/databases/config.db`) — Immich URL, public base URL, trusted proxies, demo mode, auto-scan, media sampling, OCR, and session rate limits;
- **Per-user settings** in SQLite (`/data/state.db`) — categories, policies, API keys, and auto-scan preferences.

The encryption master key lives at `/data/master.key` (created on first boot). Operators do not set application behaviour via environment variables. Use the dashboard (admin system settings), or change a setting on the server. Compose files only need volumes and ports.

Do not commit `.env`, API keys, SQLite files, logs, thumbnails, frames, model weights, or user media.

## Runtime layout

```
/data/
  master.key                 # encryption key (created on first run if unset)
  state.db                   # per-user data (unchanged)
  databases/
    config.db                # system settings (SSOT for deployment knobs)
  tmp/                       # media sampling temp (when enabled)
```

In containers, `/data` is the fixed data root. On first boot, `config.db` is created and seeded with defaults when empty.

## System settings (`config.db`)

Only an admin can read or change these over the web: in the dashboard, or with `GET /api/admin/config` and `PATCH /api/admin/config/{key_path}`. The key in the path has no `system.` prefix, for example `media_sampling.enabled`.

**A change needs a restart.** The service reads the settings once at start. A change is stored at once, but the running service keeps the old value until you restart it.

A wrong type or an unknown key is refused. `system.demo_mode` and `system.media_sampling.ffmpeg_path` can only be changed on the server, see [Change a setting on the server](#change-a-setting-on-the-server).

| Key | Default (seed) | Description |
|-----|----------------|-------------|
| `system.immich_base_url` | `http://immich:2283` | Base URL of the Immich server (one URL per deployment). |
| `system.base_url` | `http://localhost:8080` | Public MediaRefinery URL. Use `https://...` for secure cookies and HSTS. |
| `system.trusted_proxies` | `""` | Comma-separated proxy IPs for client IP resolution. |
| `system.session_ttl_seconds` | `43200` | Sliding session lifetime (12 hours). |
| `system.revalidate_interval_seconds` | `300` | Minimum interval between Immich `/users/me` checks. |
| `system.login_rate_per_min` | `5` | Login attempts per minute per IP. |
| `system.auto_scan_enabled` | `true` | Global auto-scan scheduler (disabled automatically in demo mode). |
| `system.demo_mode` | `false` | Synthetic Immich data only; no real Immich connection. Change it on the server only. |
| `system.media_sampling.enabled` | `false` | Original video / animated GIF frame sampling. |
| `system.media_sampling.max_original_bytes` | `262144000` | Max download size for sampling. |
| `system.media_sampling.max_duration_seconds` | `300` | Max media duration for sampling. |
| `system.media_sampling.max_frames` | `3` | Frames extracted per asset. |
| `system.media_sampling.extraction_timeout_seconds` | `60` | ffmpeg timeout. |
| `system.media_sampling.ffmpeg_path` | `ffmpeg` | ffmpeg executable. Change it on the server only. |
| `system.ocr.enabled` | `true` | Local OCR when a bundle is installed. |
| `system.ocr.max_inputs` | `4` | Max preview/frame images per OCR call. |
| `system.ocr.max_text_chars` | `20000` | Max OCR text retained per asset. |

### Change a setting on the server

Use this for the settings above that the web refuses, and for the Immich URL before the first sign-in. Sign-in needs Immich, so the right URL must be there first.

```bash
docker exec mediarefinery python -c "from pathlib import Path; from mediarefinery.settings.load import ensure_config_db_seeded; ensure_config_db_seeded(Path('/data')).upsert('system.immich_base_url', 'https://immich.example.com')"
docker restart mediarefinery
```

### Common use cases

**Production behind HTTPS**

1. Set `system.base_url` to `https://mediarefinery.example.com`.
2. Set `system.immich_base_url` to your internal Immich URL.
3. Set `system.trusted_proxies` to your reverse-proxy IPs if you rely on `X-Forwarded-For`.
4. Restart the service.

**Demo / smoke testing**

Demo mode can only be set on the server. The commands are in [Demo Mode](../getting-started/installation.md#demo-mode).

**Migrating from legacy `MR_*` env**

See [Migrating from `MR_*` environment variables](../getting-started/installation.md#migrating-from-mr_-environment-variables).

The running service reads `config.db`, not YAML files. The files `templates/config*.yml` are for the command line tools.

## Master key (encryption)

Immich session tokens and stored API keys are encrypted with AES-256-GCM. The master key is read from `/data/master.key` (created `0600` on first run when the file is absent).

Generate a key file before first boot (optional — the service creates one automatically):

```bash
python -c "import secrets; from pathlib import Path; \
  p = Path('/data/master.key'); p.parent.mkdir(parents=True, exist_ok=True); \
  p.write_bytes(secrets.token_bytes(32)); p.chmod(0o600)"
```

Back up `state.db`, `databases/config.db`, and `master.key` together, see [Backup](operations.md#backup). If the key is lost, users must sign in again and save new API keys.

## Immich API Keys

Each user who runs real scans needs an Immich API key saved in the dashboard. The key is encrypted before it reaches `state.db`.

Recommended Immich permissions:

- `asset.read`
- `asset.view`
- `asset.download` when video/GIF sampling is enabled

Exact permission names may change in Immich. Validate against your Immich version.

## Per-user dashboard settings

Settings are scoped per MediaRefinery user in `state.db`.

### Categories

Categories describe review buckets. The simple builder creates match-term categories; the JSON editor remains available for advanced rules.

Example:

```json
{
  "receipts": {
    "enabled": true,
    "rules": [{ "match_any": ["receipt", "invoice", "subtotal"] }]
  },
  "nsfw": {
    "enabled": true,
    "threshold": 0.9
  }
}
```

Changing categories can mark existing scan results for reclassification when the active model changed.

### Policies

Policies map categories to actions. Scans of the service record the action for each matching asset and do not carry it out: they write nothing to Immich. The command line is the exception: `python -m mediarefinery scan --immich-http` with `actions.dry_run: false` in its config file carries the actions out. Supported actions are:

- `no_action`
- `manual_review`
- `add_to_review_album`
- `add_tag`
- `move_to_locked_folder`

Delete and trash actions are intentionally unsupported.

Example:

```json
{
  "receipts": {
    "image": {
      "on_match": ["add_to_review_album", "add_tag"],
      "threshold": 0.7
    }
  },
  "family": {
    "image": {
      "on_match": ["manual_review"]
    }
  }
}
```

#### Threshold

A policy applies only when the confidence of the result reaches the threshold, a number from 0 to 1. Below it, the scan records `no_action`, and the result is marked with `review_needed`. The first of these that is set counts:

1. `threshold` in the policy, next to `on_match`;
2. `threshold` in the category (dashboard only);
3. the threshold that the [model catalog](../guides/models.md#primary-classifier) recommends for the active model (dashboard only);
4. `0.5`.

A stored threshold that is not a number from 0 to 1, for example from an older release, is ignored and the next one in the list counts. Each scan then writes one warning to the log, and `GET /api/me/categories` and `GET /api/me/policies` name it in `ignored_thresholds`.

A changed threshold counts from the next scan on. Auto-scan and the command line skip assets they have finished already. To apply the new threshold to these too, start a scan by hand in the dashboard, or set `scanner.reprocess: true` in the config file for one command-line scan.

In a config file for the command line, set `threshold` in the policy. A `threshold` in a category is refused there, and `classifier.thresholds` was never used.

#### Failed actions

This is about real runs on the command line, because scans of the service carry no action out.

When an action fails, the next real run takes the asset again: it classifies the asset once more and repeats all its actions. That is safe, because every action only sets a state. An asset that is already in the album, tagged, archived, or locked stays as it is.

The same goes for an asset that Immich cannot deliver, for example a photo without a preview: the scan counts an error and goes on, and the next real run tries it again. When Immich rejects the API key or cannot be reached, the scan ends with a message, and no asset loses a try. It also ends after 20 assets in a row with a server error or without an answer in time.

After five real runs in a row that failed in one of these ways, the asset is skipped. `python -m mediarefinery report` lists it with its asset ID under "Given Up". It is tried again when it changes in Immich, or when you run a scan with `scanner.reprocess: true`, which looks at every asset again.

A scan leaves out archived assets, so an asset that was archived while another of its actions failed is tried again only with `scanner.include_archived: true`, even when `scanner.reprocess` is on. With `--immich-http` this concerns only assets that you archived in Immich yourself, because the `archive` action is not supported there and always fails.

### Auto-Scan

Auto-scan is scheduled polling because Immich does not provide outbound webhooks for new uploads. A user must have:

- auto-scan enabled in Settings;
- a stored Immich API key;
- an active classifier model;
- `system.auto_scan_enabled` true in `config.db`.

Auto-scan goes on after a logout. If Immich rejects the user's API key (401) in two polls in a row, MediaRefinery pauses that user's auto-scan setting.

### Account Deletion

The dashboard danger zone deletes the current MediaRefinery account. It removes sessions, stored API keys, scan runs, actions, errors, asset rows, asset overrides, and user configuration. Audit rows are anonymized to `user_deleted`.

This does not delete the Immich account or Immich media.

## Compose / orchestration only

Docker Compose examples should mount a persistent `/data` volume. They should not require `MR_IMMICH_BASE_URL` or other retired app env vars — set those in `config.db` after first boot with [the command for the server](#change-a-setting-on-the-server) or in the dashboard.
