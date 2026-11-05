import sys
import unittest
from unittest.mock import patch
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai_engine"))
from main import (
    DEFAULT_WEAPON_MODEL_PATH,
    ThreatDetectionEngine,
    configured_weapon_model_path,
    resolve_model_path,
    supported_weapon_labels,
)


class MockBox:
    def __init__(self, confidence, class_id):
        self.conf = [confidence]
        self.cls = [class_id]
        self.xyxy = [[10, 20, 30, 40]]


class MockWeaponModel:
    names = {0: "person", 1: "Handgun"}

    def __call__(self, frame, verbose=False):
        return [SimpleNamespace(boxes=[MockBox(0.99, 0), MockBox(0.95, 1)])]


class MockLegacyWeaponModel:
    names = {0: "pistol"}

    def __call__(self, frame, size):
        return SimpleNamespace(pred=[np.array([[10, 20, 30, 40, 0.95, 0]], dtype=float)])


class WeaponDetectionTests(unittest.TestCase):
    def test_bundled_weapon_checkpoint_is_the_default(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(configured_weapon_model_path(), str(DEFAULT_WEAPON_MODEL_PATH))

    def test_explicit_model_path_takes_precedence(self):
        with patch.dict("os.environ", {"WEAPON_MODEL_PATH": "custom.pt", "YOLO_MODEL_PATH": "legacy.pt"}, clear=True):
            self.assertEqual(configured_weapon_model_path(), "custom.pt")

    def test_docker_model_path_resolves_to_workspace_asset(self):
        self.assertEqual(
            Path(resolve_model_path("/models/model.pt")),
            DEFAULT_WEAPON_MODEL_PATH.resolve(),
        )

    def test_only_supported_weapon_labels_are_enabled(self):
        self.assertEqual(
            supported_weapon_labels({0: "person", 1: "pistol", 2: "shotgun"}),
            ["pistol", "shotgun"],
        )

    def test_person_class_is_not_reported_as_a_weapon(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = MockWeaponModel()

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual([detection["label"] for detection in detections], ["Handgun"])

    def test_legacy_yolov5_results_are_normalized(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = MockLegacyWeaponModel()
        engine.yolo_backend = "yolov5"

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual(detections, [{
            "label": "Pistol",
            "conf": 0.95,
            "bbox": [10, 20, 30, 40],
        }])

    def test_weapon_detection_is_disabled_without_a_configured_model(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = None

        self.assertEqual(engine.detect_weapons_yolo(object()), [])


class PoseDetectionTests(unittest.TestCase):
    def test_tasks_api_landmarks_can_trigger_fall_detection(self):
        landmarks = [SimpleNamespace(x=0.5, y=0.5) for _ in range(33)]
        landmarks[11] = SimpleNamespace(x=0.8, y=0.6)
        landmarks[12] = SimpleNamespace(x=0.8, y=0.6)
        landmarks[23] = SimpleNamespace(x=0.2, y=0.7)
        landmarks[24] = SimpleNamespace(x=0.2, y=0.7)

        class FakePoseModel:
            def detect_for_video(self, image, timestamp_ms):
                self.timestamp_ms = timestamp_ms
                return SimpleNamespace(pose_landmarks=[landmarks])

        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.pose_backend = "tasks"
        engine.pose_model = FakePoseModel()
        engine.pose_frame_timestamp_ms = 0
        engine.mp = SimpleNamespace(
            ImageFormat=SimpleNamespace(SRGB="srgb"),
            Image=lambda image_format, data: SimpleNamespace(format=image_format, data=data),
        )

        detection = engine.detect_fall_posenet(np.zeros((100, 100, 3), dtype=np.uint8))

        self.assertIsNotNone(detection)
        self.assertEqual(detection["label"], "Fall/Collapse")
        self.assertGreater(engine.pose_model.timestamp_ms, 0)


if __name__ == "__main__":
    unittest.main()
