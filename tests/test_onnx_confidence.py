"""Confidence values of the ONNX backend lie between 0 and 1."""

from __future__ import annotations

from dataclasses import replace

import pytest
from test_classifier import (
    _config_data,
    _FakeOnnxDependencies,
    _FakeOnnxSession,
    _FakeTensor,
)

from mediarefinery.classifier import ClassifierError, ClassifierInput
from mediarefinery.config import validate_config_data
from mediarefinery.onnx_backend import OnnxClassifierBackend


def _onnx_scores(tmp_path, monkeypatch, rows, *, output_kind=None, output_mapping=None):
    model_path = tmp_path / "classifier.onnx"
    model_path.write_bytes(b"synthetic placeholder")
    data = _config_data()
    data["classifier_profiles"]["finance"].update(
        {
            "backend": "onnx",
            "model_path": str(model_path),
            "output_mapping": output_mapping
            or {"raw_receipt": "invoice", "raw_review": "project_review"},
        }
    )
    profile = validate_config_data(data).active_profile
    if output_kind is not None:
        profile = replace(profile, output_kind=output_kind)
    monkeypatch.setattr(
        "mediarefinery.onnx_backend._load_onnx_dependencies",
        lambda: _FakeOnnxDependencies(_FakeOnnxSession(rows)),
    )
    monkeypatch.setattr(
        OnnxClassifierBackend,
        "_preprocess_input",
        lambda self, classifier_input: _FakeTensor([1.0]),
    )
    outputs = OnnxClassifierBackend(profile).predict_batch(
        [
            ClassifierInput(f"asset-{index}", "image", data=b"synthetic")
            for index in range(len(rows))
        ]
    )
    return [list(output.raw_scores.values()) for output in outputs]


def test_onnx_raw_scores_become_probabilities(tmp_path, monkeypatch) -> None:
    """Test raw model outputs are stored as values that add up to 1."""
    rows = _onnx_scores(
        tmp_path,
        monkeypatch,
        [[-1.0, 2.0], [0.2, 0.4], [1000.0, -1000.0]],
        output_kind="logits",
    )

    assert rows[0] == pytest.approx([0.04743, 0.95257], abs=1e-4)
    assert rows[1] == pytest.approx([0.45017, 0.54983], abs=1e-4)
    assert rows[2] == pytest.approx([1.0, 0.0])
    assert all(0.0 <= score <= 1.0 for row in rows for score in row)


@pytest.mark.parametrize("output_kind", ["logits", None])
def test_onnx_single_raw_score_becomes_a_probability(
    tmp_path, monkeypatch, output_kind
) -> None:
    """Test a model with one output does not always give 1.0."""
    rows = _onnx_scores(
        tmp_path,
        monkeypatch,
        [[-2.0], [2.0], [-1000.0], [1000.0]],
        output_kind=output_kind,
        output_mapping={"raw_receipt": "invoice"},
    )

    assert [score for [score] in rows] == pytest.approx([0.1192, 0.8808, 0.0, 1.0], abs=1e-4)


def test_onnx_single_probability_is_not_changed(tmp_path, monkeypatch) -> None:
    """Test one value that is already a probability keeps its value."""
    rows = _onnx_scores(
        tmp_path, monkeypatch, [[0.3]], output_mapping={"raw_receipt": "invoice"}
    )

    assert rows == [[0.3]]


def test_onnx_probabilities_are_not_changed(tmp_path, monkeypatch) -> None:
    """Test a model that gives probabilities keeps its values."""
    rows = _onnx_scores(tmp_path, monkeypatch, [[0.15, 0.85], [1.0000002, -0.0000001]])

    assert rows == [[0.15, 0.85], [1.0, 0.0]]


def test_onnx_raw_scores_of_an_undeclared_model_stay_between_0_and_1(
    tmp_path, monkeypatch
) -> None:
    """Test scores outside 0 to 1 are never stored as they are."""
    rows = _onnx_scores(tmp_path, monkeypatch, [[-1.0, 2.0]])

    assert rows[0] == pytest.approx([0.04743, 0.95257], abs=1e-4)


def test_onnx_scores_that_are_no_numbers_are_refused(tmp_path, monkeypatch) -> None:
    """Test a broken output is an error of the asset, not a confidence."""
    with pytest.raises(ClassifierError):
        _onnx_scores(tmp_path, monkeypatch, [[float("nan"), 2.0]], output_kind="logits")
