// English-only for now; every user-visible string flows through t()
// so future locales are mechanical work. Keys are dotted and checked
// at lookup time — missing keys fall back to the key itself rather
// than throwing.
const en: Record<string, string> = {
  "login.title": "Sign in to MediaRefinery",
  "login.email": "Email",
  "login.password": "Password",
  "login.submit": "Sign in",
  "login.submitting": "Signing in…",
  "login.forgot": "Forgot your password? Reset it in Immich.",
  "login.error.invalid": "Invalid email or password. Use your Immich account.",
  "login.error.unreachable": "Could not reach the MediaRefinery service.",
  "login.error.upstream":
    "MediaRefinery could not reach Immich. Check the Immich URL in the server configuration.",
  "login.error.limited": "Too many attempts. Wait a minute and try again.",
  "login.error.generic": "Sign-in failed. Please try again.",
  "login.error.not_kept":
    "The browser did not keep the sign-in. Open this page under its https (public) address, allow cookies, and sign in again.",
  "login.success": "Signed in.",

  "login.session_ended": "Your session has ended. Unsaved changes are lost. Sign in again.",

  "app.retry": "Try again",
  "app.logout_failed":
    "Could not sign out. You are still signed in. Try again.",
  "app.error.load":
    "The page could not be loaded: MediaRefinery or Immich did not answer as expected. Try again in a moment.",
  "app.no_model": "No model is installed yet. Ask your administrator to install one.",
  "dialog.cancel": "Cancel",

  "scan.error.add_model": "Add a model in the Models tab of the dashboard (admin only).",
  "scan.error.no_model":
    "No model is installed yet.",
  "scan.error.running":
    "A scan is already running. Wait until it has finished.",
  "scan.error.quota":
    "The daily limit for scans is reached. Try again later.",
  "scan.error.not_configured":
    "This server is not set up to run scans. Ask your administrator.",
  "scan.error.stopping":
    "MediaRefinery is stopping. Try again in a moment.",
  "scan.error.csrf":
    "Your sign-in could not be checked. Reload the page and try again.",
  "scan.error.immich":
    "Immich could not be reached. Try again in a moment.",
  "scan.error.api_key":
    "An Immich API key is needed. Add one in the settings.",
  "scan.error.other":
    "The scan could not be started. Try again. If it fails again, ask your administrator.",
  "scan.error.unreachable": "Could not reach the MediaRefinery service.",

  "wizard.title": "Set up MediaRefinery",
  "wizard.step": "Step {n} of {total}",
  "wizard.next": "Continue",
  "wizard.back": "Back",
  "wizard.finish": "Finish",
  "wizard.welcome.title": "Welcome",
  "wizard.welcome.body":
    "MediaRefinery sorts your Immich library into categories you control. " +
    "It changes nothing in Immich: this version only records what it would do. " +
    "It runs entirely on your server. Classifier models are downloaded on demand and you accept each licence before install.",
  "wizard.welcome.consent": "I have read the above and accept the project terms.",
  "wizard.bootstrap.title": "Record your acceptance",
  "wizard.bootstrap.body":
    "Recording acceptance creates the first-time configuration on this server. This is a one-time step and cannot be undone anonymously.",
  "wizard.bootstrap.submit": "Record and continue",
  "wizard.bootstrap.error": "MediaRefinery did not confirm your acceptance. Try again in a moment.",
  "wizard.bootstrap.signin":
    "Acceptance recorded. Sign in with your Immich credentials to continue setup — the first user to sign in becomes the local administrator.",
  "wizard.catalog.title": "Choose a classifier model",
  "wizard.catalog.body":
    "Pick the model you want to install. The catalog is curated and pinned by SHA256; nothing else is downloaded.",
  "wizard.catalog.empty": "No installable models in the catalog.",
  "wizard.catalog.error": "The model list could not be loaded. Reload the page to try again.",
  "wizard.license.title": "Review licence",
  "wizard.license.sha256": "Pinned SHA256",
  "wizard.license.size": "Download size",
  "wizard.license.url": "Licence text",
  "wizard.license.accept": "I accept this model's licence and authorise install.",
  "wizard.install.title": "Install model",
  "wizard.install.action": "Install",
  "wizard.install.installing": "Installing — this can take a few minutes…",
  "wizard.install.installed": "Model installed.",
  "wizard.install.error": "Install failed. You can retry from the dashboard.",
  "wizard.api_key.title": "Connect Immich API key",
  "wizard.api_key.body":
    "Real scans need an Immich API key with asset read permissions. The key is encrypted on this server and validated before it is saved.",
  "wizard.api_key.label": "Immich API key",
  "wizard.api_key.action": "Validate and save",
  "wizard.api_key.saving": "Validating...",
  "wizard.api_key.saved": "API key saved.",
  "wizard.api_key.unreachable":
    "Immich did not answer, so the key could not be checked. Check that Immich is running, then try again.",
  "wizard.api_key.error":
    "MediaRefinery could not validate that key. Check the key and its Immich permissions.",
  "wizard.scan.title": "Run a first scan",
  "wizard.scan.body":
    "A scan sorts your assets into your categories and lists the matching actions. It changes nothing in Immich: this version only records what it would do.",
  "wizard.scan.action": "Start dry-run scan",
  "wizard.scan.starting": "Starting…",
  "wizard.scan.started": "Scan started — run #{run_id}.",
  "wizard.done.title": "All set",
  "wizard.done.body":
    "MediaRefinery is configured. Open the dashboard to review your scan and refine your categories.",
  "wizard.done.cta": "Open dashboard",

  "dashboard.title": "MediaRefinery",
  "dashboard.signed_in_as": "Signed in as {who}.",
  "dashboard.logout": "Sign out",
  "dashboard.tab.runs": "Runs",
  "dashboard.tab.audit": "Audit",
  "dashboard.tab.settings": "Settings",
  "dashboard.tab.assets": "Assets",
  "dashboard.tab.events": "Events",

  "assets.title": "Assets",
  "assets.empty": "No assets yet — run a scan first.",
  "assets.loading": "Loading assets…",
  "assets.col.run": "Run #{run_id}",
  "assets.col.last_action": "Last action",
  "assets.col.category": "Category",
  "assets.override.label": "Override category",
  "assets.override.none": "— none —",
  "assets.override.saving": "Saving…",
  "assets.override.saved": "Saved.",
  "assets.override.error": "Could not save override.",
  "assets.preview.alt": "Preview of asset {asset_id}",
  "assets.prev": "Previous",
  "assets.next": "Next",
  "assets.search.label": "Search",
  "assets.search.placeholder": "OCR, people, event, category, asset id",
  "assets.search.mode.label": "Mode",
  "assets.search.mode.metadata": "Metadata",
  "assets.search.mode.semantic": "Semantic",
  "assets.search.result": "Search: {source} ({score})",
  "assets.search.score.none": "no score",
  "assets.search.source.immich_smart_search": "Immich Smart Search",
  "assets.search.source.metadata": "Metadata",
  "assets.search.source.metadata_fallback": "Metadata fallback",
  "assets.queue.label": "Review queue",
  "assets.queue.all": "All",
  "assets.media_kind.label": "Media",
  "assets.event.label": "Event",
  "assets.filter.apply": "Apply filters",
  "assets.analysis.none": "No analysis signals yet.",
  "assets.analysis.safety": "Safety",
  "assets.analysis.people": "People",
  "assets.analysis.ocr": "OCR",
  "assets.analysis.event": "Event",
  "assets.detail.show": "Details",
  "assets.detail.hide": "Hide details",
  "assets.detail.loading": "Loading details...",
  "assets.detail.error": "Could not load details.",
  "assets.detail.document": "Document",
  "assets.detail.reasons": "Reasons",
  "assets.detail.ocr_status": "OCR status",
  "assets.detail.subtypes": "Adult subtypes",
  "assets.detail.ocr_text": "OCR text",
  "assets.detail.ocr_empty": "No OCR text.",

  "events.title": "Event groups",
  "events.body":
    "Review automatic groups, then rename, merge, split, or reset them without changing Immich media.",
  "events.loading": "Loading events...",
  "events.empty": "No event groups yet.",
  "events.list.count": "{n} asset(s)",
  "events.detail.empty": "Select an event to review its assets.",
  "events.detail.loading": "Loading event...",
  "events.detail.count": "{n} asset(s)",
  "events.rename.label": "Event name",
  "events.rename.action": "Rename",
  "events.rename.saved": "Event renamed.",
  "events.merge.label": "Merge another event into this one",
  "events.merge.none": "Choose event",
  "events.merge.action": "Merge",
  "events.merge.confirm.title": "Merge these events?",
  "events.merge.confirm.body":
    "All assets of \"{source}\" move into \"{target}\", and \"{source}\" is removed from the list.",
  "events.merge.saved": "Events merged.",
  "events.split.label": "New event name for selected assets",
  "events.split.action": "Split {n} asset(s)",
  "events.split.saved": "Assets split into a new event.",
  "events.remove.action": "Remove",
  "events.remove.confirm.title": "Remove this asset from the event?",
  "events.remove.confirm.body":
    "{asset_id} is taken out of \"{title}\". The asset itself is not changed.",
  "events.remove.saved": "Asset removed from event.",
  "events.reset.action": "Reset automatic grouping",
  "events.reset.confirm.title": "Reset automatic grouping?",
  "events.reset.confirm.body":
    "Your manual changes to \"{title}\" are discarded and its assets go back to their automatic groups.",
  "events.reset.saved": "Automatic grouping restored.",
  "events.assets.empty": "This event has no assets.",
  "events.assets.select": "Select",
  "events.assets.select_asset": "Select {asset_id}",
  "events.assets.asset": "Asset",
  "events.assets.kind": "Kind",
  "events.assets.action": "Action",
  "dashboard.refresh": "Refresh",
  "dashboard.error.generic": "Something went wrong. Try refreshing.",

  "dashboard.reclassify.title": "Active model has changed",
  "dashboard.reclassify.body":
    "A new classifier is active. Re-scan to sort your library with it. Nothing changes in Immich: this version only records what it would do.",
  "dashboard.reclassify.action": "Start re-scan",
  "dashboard.reclassify.starting": "Starting…",
  "dashboard.reclassify.started": "Re-scan started — run #{run_id}.",

  "runs.title": "Scan history",
  "runs.empty": "No scans yet.",
  "runs.col.run": "Run",
  "runs.col.status": "Status",
  "runs.col.started": "Started",
  "runs.col.ended": "Ended",
  "runs.col.actions": "Actions",
  "runs.open": "Open",
  "runs.undo": "Undo",
  "runs.undo.confirm.title": "Undo run #{run_id}?",
  "runs.undo.confirm.body":
    "Undo only changes the MediaRefinery record; nothing is changed in Immich.",
  "runs.undo.confirm": "Undo",
  "runs.undo.done": "Reverted {n} action(s) in the MediaRefinery record.",
  "runs.detail.title": "Run #{run_id}",
  "runs.detail.back": "← Back to runs",
  "runs.detail.load_error": "The run could not be loaded. Go back and open it again.",
  "runs.detail.col.action": "Action",
  "runs.detail.col.asset": "Asset",
  "runs.detail.col.outcome": "Outcome",
  "runs.detail.col.error": "Error",
  "runs.detail.outcome.ok": "ok",
  "runs.detail.outcome.fail": "failed",
  "runs.detail.outcome.dry": "only recorded",
  "runs.detail.outcome.undone":
    "undone",
  "runs.detail.code.destructive_action_unsupported":
    "Deleting is not supported.",
  "runs.detail.code.unsupported_action":
    "This action is not supported.",
  "runs.detail.code.live_actions_not_enabled":
    "Changes in Immich are not enabled.",
  "runs.detail.code.missing_asset_id":
    "The asset has no ID.",
  "runs.detail.code.review_album_name_missing":
    "No review album name is set.",
  "runs.detail.code.review_album_missing":
    "The review album was not found.",
  "runs.detail.code.album_action_failed":
    "The asset could not be added to the album.",
  "runs.detail.code.tag_unsupported":
    "Tags are not supported.",
  "runs.detail.code.tag_name_missing":
    "No tag name is set.",
  "runs.detail.code.tag_missing":
    "The tag was not found.",
  "runs.detail.code.tag_action_failed":
    "The tag could not be added.",
  "runs.detail.code.archive_disabled":
    "Archiving is switched off.",
  "runs.detail.code.archive_unsupported":
    "Archiving is not supported.",
  "runs.detail.code.archive_action_failed":
    "The asset could not be archived.",
  "runs.detail.code.locked_folder_unsupported":
    "The Locked Folder is not supported.",
  "runs.detail.code.locked_folder_action_failed":
    "The asset could not be moved to the Locked Folder.",
  "runs.detail.code.unknown_category":
    "The category is not known.",
  "runs.detail.code.missing_policy":
    "No policy is set for this category.",
  "runs.detail.code.invalid_policy":
    "The policy for this category is not valid.",
  "runs.detail.code.other":
    "The action did not work.",
  "runs.detail.empty": "This run recorded no actions.",
  "runs.detail.error.auth_failed":
    "Immich did not accept the API key. Store a new key in the settings. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.missing_api_key":
    "No Immich API key is stored. Add one in the settings. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.missing_base_url":
    "The Immich URL is not set. Ask your administrator to set it in the system settings.",
  "runs.detail.error.network_unreachable":
    "Immich could not be reached. Check that Immich is running. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.request_failed":
    "Immich answered with an error. Check that Immich is running. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.unavailable":
    "Immich could not be reached or answered with an error. Check that Immich is running. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.internal_error":
    "Something went wrong inside MediaRefinery. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan. If it fails again, ask your administrator to check the server log.",
  "runs.detail.error.interrupted":
    "The run was interrupted because MediaRefinery stopped. With auto-scan (Settings tab) switched on, your next upload to Immich starts a new scan.",
  "runs.detail.error.unknown": "The run failed: {code}",

  "audit.title": "Audit log",
  "audit.empty": "No audit entries yet.",
  "audit.col.at": "When",
  "audit.col.action": "Action",
  "audit.col.run": "Run",
  "audit.col.asset": "Asset",
  "audit.page": "Page {n} of {total}",
  "audit.prev": "Previous",
  "audit.next": "Next",

  "settings.title": "Categories and policies",
  "settings.categories.label": "Categories (JSON)",
  "settings.categories.new_id": "New category",
  "settings.categories.match_terms": "Match terms",
  "settings.categories.match_placeholder": "snow, invoice, Alice, pets",
  "settings.categories.add": "Add category",
  "settings.categories.id_required": "Category id is required.",
  "settings.policies.label": "Policies (JSON)",
  "settings.save_categories": "Save categories",
  "settings.save_policies": "Save policies",
  "settings.saving": "Saving…",
  "settings.saved": "Saved.",
  "settings.invalid_json": "That isn't valid JSON.",

  "settings.api_key.title": "Immich API key",
  "settings.api_key.body":
    "Scans read your Immich library with this key. It is encrypted on this server and checked before it is saved. A new key replaces the old one from the next scan on; delete the old key in Immich so that it cannot be used any more.",
  "settings.api_key.none": "No key is stored yet.",
  "settings.api_key.current": "A key is stored since {created_at}.",
  "settings.api_key.not_needed": "This server runs in demo mode and needs no API key.",
  "settings.api_key.label": "New Immich API key",
  "settings.api_key.saved": "API key saved.",
  "settings.api_key.error.load": "Could not load the stored key's status.",
  "settings.api_key.error.save": "Could not save the API key.",

  "settings.unlock.title": "Reverse Locked Folder moves",
  "settings.unlock.body":
    "This version only records what it would do, so its scans move nothing into your Immich Locked Folder. Runs that list such moves are shown below. Reversing requires your Immich Locked Folder PIN; the PIN is sent only for this request and is never stored.",
  "settings.unlock.empty": "No completed runs include Locked Folder moves.",
  "settings.unlock.run_label": "Run #{run_id}",
  "settings.unlock.action": "Reverse Locked-Folder moves",
  "settings.unlock.dialog.title": "Enter your Locked Folder PIN",
  "settings.unlock.dialog.body":
    "MediaRefinery will use the PIN once to move assets back out of your Immich Locked Folder. The PIN is not retained after the request finishes.",
  "settings.unlock.pin_label": "Locked Folder PIN",
  "settings.unlock.submit": "Reverse moves",
  "settings.unlock.submitting": "Reversing…",
  "settings.unlock.cancel": "Cancel",
  "settings.unlock.success": "Reverted {n} asset(s).",
  "settings.unlock.failed_label": "Could not revert:",
  "settings.unlock.error.pin": "That PIN is not correct.",
  "settings.unlock.error.empty": "This run has no Locked Folder moves to reverse.",
  "settings.unlock.error.upstream": "Immich rejected the request. Try again shortly.",
  "settings.unlock.error.notfound": "That run no longer exists.",
  "settings.unlock.error.generic": "Could not reverse the moves.",

  "settings.auto_scan.title": "Auto-scan on upload",
  "settings.auto_scan.body":
    "MediaRefinery polls Immich on a schedule and starts a scan when new assets arrive. Immich does not expose outbound webhooks, so this is the closest we get to scan-on-upload. These scans change nothing in Immich either: this version only records what it would do.",
  "settings.auto_scan.toggle": "Enable scheduled polling",
  "settings.auto_scan.interval": "Poll every",
  "settings.auto_scan.interval.minutes": "{n} minutes",
  "settings.auto_scan.save": "Save",
  "settings.auto_scan.saving": "Saving…",
  "settings.auto_scan.saved": "Saved.",
  "settings.auto_scan.error": "Could not save auto-scan settings.",
  "settings.auto_scan.last_run": "Last poll",
  "settings.auto_scan.last_run.never": "Never",
  "settings.auto_scan.status.ok": "OK",
  "settings.auto_scan.status.error": "Error",
  "settings.auto_scan.disabled_by_server":
    "Polling was paused because Immich rejected the saved session (you may need to sign in again to refresh it). Re-enable below to resume.",
  "settings.auto_scan.disabled_key_rejected":
    "Auto-scan is off, and Immich rejected the stored API key at the last poll. Store a new key under “Immich API key” on this page if you have not done so since, then enable auto-scan again.",
  "settings.auto_scan.error_code.api_key_required":
    "No Immich API key is stored. Add one under “Immich API key” on this page.",
  "settings.auto_scan.error_code.api_key_rejected":
    "Immich rejected the API key. Store a new one under “Immich API key” on this page.",
  "settings.auto_scan.error_code.no_active_model":
    "No model is active. Ask your administrator to install one.",
  "settings.auto_scan.error_code.upstream_bad_request":
    "Immich refused the request. Ask your administrator to check that the Immich version is supported.",
  "settings.auto_scan.error_code.upstream_invalid_json":
    "Immich sent an answer that could not be read. Ask your administrator to check the Immich URL.",
  "settings.auto_scan.error_code.unknown":
    "Unknown problem: {code}. Ask your administrator to check the server log.",
  "settings.auto_scan.error_code.upstream_session_expired":
    "Immich session expired",
  "settings.auto_scan.error_code.upstream_unreachable":
    "Immich could not be reached. Check that Immich is running; the next poll tries again.",
  "settings.auto_scan.error_code.no_active_session":
    "No active Immich session",

  "settings.system.title": "System settings",
  "settings.system.body":
    "Deployment-wide options stored in config.db on the server.",
  "settings.system.immich_url": "Immich base URL",
  "settings.system.base_url": "Public MediaRefinery URL",
  "settings.system.trusted_proxies": "Trusted proxy IPs (comma-separated)",
  "settings.system.demo_mode.on":
    "Demo mode is on: this server shows synthetic data and does not use Immich.",
  "settings.system.demo_mode.off":
    "Demo mode is off: this server uses your Immich server.",
  "settings.system.auto_scan": "Global auto-scan scheduler",
  "settings.system.session_ttl": "Session TTL (seconds)",
  "settings.system.revalidate": "Immich revalidate interval (seconds)",
  "settings.system.login_rate": "Login rate limit (per minute per IP)",
  "settings.system.sampling.title": "Media sampling",
  "settings.system.sampling.enabled": "Enable frame extraction",
  "settings.system.sampling.max_frames": "Max frames per asset",
  "settings.system.ocr.title": "OCR",
  "settings.system.ocr.enabled": "Enable local OCR",
  "settings.system.ocr.max_inputs": "Max preview images per OCR call",
  "settings.system.save": "Save system settings",
  "settings.system.saved_restart": "Saved. Restart MediaRefinery to apply the changes.",
  "settings.system.admin_only": "Only an admin can see the system settings.",
  "settings.system.error.load": "Could not load system settings.",
  "settings.system.error.field": "Could not save {field}.",
  "settings.system.error.stored": "The settings before it are saved.",
  "settings.system.error.none_stored": "Nothing was saved.",
  "settings.system.error.restart": "Restart MediaRefinery to apply them.",
  "settings.system.error.unknown": "No answer came for {field}. It is not known whether it was saved.",
  "settings.system.error.reloaded": "The fields show the stored values again. Check them and save once more.",
  "settings.system.error.not_reloaded": "The stored values could not be loaded. Reload the page to see them.",

  "settings.danger.title": "Danger zone",
  "settings.danger.body":
    "Deleting your account removes your sessions, API keys, scan runs, actions, errors, asset records, asset overrides, and stored configuration from this server. Audit-log rows are anonymized to \"user_deleted\". This is irreversible.",
  "settings.danger.action": "Delete my account",
  "settings.danger.dialog.title": "Delete your MediaRefinery account?",
  "settings.danger.dialog.body":
    "Type your email address ({email}) to confirm. This removes everything tied to your account on this server and cannot be undone.",
  "settings.danger.confirm_label": "Type {email} to confirm",
  "settings.danger.confirm": "Delete account",
  "settings.danger.deleting": "Deleting…",
  "settings.danger.cancel": "Cancel",
  "settings.danger.error": "Could not delete the account.",

  "dashboard.tab.models": "Models",
  "models.title": "Models",
  "models.body":
    "Install or remove on-disk classifier and OCR bundles. Classifiers and OCR use separate active slots.",
  "models.installed.title": "Installed",
  "models.installed.empty": "No models are installed yet.",
  "models.installed.active": "Active",
  "models.installed.missing": "File missing on disk",
  "models.installed.uninstall": "Uninstall",
  "models.installed.uninstalling": "Uninstalling…",
  "models.catalog.title": "Catalog",
  "models.catalog.empty": "No catalog entries available.",
  "models.catalog.size": "Download size",
  "models.catalog.sha256": "SHA-256",
  "models.catalog.license": "Licence",
  "models.catalog.license_url": "View licence text",
  "models.catalog.installed_marker": "Already installed",
  "models.catalog.install": "Install",
  "models.catalog.installing": "Installing — this can take a few minutes…",
  "models.catalog.accept_license":
    "I accept this model's licence and authorise install.",
  "models.uninstall.confirm.title": "Uninstall {name}?",
  "models.uninstall.confirm.body":
    "The model file is removed from disk. The active marker is cleared if it was active. This cannot be undone, but the model can be re-installed from the catalog.",
  "models.uninstall.confirm": "Uninstall",
  "models.error.install": "Install failed.",
  "models.error.uninstall": "Uninstall failed.",
  "models.error.load": "Could not load models.",
  "models.subtype.title": "Adult subtype profile",
  "models.subtype.body":
    "Register a local ONNX model only when its labels and thresholds are known. The bundled AdamCodd model remains binary SFW/NSFW.",
  "models.subtype.model_id": "Model ID",
  "models.subtype.name": "Display name",
  "models.subtype.path": "Server model path",
  "models.subtype.labels": "Output labels",
  "models.subtype.thresholds": "Thresholds JSON",
  "models.subtype.acknowledge":
    "I understand subtype labels are probabilistic, model-dependent, and used for review queues only.",
  "models.subtype.save": "Register subtype profile",
  "models.subtype.saving": "Registering...",
  "models.subtype.saved": "Subtype profile registered.",
  "models.subtype.error.save": "Could not register subtype profile.",
  "models.subtype.error.thresholds": "Subtype thresholds must be a JSON object.",
};

export function t(key: string, vars?: Record<string, string | number>): string {
  const template = en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] === undefined ? `{${name}}` : String(vars[name]),
  );
}
