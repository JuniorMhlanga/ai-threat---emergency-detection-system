import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai_engine"))
from main import ThreatDetectionEngine


class MockBox:
    def __init__(self, confidence, class_id):
        self.conf = [confidence]
        self.cls = [class_id]
        self.xyxy = [[10, 20, 30, 40]]


class MockWeaponModel:
    names = {0: "person", 1: "Handgun"}

    def __call__(self, frame, verbose=False):
        return [SimpleNamespace(boxes=[MockBox(0.99, 0), MockBox(0.95, 1)])]


class WeaponDetectionTests(unittest.TestCase):
    def test_person_class_is_not_reported_as_a_weapon(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = MockWeaponModel()

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual([detection["label"] for detection in detections], ["Handgun"])

    def test_weapon_detection_is_disabled_without_a_configured_model(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = None

        self.assertEqual(engine.detect_weapons_yolo(object()), [])


if __name__ == "__main__":
    unittest.main()
