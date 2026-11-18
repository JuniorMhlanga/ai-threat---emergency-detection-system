import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from functools import partial
from http.server import ThreadingHTTPServer
from unittest.mock import Mock, patch
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai_engine"))
from main import (
    AIFrameRequestHandler,
    DEFAULT_KNIFE_MODEL_PATH,
    DEFAULT_WEAPON_MODEL_PATH,
    ThreatDetectionEngine,
    WEBHOOK_SECRET,
    configured_knife_model_path,
    configured_weapon_model_path,
    resolve_model_path,
    supported_weapon_labels,
    cv2,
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


class MockKnifeModel:
    names = {43: "knife"}

    def __call__(self, frame, verbose=False):
        return [SimpleNamespace(boxes=[MockBox(0.65, 43)])]


class WeaponDetectionTests(unittest.TestCase):
    def test_bundled_weapon_checkpoint_is_the_default(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(configured_weapon_model_path(), str(DEFAULT_WEAPON_MODEL_PATH))

    def test_bundled_knife_checkpoint_exists(self):
        self.assertTrue(DEFAULT_KNIFE_MODEL_PATH.is_file())

    def test_bundled_knife_checkpoint_is_the_default(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(configured_knife_model_path(), str(DEFAULT_KNIFE_MODEL_PATH))

    def test_explicit_knife_model_path_takes_precedence(self):
        with patch.dict("os.environ", {"KNIFE_MODEL_PATH": "/models/knife.pt"}, clear=True):
            self.assertEqual(configured_knife_model_path(), "/models/knife.pt")

    def test_knife_class_name_is_supported(self):
        self.assertEqual(supported_weapon_labels(MockKnifeModel.names), ["knife"])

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
        engine.knife_model = None
        engine.weapon_model_name = "model.pt"

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual(detections, [{
            "label": "Handgun",
            "conf": 0.95,
            "bbox": [10, 20, 30, 40],
            "model_name": "model.pt",
        }])

    def test_legacy_yolov5_results_are_normalized(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = MockLegacyWeaponModel()
        engine.yolo_backend = "yolov5"
        engine.knife_model = None
        engine.weapon_model_name = "legacy.pt"

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual(detections, [{
            "label": "Pistol",
            "conf": 0.95,
            "bbox": [10, 20, 30, 40],
            "model_name": "legacy.pt",
        }])

    def test_weapon_and_knife_models_both_contribute_detections(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = MockWeaponModel()
        engine.yolo_backend = "ultralytics"
        engine.weapon_model_name = "model.pt"
        engine.knife_model = MockKnifeModel()
        engine.knife_model_name = "yolov8n.pt"

        detections = engine.detect_weapons_yolo(SimpleNamespace(shape=(480, 640, 3)))

        self.assertEqual([detection["label"] for detection in detections], ["Handgun", "Knife"])
        self.assertEqual([detection["model_name"] for detection in detections], ["model.pt", "yolov8n.pt"])

    def test_weapon_detection_is_disabled_without_a_configured_model(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.yolo_model = None
        engine.knife_model = None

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


class FrameProcessingTests(unittest.TestCase):
    def test_browser_frame_uses_the_requested_camera_id(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.inference_lock = threading.Lock()
        engine.weapon_model_name = "test-model"
        engine.detect_weapons_yolo = Mock(return_value=[{
            "label": "Pistol",
            "conf": 0.95,
            "bbox": [10, 20, 30, 40],
            "model_name": "test-model",
        }])
        engine.detect_fall_posenet = Mock(return_value=None)
        engine.draw_annotations = Mock(side_effect=lambda frame, weapons, fall, camera_id: frame)
        engine.send_webhook_alert = Mock()
        frame = np.zeros((64, 64, 3), dtype=np.uint8)

        result = engine.process_frame(frame, camera_id=7)

        self.assertEqual(result, {"weapon_detections": 1, "fall_detected": False})
        engine.draw_annotations.assert_called_once_with(frame, engine.detect_weapons_yolo.return_value, None, 7)
        engine.send_webhook_alert.assert_called_once()
        self.assertEqual(engine.send_webhook_alert.call_args.kwargs["camera_id"], 7)
        self.assertEqual(engine.send_webhook_alert.call_args.kwargs["model_name"], "test-model")

    def test_browser_source_waits_for_uploaded_frames(self):
        engine = ThreatDetectionEngine.__new__(ThreatDetectionEngine)
        engine.stream_source = "browser"

        with patch("main.cv2.VideoCapture") as video_capture:
            engine.process_stream()

        video_capture.assert_not_called()


class FrameReceiverTests(unittest.TestCase):
    def setUp(self):
        self.engine = Mock()
        self.engine.process_frame.return_value = {"weapon_detections": 0, "fall_detected": False}
        self.server = ThreadingHTTPServer(
            ("127.0.0.1", 0),
            partial(AIFrameRequestHandler, engine=self.engine),
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)

    def test_frame_receiver_authenticates_and_passes_camera_id_to_inference(self):
        encoded, jpeg = cv2.imencode(".jpg", np.zeros((32, 32, 3), dtype=np.uint8))
        self.assertTrue(encoded)
        endpoint = f"http://127.0.0.1:{self.server.server_port}/frame?camera_id=7"

        unauthenticated_request = urllib.request.Request(
            endpoint,
            data=jpeg.tobytes(),
            headers={"Content-Type": "image/jpeg"},
            method="POST",
        )
        try:
            urllib.request.urlopen(unauthenticated_request, timeout=2)
            self.fail("Unauthenticated frame request should be rejected")
        except urllib.error.HTTPError as error:
            self.assertEqual(error.code, 401)
            error.close()

        authenticated_request = urllib.request.Request(
            endpoint,
            data=jpeg.tobytes(),
            headers={
                "Authorization": f"Bearer {WEBHOOK_SECRET}",
                "Content-Type": "image/jpeg",
            },
            method="POST",
        )
        with urllib.request.urlopen(authenticated_request, timeout=2) as response:
            result = json.loads(response.read())

        self.assertEqual(result, {"weapon_detections": 0, "fall_detected": False})
        frame, camera_id = self.engine.process_frame.call_args.args
        self.assertEqual(frame.shape, (32, 32, 3))
        self.assertEqual(camera_id, 7)


if __name__ == "__main__":
    unittest.main()
