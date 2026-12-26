"""One threshold decides about the review queue and the action."""

from __future__ import annotations

import pytest

from mediarefinery.classifier import ConfiguredClassifier, RawModelOutput
from mediarefinery.immich import AssetRef, MockImmichClient
from mediarefinery.service.classifier_cache import (
    ClassifierSessionCache,
    make_cached_classifier_factory,
)
from mediarefinery.service.model_catalog import load_catalog
from mediarefinery.service.runner import RunnerFactories, make_real_runner, synthesize_app_config
from mediarefinery.service.state_store import StateStore

POLICY = {"nsfw": {"image": {"on_match": ["add_to_review_album"]}}}


class _FixedScore:
    version = "test"

    def __init__(self, profile, score: float) -> None:
        self.profile = profile
        self._score = score

    def load(self) -> None:
        return None

    def predict_batch(self, inputs):
        return [
            RawModelOutput(
                asset_id=item.asset_id,
                raw_label="nsfw",
                raw_scores={"sfw": 1 - self._score, "nsfw": self._score},
            )
            for item in inputs
        ]


def _scan(tmp_path, score: float, *, category: dict, policies: dict) -> tuple[list[str], dict]:
    """Scan one image with a catalog model; return its actions and safety result."""
    entry = next(e for e in load_catalog() if e.id == "adamcodd-vit-nsfw-quantized")
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[entry],
        backend_factory=lambda profile: _FixedScore(profile, score),
    )
    factory = make_cached_classifier_factory(cache)

    def classifier_factory(_sha: str | None) -> ConfiguredClassifier:
        return factory(entry.sha256)

    store = StateStore(tmp_path / "state.db")
    store.initialize()
    store.upsert_user(user_id="alice", email="a@example.com")
    scoped = store.with_user("alice")
    scoped.set_categories({"nsfw": category})
    scoped.set_policies(policies)
    run_id = scoped.start_run(dry_run=True, command="scan")
    client = MockImmichClient([AssetRef("asset-1", "image", checksum="one")])
    make_real_runner(
        RunnerFactories(
            immich_factory=lambda _user: client,
            classifier_factory=classifier_factory,
            config_factory=synthesize_app_config,
        )
    )(store, "alice", run_id)
    actions = [row["action_name"] for row in scoped.list_actions()]
    safety = scoped.get_asset_analysis("asset-1")["safety"]
    return actions, safety


@pytest.mark.parametrize(
    ("category", "rule", "threshold"),
    [
        ({}, {}, 0.85),
        ({"threshold": 0.7}, {}, 0.7),
        ({"threshold": 0.7}, {"threshold": 0.6}, 0.6),
    ],
    ids=["model catalog", "category", "policy"],
)
@pytest.mark.parametrize("above", [False, True], ids=["just below", "just above"])
def test_threshold_decides_about_action_and_review(
    tmp_path, category, rule, threshold, above
) -> None:
    """The policy wins over the category, the category over the catalog."""
    policies = {"nsfw": {"image": {**POLICY["nsfw"]["image"], **rule}}}
    score = threshold + (0.001 if above else -0.001)

    actions, safety = _scan(tmp_path, score, category=category, policies=policies)

    assert safety["threshold"] == threshold
    assert safety["review_needed"] is not above
    assert actions == (["add_to_review_album"] if above else ["no_action"])
