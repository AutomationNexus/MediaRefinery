"""ONNX classifier session cache tests."""

from __future__ import annotations

import pytest

from mediarefinery.classifier import (
    RawModelOutput,
)
from mediarefinery.config import ClassifierProfile
from mediarefinery.service.classifier_cache import (
    ClassifierSessionCache,
    UnknownModelError,
    make_cached_classifier_factory,
    profile_from_adult_subtype_model,
    profile_from_catalog_entry,
)
from mediarefinery.service.model_catalog import CatalogEntry, load_catalog


def _entry(id_: str, sha: str) -> CatalogEntry:
    raw = {
        "id": id_,
        "name": id_,
        "kind": "binary_nsfw_classifier",
        "status": "verified",
        "url": f"https://example.invalid/{id_}.onnx",
        "sha256": sha,
        "size_bytes": 1024,
        "license": "Apache-2.0",
        "license_url": "https://example.invalid/license",
        "input_size": [224, 224],
        "input_layout": "NCHW",
        "input_mean": [0.5, 0.5, 0.5],
        "input_std": [0.5, 0.5, 0.5],
        "output_classes": ["sfw", "nsfw"],
    }
    return CatalogEntry(
        id=id_,
        name=raw["name"],
        kind=raw["kind"],
        status=raw["status"],
        url=raw["url"],
        sha256=raw["sha256"],
        size_bytes=raw["size_bytes"],
        license=raw["license"],
        license_url=raw["license_url"],
        presets=(),
        raw=raw,
    )


class _CountingBackend:
    """Test-only backend that records load/predict calls without ORT."""

    constructed = 0

    def __init__(self, profile: ClassifierProfile) -> None:
        type(self).constructed += 1
        self.profile = profile
        self.version = "test"
        self.loaded = False
        self.load_calls = 0

    def load(self) -> None:
        self.load_calls += 1
        self.loaded = True

    def predict_batch(self, inputs):
        return [
            RawModelOutput(
                asset_id=item.asset_id,
                raw_label="sfw",
                raw_scores={"sfw": 1.0, "nsfw": 0.0},
            )
            for item in inputs
        ]


@pytest.fixture(autouse=True)
def _reset_counter():
    _CountingBackend.constructed = 0


def test_profile_from_catalog_entry_pulls_preprocessing(tmp_path):
    """Test profile from catalog entry pulls preprocessing."""
    entry = _entry("model-a", "a" * 64)
    profile = profile_from_catalog_entry(entry, tmp_path)
    assert profile.backend == "onnx"
    assert profile.input_size == 224
    assert profile.input_mean == (0.5, 0.5, 0.5)
    assert profile.input_std == (0.5, 0.5, 0.5)
    assert profile.output_mapping == {"sfw": "sfw", "nsfw": "nsfw"}
    assert profile.model_path.endswith("model-a.onnx")


def test_catalog_classifiers_declare_raw_outputs(tmp_path):
    """Test the shipped classifiers are read as raw scores, others as probabilities."""
    kinds = {
        entry.id: profile_from_catalog_entry(entry, tmp_path).output_kind
        for entry in load_catalog()
        if entry.task == "primary_safety"
    }
    assert kinds
    assert set(kinds.values()) == {"logits"}
    assert (
        profile_from_catalog_entry(_entry("model-a", "a" * 64), tmp_path).output_kind
        == "probabilities"
    )


def test_profile_from_adult_subtype_model_uses_registered_metadata(tmp_path):
    """Test profile from adult subtype model uses registered metadata."""
    model_path = tmp_path / "subtype.onnx"
    model_path.write_bytes(b"fake")
    profile = profile_from_adult_subtype_model(
        {
            "version": "local-subtypes",
            "sha256": "c" * 64,
            "metadata": {
                "model_path": str(model_path),
                "output_labels": ["custom_one", "custom_two"],
                "preprocessing": {
                    "input_size": 384,
                    "input_mean": [0.5, 0.5, 0.5],
                    "input_std": [0.25, 0.25, 0.25],
                    "input_name": "pixels",
                    "output_name": "scores",
                },
            },
        }
    )
    assert profile.output_mapping == {
        "custom_one": "custom_one",
        "custom_two": "custom_two",
    }
    assert profile.input_size == 384
    assert profile.input_name == "pixels"
    assert profile.output_name == "scores"


def test_cache_hit_returns_same_instance(tmp_path):
    """Test cache hit returns same instance."""
    entry = _entry("model-a", "a" * 64)
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[entry],
        backend_factory=_CountingBackend,
    )
    first = cache.get("a" * 64)
    second = cache.get("a" * 64)
    assert first is second
    assert _CountingBackend.constructed == 1
    assert first.backend.load_calls == 1


def test_cache_warm_reload_on_model_swap(tmp_path):
    """Test cache warm reload on model swap."""
    a = _entry("model-a", "a" * 64)
    b = _entry("model-b", "b" * 64)
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[a, b],
        backend_factory=_CountingBackend,
    )
    first = cache.get("a" * 64)
    second = cache.get("b" * 64)
    assert first is not second
    assert _CountingBackend.constructed == 2
    # Swapping back hits the cache, no rebuild.
    again = cache.get("a" * 64)
    assert again is first
    assert _CountingBackend.constructed == 2


def test_cache_unknown_sha_raises(tmp_path):
    """Test cache unknown sha raises."""
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[_entry("model-a", "a" * 64)],
        backend_factory=_CountingBackend,
    )
    with pytest.raises(UnknownModelError):
        cache.get("z" * 64)


def test_cache_invalidate(tmp_path):
    """Test cache invalidate."""
    entry = _entry("model-a", "a" * 64)
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[entry],
        backend_factory=_CountingBackend,
    )
    first = cache.get("a" * 64)
    cache.invalidate("a" * 64)
    second = cache.get("a" * 64)
    assert first is not second
    assert _CountingBackend.constructed == 2
    cache.invalidate()
    assert cache.cached_shas == ()


def test_cache_get_none_returns_none(tmp_path):
    """Test cache get none returns none."""
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[],
        backend_factory=_CountingBackend,
    )
    assert cache.get(None) is None


def test_factory_adapter_matches_runner_seam(tmp_path):
    """Test factory adapter matches runner seam."""
    entry = _entry("model-a", "a" * 64)
    cache = ClassifierSessionCache(
        models_dir=tmp_path,
        catalog=[entry],
        backend_factory=_CountingBackend,
    )
    factory = make_cached_classifier_factory(cache)
    classifier = factory("a" * 64)
    assert classifier is cache.get("a" * 64)
    with pytest.raises(UnknownModelError):
        factory(None)
