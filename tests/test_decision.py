from __future__ import annotations

from pathlib import Path

import pytest

from mediarefinery.classifier import ClassificationResult
from mediarefinery.cli import main
from mediarefinery.config import ConfigError, load_config, validate_config_data
from mediarefinery.decision import DecisionEngine


def _config_for_actions(category_actions: dict[str, list[str]]):
    return validate_config_data(
        {
            "version": 1,
            "categories": [{"id": category_id} for category_id in category_actions],
            "classifier_profiles": {
                "default": {
                    "backend": "noop",
                    "model_path": None,
                    "output_mapping": {
                        f"raw_{category_id}": category_id
                        for category_id in category_actions
                    },
                }
            },
            "integration": {
                "immich": {"url": "https://immich.example.local", "api_key_env": "KEY"}
            },
            "scanner": {"media_types": ["image", "video"]},
            "classifier": {"profile": "default"},
            "actions": {
                "dry_run": True,
                "archive_enabled": any(
                    "archive" in actions for actions in category_actions.values()
                ),
            },
            "policies": {
                category_id: {"image": {"on_match": actions}}
                for category_id, actions in category_actions.items()
            },
        }
    )


@pytest.mark.parametrize(
    ("category_actions", "expected"),
    [
        (
            {
                "invoice_keep": ["no_action"],
                "receipt_tag": ["add_tag"],
                "family_review": ["add_to_review_album"],
            },
            {
                "invoice_keep": ("no_action", False),
                "receipt_tag": ("add_tag", True),
                "family_review": ("add_to_review_album", True),
            },
        ),
        (
            {
                "document_archive": ["archive"],
                "quality_check": ["manual_review"],
            },
            {
                "document_archive": ("archive", True),
                "quality_check": ("manual_review", False),
            },
        ),
    ],
)
def test_decision_engine_uses_arbitrary_user_categories_and_actions(
    category_actions: dict[str, list[str]],
    expected: dict[str, tuple[str, bool]],
) -> None:
    """Test decision engine uses arbitrary user categories and actions."""
    engine = DecisionEngine(_config_for_actions(category_actions))

    for category_id, (expected_action, expected_would_apply) in expected.items():
        plan = engine.decide(
            category_id,
            "image",
            dry_run=True,
            asset_id=f"asset-{category_id}",
            confidence=1.0,
        )

        assert plan.asset_id == f"asset-{category_id}"
        assert plan.category_id == category_id
        assert plan.actions == (expected_action,)
        assert plan.dry_run is True
        assert plan.policy_found is True
        assert plan.reason == "policy_match"
        assert plan.error_code is None
        assert plan.intended_actions[0].would_apply is expected_would_apply
        assert plan.as_dict()["category_id"] == category_id


def test_decision_missing_media_policy_fails_safely_to_no_action() -> None:
    """Test decision missing media policy fails safely to no action."""
    engine = DecisionEngine(_config_for_actions({"lab_notes": ["add_tag"]}))

    plan = engine.decide("lab_notes", "video", dry_run=True, confidence=1.0, asset_id="asset-1")

    assert plan.actions == ("no_action",)
    assert plan.policy_found is False
    assert plan.reason == "missing_policy"
    assert plan.error_code == "missing_policy"
    assert plan.intended_actions[0].would_apply is False


def test_decision_unknown_category_fails_safely_to_no_action() -> None:
    """Test decision unknown category fails safely to no action."""
    engine = DecisionEngine(_config_for_actions({"known_bucket": ["add_tag"]}))

    plan = engine.decide("unknown_bucket", "image", dry_run=True, confidence=1.0)

    assert plan.actions == ("no_action",)
    assert plan.policy_found is False
    assert plan.reason == "unknown_category"
    assert plan.error_code == "unknown_category"


@pytest.mark.parametrize(
    ("confidence", "actions", "reason"),
    [
        (0.699, ("no_action",), "below_threshold"),
        (0.7, ("add_tag",), "policy_match"),
        (0.701, ("add_tag",), "policy_match"),
        (float("nan"), ("no_action",), "below_threshold"),
    ],
)
def test_decision_applies_a_policy_only_from_its_threshold_on(
    confidence: float, actions: tuple[str, ...], reason: str
) -> None:
    """A score below the threshold is no error, it only leads to no action."""
    config = _config_for_actions({"lab_notes": ["add_tag"]})
    config.raw["policies"]["lab_notes"]["image"]["threshold"] = 0.7

    plan = DecisionEngine(config).decide(
        "lab_notes", "image", dry_run=False, confidence=confidence
    )

    assert (plan.actions, plan.reason, plan.error_code) == (actions, reason, None)


def test_decision_without_any_setting_uses_one_half() -> None:
    """No policy, category or model names a threshold."""
    engine = DecisionEngine(_config_for_actions({"lab_notes": ["add_tag"]}))

    assert engine.threshold_for("lab_notes", "image") == 0.5


def test_confidence_is_the_score_of_the_label_that_led_to_the_category() -> None:
    """Categories may have other names than the labels of the model."""
    result = ClassificationResult(
        "asset-1", "keep", {"cat": 0.6, "keep": 0.1, "dog": 0.9}, raw_label="cat"
    )

    assert result.confidence == 0.6


@pytest.mark.parametrize("threshold", [-0.1, 1.1, 85, True, "0.5", None])
def test_config_refuses_a_threshold_that_is_no_share(threshold: object) -> None:
    """A percentage or text would otherwise switch the policy off unnoticed."""
    raw = _config_for_actions({"lab_notes": ["add_tag"]}).raw
    raw["policies"]["lab_notes"]["image"]["threshold"] = threshold

    with pytest.raises(ConfigError, match="image.threshold: must be a number between"):
        validate_config_data(raw)


def test_config_refuses_a_threshold_in_a_category(tmp_path, capsys) -> None:
    """It was ignored; the message has to say where the threshold belongs."""
    text = Path("templates/config.example.yml").read_text(encoding="utf-8")
    first = load_config("templates/config.example.yml").categories[0].id
    path = tmp_path / "config.yml"
    path.write_text(
        text.replace(f"- id: {first}\n", f"- id: {first}\n    threshold: 0.99\n", 1),
        encoding="utf-8",
    )

    assert main(["scan", "--config", str(path)]) == 1

    error = capsys.readouterr().err
    assert "Scan aborted: config invalid" in error
    assert f"categories[0].threshold: not used here; set policies.{first}." in error


def test_config_says_that_the_old_thresholds_are_not_used() -> None:
    """Older example files had them, but nothing ever read them."""
    raw = _config_for_actions({"lab_notes": ["add_tag"]}).raw
    raw["classifier"]["thresholds"] = {"tag": 0.7}

    with pytest.warns(UserWarning, match="classifier.thresholds is not used"):
        validate_config_data(raw)
