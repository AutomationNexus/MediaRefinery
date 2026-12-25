# Installation

MediaRefinery is easiest to run as a Docker service. A Python source install is useful for development and local validation.

## Requirements

- A reachable Immich server (except in demo mode).
- Docker 24+ for container installs, or Python 3.11+ for source installs.
- Persistent storage for `/data`.
- HTTPS in front of MediaRefinery for real users.
- An Immich account that can sign in through the dashboard.
- An Immich API key for each user who wants to run real scans.

Optional features:

- `ffmpeg` for original video and animated GIF frame sampling.
- OCR runtime dependencies from the `ocr` extra when running from source.

## Docker Image

Run the published image with a persistent `/data` volume. System settings live in `config.db` inside that volume — not in `-e` flags:

```bash
docker run -d \
  --name mediarefinery \
  -p 8765:8765 \
  -v mediarefinery_data:/data \
  ghcr.io/automationnexus/mediarefinery:latest
```

On first boot the service seeds `config.db` with defaults and creates `/data/master.key` if needed. Go on with [Set the Immich address](#set-the-immich-address).

## Docker Compose

From the repository root:

```bash
docker compose -f templates/docker-compose.example.yml up -d --build
docker compose -f templates/docker-compose.example.yml logs -f mediarefinery
```

## Set the Immich address

Sign-in needs Immich, so do this before the first sign-in, unless Immich really is at the default address `http://immich:2283`. The commands are the same for `docker run` and Compose. Put in your own address:

```bash
docker exec mediarefinery python -c "from pathlib import Path; from mediarefinery.settings.load import ensure_config_db_seeded; ensure_config_db_seeded(Path('/data')).upsert('system.immich_base_url', 'https://immich.example.com')"
docker restart mediarefinery
```

Then open `http://localhost:8765` and sign in. An admin can change the other system settings in the dashboard, for example the **public base URL**. Every change there needs a restart, see [configuration.md](../admin/configuration.md#system-settings-configdb).

Check health. `ready` also says whether Immich answers:

```bash
curl --fail http://127.0.0.1:8765/api/health
curl --fail http://127.0.0.1:8765/api/health/ready
```

The Compose example builds from the local checkout. To run a published image instead, replace the service `build:` block with:

```yaml
image: ghcr.io/automationnexus/mediarefinery:latest
```

## Source Install

Backend, on Linux or WSL. The service keeps its data in `/data`, so your user must be able to write there:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[service,onnx,ocr]"
sudo mkdir -p /data && sudo chown "$USER" /data
.venv/bin/python -c "from pathlib import Path; from mediarefinery.settings.load import ensure_config_db_seeded; ensure_config_db_seeded(Path('/data')).upsert('system.immich_base_url', 'https://immich.example.com')"
.venv/bin/python -m uvicorn --factory mediarefinery.service.app:create_app --host 0.0.0.0 --port 8080
```

Frontend development server:

```powershell
cd frontend
npm install
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and proxies `/api` to the backend on `http://localhost:8080`.

To serve the production dashboard from FastAPI, build it and restart the backend:

```bash
cd frontend
npm run build
```

## Demo Mode

Demo mode uses made-up Immich data and connects to no Immich server. Use it on a separate, empty `/data` volume:

```bash
docker exec mediarefinery python -c "from pathlib import Path; from mediarefinery.settings.load import ensure_config_db_seeded; r = ensure_config_db_seeded(Path('/data')); r.upsert('system.demo_mode', True); r.upsert('system.immich_base_url', 'http://demo.invalid')"
docker restart mediarefinery
```

Demo mode cannot be switched over the web.

## Reverse Proxy

For real users:

- terminate HTTPS at the reverse proxy;
- set `system.base_url` to the HTTPS URL in `config.db`;
- forward `Host`, `X-Forwarded-Proto`, and client IP headers;
- set `system.trusted_proxies` to the proxy IPs when you rely on forwarded client IPs;
- keep MediaRefinery and Immich on private networks when possible.

The app sets secure cookies and HSTS when `system.base_url` starts with `https://`.

## First Run Wizard

After opening the dashboard:

1. Accept the setup terms.
2. Sign in with Immich credentials. In demo mode any email and password work.
3. Install a classifier model from the catalog.
4. Save an Immich API key.
5. Start the first scan.

The first user to sign in after setup acceptance becomes the MediaRefinery admin.

## Upgrading

1. Make a [cold backup](../admin/operations.md#cold-backup-recommended). It holds `/data/state.db`, `/data/databases/config.db`, and `/data/master.key` together.
2. Replace the container. Starting the old container again would run the old image.
3. Check `/api/health/ready`.

With `docker run`, remove the container and use the same `-p` and `-v` options as before:

```bash
docker pull ghcr.io/automationnexus/mediarefinery:latest &&
docker stop mediarefinery &&
docker rm mediarefinery &&
docker run -d \
  --name mediarefinery \
  -p 8765:8765 \
  -v mediarefinery_data:/data \
  ghcr.io/automationnexus/mediarefinery:latest
```

With the Compose example, update your copy of the repository, then build and replace in one step:

```bash
docker compose -f templates/docker-compose.example.yml up -d --build
```

Both ways keep your data, because it is in the named volume and not in the container. A container started without `-v` for `/data` holds its data itself, and `docker rm` deletes it.

Users upgrading from an older service install that used `/data/state-v2.db` should rename that file to `/data/state.db` while the service is stopped. Keep the matching `master.key`; encrypted sessions and API keys cannot be recovered without it.

## Migrating from `MR_*` environment variables

The old `MR_*` variables are not read any more. Set the values in the dashboard, or import them once from a YAML file. The import reads only these keys:

```yaml
immich:
  base_url: https://immich.example.com
service:
  base_url: https://mediarefinery.example.com
```

It also reads the blocks `media_sampling` and `ocr`. Give such a block complete: a key you leave out is set to its default.

```bash
docker cp settings.yml mediarefinery:/tmp/settings.yml
docker exec mediarefinery python -m mediarefinery config import-yaml /tmp/settings.yml --data-dir /data
docker restart mediarefinery
```

Remove retired `MR_*` app settings from Compose after import. Keep only volume mounts.
