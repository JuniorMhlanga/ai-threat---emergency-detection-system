#!/usr/bin/env python3
"""
=============================================================================
AI Inference Engine for Real-Time Threat & Emergency Detection
=============================================================================
This module processes configured video feeds or authenticated browser JPEG frames.
It runs:
  1. The configured weapon model plus a COCO knife detector.
  2. MediaPipe pose analysis for Fall & Collapse detection.
  3. A webhook notifier for detections.
=============================================================================
"""

import os
import sys
import time
import json
import base64
import inspect
import logging
import argparse
import re
import threading
import hmac
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from datetime import datetime
from urllib.parse import parse_qs, urlsplit
import urllib.request
import urllib.error
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

try:
    import cv2
    import numpy as np
except ImportError:
    print("[WARNING] OpenCV or NumPy not installed. Install via: pip install opencv-python numpy")

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] (AI-Engine) %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)]
)

# Configuration Defaults
DEFAULT_WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://localhost:3000/api/detections/webhook")
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET", "ai_engine_secret_key")
CONF_THRESHOLD_WEAPON = float(os.getenv("CONF_THRESHOLD_WEAPON", "0.80"))
CONF_THRESHOLD_KNIFE = float(os.getenv("CONF_THRESHOLD_KNIFE", "0.50"))
CONF_THRESHOLD_FALL = float(os.getenv("CONF_THRESHOLD_FALL", "0.80"))
CAMERA_ID = int(os.getenv("CAMERA_ID", "1"))
DEFAULT_SOURCE = os.getenv("AI_SOURCE", "0")
POSE_MODEL_PATH = os.getenv("POSE_MODEL_PATH", "/models/pose_landmarker_lite.task")
DEFAULT_WEAPON_MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "model.pt"
DEFAULT_KNIFE_MODEL_PATH = Path(__file__).resolve().parent / "yolov8n.pt"
WEAPON_CLASS_NAMES = {"firearm", "gun", "handgun", "knife", "pistol", "rifle", "shotgun", "weapon"}
WEBHOOK_MAX_RETRIES = int(os.getenv("WEBHOOK_MAX_RETRIES", "3"))
WEBHOOK_RETRY_BACKOFF_BASE = float(os.getenv("WEBHOOK_RETRY_BACKOFF_BASE", "2"))


def configured_weapon_model_path():
    """Prefer explicit model configuration, then use the bundled weapon checkpoint."""
    configured_path = os.getenv("WEAPON_MODEL_PATH") or os.getenv("YOLO_MODEL_PATH")
    if configured_path:
        return configured_path
    return str(DEFAULT_WEAPON_MODEL_PATH) if DEFAULT_WEAPON_MODEL_PATH.is_file() else None


def configured_knife_model_path():
    """Prefer an explicit knife checkpoint, then use the bundled COCO knife checkpoint."""
    configured_path = os.getenv("KNIFE_MODEL_PATH")
    if configured_path:
        return configured_path
    return str(DEFAULT_KNIFE_MODEL_PATH) if DEFAULT_KNIFE_MODEL_PATH.is_file() else None


def supported_weapon_labels(names):
    """Return model labels that the engine is configured to report as weapons."""
    labels = names.values() if isinstance(names, dict) else names
    return sorted({
        label
        for label in labels
        if isinstance(label, str)
        and WEAPON_CLASS_NAMES.intersection(re.findall(r"[a-z]+", label.lower()))
    })


def resolve_model_path(model_path):
    """Resolve Docker model mounts to the equivalent workspace model directory."""
    normalized_path = os.fspath(model_path).replace("\\", "/")
    candidate = Path(model_path).expanduser()
    if candidate.is_file():
        return str(candidate.resolve())
    if normalized_path.startswith("/models/"):
        workspace_candidate = Path(__file__).resolve().parent.parent / "models" / Path(normalized_path).name
        if workspace_candidate.is_file():
            return str(workspace_candidate.resolve())
    if not candidate.is_absolute():
        workspace_candidate = Path(__file__).resolve().parent.parent / candidate
        if workspace_candidate.is_file():
            return str(workspace_candidate.resolve())
    return str(candidate)


class ThreatDetectionEngine:
    def __init__(self, stream_source=0, webhook_url=DEFAULT_WEBHOOK_URL, camera_id=1):
        self.stream_source = stream_source
        self.webhook_url = webhook_url
        self.camera_id = camera_id
        self.is_running = False
        self.yolo_model = None
        self.yolo_backend = None
        self.weapon_model_name = "WeaponDetector"
        self.knife_model = None
        self.knife_model_name = DEFAULT_KNIFE_MODEL_PATH.name
        self.pose_model = None
        self.pose_backend = None
        self.pose_frame_timestamp_ms = 0
        self.mp = None
        self.last_detection_time = {}  # Cooldown to prevent spamming webhooks for same event
        self.cooldown_seconds = 8.0
        self.inference_lock = threading.Lock()

        self.initialize_models()

    def initialize_models(self):
        """Load configured weapon and pose models without inventing weapon detections."""
        logging.info("Initializing Computer Vision AI Models...")
        
        model_path = configured_weapon_model_path()
        if model_path:
            resolved_model_path = resolve_model_path(model_path)
            if not Path(resolved_model_path).is_file():
                logging.error("Weapon model file does not exist: %s", resolved_model_path)
            else:
                try:
                    engine_package_path = str(Path(__file__).resolve().parent)
                    if engine_package_path in sys.path:
                        sys.path.remove(engine_package_path)
                    sys.path.insert(0, engine_package_path)

                    from ultralytics import YOLO
                    self.yolo_model = YOLO(resolved_model_path)
                    self.yolo_backend = "ultralytics"
                    self.weapon_model_name = os.path.basename(resolved_model_path)
                    logging.info("Loaded configured weapon model from: %s", resolved_model_path)
                except Exception as ultralytics_error:
                    try:
                        import yolov5
                        import torch

                        original_torch_load = torch.load
                        if "weights_only" in inspect.signature(torch.load).parameters:
                            def load_trusted_legacy_checkpoint(*args, **kwargs):
                                kwargs["weights_only"] = False
                                return original_torch_load(*args, **kwargs)

                            torch.load = load_trusted_legacy_checkpoint
                        try:
                            self.yolo_model = yolov5.load(resolved_model_path, device="cpu", verbose=False)
                        finally:
                            torch.load = original_torch_load
                        self.yolo_backend = "yolov5"
                        self.weapon_model_name = os.path.basename(resolved_model_path)
                        logging.info("Loaded legacy YOLOv5 weapon model from: %s", resolved_model_path)
                    except Exception as legacy_error:
                        logging.error(
                            "Weapon detection is disabled because %s could not be loaded by Ultralytics "
                            "(%s) or YOLOv5 (%s). Install ai_engine/requirements.txt with Python 3.10 "
                            "and only load model files from a trusted source.",
                            resolved_model_path,
                            ultralytics_error,
                            legacy_error,
                        )

            if self.yolo_model:
                weapon_labels = supported_weapon_labels(self.yolo_model.names)
                if weapon_labels:
                    logging.info(
                        "Weapon detection enabled using %s; supported labels: %s",
                        self.yolo_backend,
                        ", ".join(weapon_labels),
                    )
                else:
                    logging.error("The configured model has no supported weapon labels; weapon detection is disabled.")
                    self.yolo_model = None
                    self.yolo_backend = None
        else:
            logging.warning(
                "Weapon detection is disabled because no model was configured and the bundled checkpoint "
                "was not found at %s.",
                DEFAULT_WEAPON_MODEL_PATH,
            )

        primary_labels = {
            label.lower()
            for label in supported_weapon_labels(self.yolo_model.names)
        } if self.yolo_model else set()
        knife_model_path = resolve_model_path(configured_knife_model_path())
        if "knife" in primary_labels:
            logging.info("Knife detection enabled using %s.", self.weapon_model_name)
        elif not knife_model_path or not Path(knife_model_path).is_file():
            logging.error(
                "Knife detection is disabled because the model was not found at %s.",
                configured_knife_model_path(),
            )
        else:
            try:
                from ultralytics import YOLO

                knife_model = YOLO(knife_model_path)
                knife_labels = {label.lower() for label in supported_weapon_labels(knife_model.names)}
                if "knife" not in knife_labels:
                    logging.error(
                        "Knife detection is disabled because %s has no supported knife label.",
                        knife_model_path,
                    )
                else:
                    self.knife_model = knife_model
                    self.knife_model_name = Path(knife_model_path).name
                    logging.info(
                        "Knife detection enabled using %s; labels: %s",
                        knife_model_path,
                        ", ".join(sorted(knife_labels)),
                    )
            except Exception:
                logging.exception(
                    "Knife detection is disabled because %s could not be loaded.",
                    knife_model_path,
                )

        # Prefer MediaPipe Tasks, which is the supported API in current releases.
        try:
            import mediapipe as mp
            self.mp = mp
            pose_model_path = resolve_model_path(POSE_MODEL_PATH)
            if hasattr(mp, "tasks") and Path(pose_model_path).is_file():
                options = mp.tasks.vision.PoseLandmarkerOptions(
                    base_options=mp.tasks.BaseOptions(model_asset_path=pose_model_path),
                    running_mode=mp.tasks.vision.RunningMode.VIDEO,
                    num_poses=3,
                    min_pose_detection_confidence=0.5,
                    min_tracking_confidence=0.5,
                )
                self.pose_model = mp.tasks.vision.PoseLandmarker.create_from_options(options)
                self.pose_backend = "tasks"
                logging.info(f"Loaded MediaPipe Pose Landmarker from: {pose_model_path}")
            elif hasattr(mp, "solutions"):
                self.mp_pose = mp.solutions.pose
                self.pose_model = self.mp_pose.Pose(
                    static_image_mode=False,
                    model_complexity=1,
                    min_detection_confidence=0.5,
                    min_tracking_confidence=0.5
                )
                self.pose_backend = "solutions"
                logging.info("Loaded legacy MediaPipe Pose model successfully.")
            else:
                logging.warning(
                    "Fall detection is disabled. Set POSE_MODEL_PATH to a MediaPipe Pose Landmarker .task model; "
                    f"the configured model was not found at {pose_model_path!r}."
                )
        except Exception as e:
            logging.warning(f"Fall detection is disabled because the MediaPipe pose model could not be loaded: {e}")

    def _detect_model_weapons(
        self,
        model,
        backend,
        frame,
        allowed_classes,
        model_name,
        confidence_threshold=CONF_THRESHOLD_WEAPON,
    ):
        if not model:
            return []
        detections = []
        if backend == "yolov5":
            predictions = model(frame, size=640).pred[0]
            predictions = predictions.tolist()
            boxes = [
                (int(row[5]), float(row[4]), list(map(int, row[:4])))
                for row in predictions
            ]
        else:
            results = model(frame, verbose=False)[0]
            boxes = [
                (int(box.cls[0]), float(box.conf[0]), list(map(int, box.xyxy[0])))
                for box in results.boxes
            ]

        for cls_id, conf, bbox in boxes:
            names = model.names
            label = names.get(cls_id, f"Class {cls_id}") if isinstance(names, dict) else names[cls_id]
            label_words = set(re.findall(r"[a-z]+", label.lower()))
            if conf >= confidence_threshold and allowed_classes.intersection(label_words):
                detections.append({
                    "label": label.title(),
                    "conf": round(conf, 3),
                    "bbox": bbox,
                    "model_name": model_name,
                })
        return detections

    def detect_weapons_yolo(self, frame):
        """
        Detect supported weapons using the configured model and the COCO knife model.
        Returns detections with label, confidence, bounding box, and source model.
        """
        detections = self._detect_model_weapons(
            self.yolo_model,
            getattr(self, "yolo_backend", "ultralytics"),
            frame,
            WEAPON_CLASS_NAMES,
            getattr(self, "weapon_model_name", "WeaponDetector"),
        )
        knife_model = getattr(self, "knife_model", None)
        if knife_model:
            detections.extend(self._detect_model_weapons(
                knife_model,
                "ultralytics",
                frame,
                {"knife"},
                self.knife_model_name,
                CONF_THRESHOLD_KNIFE,
            ))
        return detections

    def detect_fall_posenet(self, frame):
        """
        Runs Pose Estimation to check for fall/collapse.
        Torso angle > 65 degrees from vertical + low center of gravity indicates a fall.
        Returns detection dict or None.
        """
        h, w, _ = frame.shape
        if self.pose_model:
            rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            if self.pose_backend == "tasks":
                image = self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb_frame)
                self.pose_frame_timestamp_ms = max(
                    int(time.monotonic() * 1000),
                    self.pose_frame_timestamp_ms + 1,
                )
                results = self.pose_model.detect_for_video(image, self.pose_frame_timestamp_ms)
                pose_landmarks = results.pose_landmarks[0] if results.pose_landmarks else None
                landmarks = pose_landmarks
            else:
                results = self.pose_model.process(rgb_frame)
                landmarks = results.pose_landmarks.landmark if results.pose_landmarks else None

            if landmarks:
                # Keypoints: 11 = Left Shoulder, 12 = Right Shoulder, 23 = Left Hip, 24 = Right Hip
                ls, rs = landmarks[11], landmarks[12]
                lh, rh = landmarks[23], landmarks[24]

                # Calculate mid-shoulder and mid-hip y coordinates
                shoulder_y = (ls.y + rs.y) / 2.0
                hip_y = (lh.y + rh.y) / 2.0
                shoulder_x = (ls.x + rs.x) / 2.0
                hip_x = (lh.x + rh.x) / 2.0

                dx = abs(shoulder_x - hip_x) * w
                dy = abs(shoulder_y - hip_y) * h

                # Angle relative to vertical line
                angle_deg = np.degrees(np.arctan2(dx, dy)) if dy > 0 else 90.0

                # Fall condition: torso is mostly horizontal (angle > 60 deg) and low on screen
                if angle_deg > 60.0 and hip_y > 0.55:
                    conf = min(0.98, 0.82 + (angle_deg / 180.0))
                    if conf >= CONF_THRESHOLD_FALL:
                        return {
                            "label": "Fall/Collapse",
                            "conf": round(conf, 3),
                            "bbox": [int(shoulder_x * w - 60), int(shoulder_y * h - 40), int(hip_x * w + 60), int(hip_y * h + 80)],
                            "metadata": {
                                "torso_angle_deg": round(angle_deg, 1),
                                "hip_height_ratio": round(hip_y, 2)
                            }
                        }
        return None

    def draw_annotations(self, frame, weapon_dets, fall_det, camera_id=None):
        """Annotates the OpenCV frame with bounding boxes, keypoints, and confidence text."""
        annotated = frame.copy()
        
        # Draw weapons
        for det in weapon_dets:
            x1, y1, x2, y2 = det["bbox"]
            conf = det["conf"]
            label = f"ALERT: {det['label']} ({conf*100:.1f}%)"
            cv2.rectangle(annotated, (x1, y1), (x2, y2), (0, 0, 255), 3)
            cv2.putText(annotated, label, (x1, max(y1 - 10, 20)), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 0, 255), 2)

        # Draw fall
        if fall_det:
            x1, y1, x2, y2 = fall_det["bbox"]
            conf = fall_det["conf"]
            label = f"EMERGENCY: Fall/Collapse ({conf*100:.1f}%)"
            cv2.rectangle(annotated, (x1, y1), (x2, y2), (0, 165, 255), 3)
            cv2.putText(annotated, label, (x1, max(y1 - 10, 20)), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 165, 255), 2)

        # Status Overlay
        status_text = f"CAM-{camera_id or self.camera_id} AI ACTIVE | STATUS: MONITORED"
        cv2.putText(annotated, status_text, (15, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 0), 2)
        return annotated

    def send_webhook_alert(self, incident_type, model_name, conf, bbox, frame, metadata=None, camera_id=None):
        """Encodes evidence frame to Base64 and dispatches HTTP POST payload to Express Backend."""
        detection_camera_id = camera_id or self.camera_id
        event_key = f"{detection_camera_id}_{incident_type}"
        now = time.time()
        
        # Check cooldown
        if event_key in self.last_detection_time:
            if now - self.last_detection_time[event_key] < self.cooldown_seconds:
                return  # Skip duplicate rapid alerts

        self.last_detection_time[event_key] = now

        # Encode frame to JPEG -> Base64 Data URI
        _, buffer = cv2.imencode('.jpg', frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        base64_jpg = base64.b64encode(buffer).decode('utf-8')
        evidence_uri = f"data:image/jpeg;base64,{base64_jpg}"

        severity = "CRITICAL" if incident_type == "Weapon Detected" else "HIGH"

        payload = {
            "camera_id": detection_camera_id,
            "incident_type": incident_type,
            "severity": severity,
            "model_name": model_name,
            "confidence_score": conf,
            "metadata": {
                "bbox": bbox,
                "timestamp": datetime.utcnow().isoformat() + "Z",
                **(metadata or {})
            },
            "evidence_image": evidence_uri
        }

        def _async_send():
            last_error = None
            for attempt in range(1, WEBHOOK_MAX_RETRIES + 1):
                try:
                    data = json.dumps(payload).encode('utf-8')
                    req = urllib.request.Request(
                        self.webhook_url,
                        data=data,
                        headers={
                            'Content-Type': 'application/json',
                            'Authorization': f'Bearer {WEBHOOK_SECRET}',
                            'X-Webhook-Secret': WEBHOOK_SECRET,
                        }
                    )
                    with urllib.request.urlopen(req, timeout=5) as response:
                        logging.info(f"Webhook dispatched to {self.webhook_url} -> Status {response.status}")
                        return
                except Exception as e:
                    last_error = e
                    if attempt < WEBHOOK_MAX_RETRIES:
                        backoff = min(WEBHOOK_RETRY_BACKOFF_BASE ** (attempt - 1), 30.0)
                        logging.warning(
                            "Webhook delivery attempt %d/%d failed for camera %s: %s. Retrying in %.1fs...",
                            attempt,
                            WEBHOOK_MAX_RETRIES,
                            detection_camera_id,
                            e,
                            backoff,
                        )
                        time.sleep(backoff)
                    else:
                        logging.error(
                            "Webhook delivery failed after %d attempts for camera %s: %s",
                            WEBHOOK_MAX_RETRIES,
                            detection_camera_id,
                            e,
                        )

            # Fallback: persist undelivered alert to local queue for later reconciliation
            try:
                fallback_dir = Path(__file__).resolve().parent.parent / "runs" / "webhook_queue"
                fallback_dir.mkdir(parents=True, exist_ok=True)
                fallback_file = fallback_dir / f"{int(now * 1000)}_{detection_camera_id}_{incident_type.replace(' ', '_')}.json"
                fallback_file.write_text(json.dumps(payload, indent=2))
                logging.info("Undelivered alert persisted to %s", fallback_file)
            except Exception as write_err:
                logging.error("Failed to persist undelivered alert: %s", write_err)

        # Dispatch on separate background thread to keep video processing non-blocking
        threading.Thread(target=_async_send, daemon=True).start()

    def process_frame(self, frame, camera_id=None):
        """Run detection on one frame and publish any resulting incidents."""
        detection_camera_id = camera_id or self.camera_id
        with self.inference_lock:
            try:
                weapon_dets = self.detect_weapons_yolo(frame)
                fall_det = self.detect_fall_posenet(frame)
                annotated_frame = self.draw_annotations(frame, weapon_dets, fall_det, detection_camera_id)
            except Exception as e:
                logging.exception("Frame inference failed for camera %s: %s", detection_camera_id, e)
                return {"weapon_detections": 0, "fall_detected": False, "error": str(e)}

            try:
                for detection in weapon_dets:
                    self.send_webhook_alert(
                        incident_type="Weapon Detected",
                        model_name=detection["model_name"],
                        conf=detection["conf"],
                        bbox=detection["bbox"],
                        frame=annotated_frame,
                        metadata={"label": detection["label"]},
                        camera_id=detection_camera_id,
                    )
            except Exception as e:
                logging.exception("Weapon webhook alert failed for camera %s: %s", detection_camera_id, e)

            try:
                if fall_det:
                    self.send_webhook_alert(
                        incident_type="Fall/Collapse",
                        model_name="PoseNet-FallDetect",
                    conf=fall_det["conf"],
                    bbox=fall_det["bbox"],
                    frame=annotated_frame,
                    metadata=fall_det.get("metadata", {}),
                    camera_id=detection_camera_id,
                )
            except Exception as e:
                logging.exception("Fall webhook alert failed for camera %s: %s", detection_camera_id, e)

        return {
            "weapon_detections": len(weapon_dets),
            "fall_detected": fall_det is not None,
        }

    def process_stream(self):
        """Main loop ingesting stream frames, running inference, and publishing alerts."""
        if self.stream_source == "browser":
            logging.info("Waiting for authenticated browser camera frames.")
            return

        logging.info(f"Starting Video Stream Processing on source: {self.stream_source}")
        
        cap = cv2.VideoCapture(self.stream_source)
        if not cap.isOpened():
            logging.error(f"Unable to open video source: {self.stream_source}")
            return

        self.is_running = True
        frame_count = 0
        reconnect_attempts = 0
        max_reconnect_attempts = int(os.getenv("AI_MAX_RECONNECT_ATTEMPTS", "10"))
        reconnect_backoff_base = float(os.getenv("AI_RECONNECT_BACKOFF_BASE", "2"))

        while self.is_running:
            ret, frame = cap.read()
            if not ret:
                reconnect_attempts += 1
                if reconnect_attempts > max_reconnect_attempts:
                    logging.error(
                        "Stream source %s unreachable after %d reconnect attempts. Stopping stream.",
                        self.stream_source,
                        reconnect_attempts,
                    )
                    break
                backoff = min(reconnect_backoff_base ** (reconnect_attempts - 1), 60.0)
                logging.warning(
                    "End of stream or connection drop (attempt %d/%d). Re-attaching in %.1fs...",
                    reconnect_attempts,
                    max_reconnect_attempts,
                    backoff,
                )
                time.sleep(backoff)
                cap = cv2.VideoCapture(self.stream_source)
                if not cap.isOpened():
                    time.sleep(0.5)
                    continue
                reconnect_attempts = 0
                continue

            reconnect_attempts = 0
            frame_count += 1
            # Perform AI inference every N frames to conserve GPU/CPU
            if frame_count % 3 == 0:
                self.process_frame(frame)

            time.sleep(0.03)  # Maintain ~30 FPS frame cadence

        cap.release()
        logging.info("Stream processing terminated cleanly.")


class AIFrameRequestHandler(BaseHTTPRequestHandler):
    def __init__(self, request, client_address, server, engine):
        self.engine = engine
        super().__init__(request, client_address, server)

    def _respond(self, status, payload):
        response = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)

    def do_POST(self):
        parsed_url = urlsplit(self.path)
        if parsed_url.path != "/frame":
            self._respond(404, {"error": "Endpoint not found"})
            return

        authorization = self.headers.get("Authorization", "")
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        if not hmac.compare_digest(token, WEBHOOK_SECRET):
            self._respond(401, {"error": "Authentication required"})
            return

        content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        if content_type != "image/jpeg":
            self._respond(415, {"error": "A JPEG frame is required"})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._respond(400, {"error": "Invalid content length"})
            return
        if content_length < 1 or content_length > 1024 * 1024:
            self._respond(413, {"error": "Frame must be between 1 byte and 1 MB"})
            return

        camera_ids = parse_qs(parsed_url.query).get("camera_id", [])
        if len(camera_ids) != 1 or not camera_ids[0].isdigit() or int(camera_ids[0]) < 1:
            self._respond(400, {"error": "A positive camera_id is required"})
            return

        frame_bytes = self.rfile.read(content_length)
        if len(frame_bytes) != content_length:
            self._respond(400, {"error": "Incomplete camera frame"})
            return

        frame = cv2.imdecode(np.frombuffer(frame_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            self._respond(400, {"error": "Invalid JPEG camera frame"})
            return

        try:
            result = self.engine.process_frame(frame, int(camera_ids[0]))
        except Exception:
            logging.exception("Browser camera frame inference failed")
            self._respond(500, {"error": "AI inference failed for this camera frame"})
            return
        self._respond(200, result)

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="AI Threat & Emergency Detection Inference Engine")
    parser.add_argument("--source", default=DEFAULT_SOURCE, help="RTSP stream URL (rtsp://...) or local video file path or camera index")
    parser.add_argument("--webhook", default=DEFAULT_WEBHOOK_URL, help="Express Backend Webhook Endpoint")
    parser.add_argument("--camera_id", type=int, default=CAMERA_ID, help="Camera ID in Postgres database")
    parser.add_argument("--stream-host", default=os.getenv("AI_STREAM_HOST", "127.0.0.1"), help="Private browser-frame listener bind address")
    parser.add_argument("--stream-port", type=int, default=int(os.getenv("AI_STREAM_PORT", "8002")), help="Browser-frame listener port")
    parser.add_argument("--check-model", action="store_true", help="Load weapon and knife models and run test-frame inference, then exit")
    args = parser.parse_args()

    # Convert numeric camera index if int
    src = int(args.source) if args.source.isdigit() else args.source

    engine = ThreatDetectionEngine(stream_source=src, webhook_url=args.webhook, camera_id=args.camera_id)
    if args.check_model:
        if engine.yolo_model is None or engine.yolo_backend is None:
            logging.error("Weapon model check failed: no supported weapon model is loaded.")
            raise SystemExit(2)
        primary_labels = {label.lower() for label in supported_weapon_labels(engine.yolo_model.names)}
        if not (primary_labels - {"knife"}) or not (engine.knife_model or "knife" in primary_labels):
            logging.error("Weapon model check failed: both weapon and knife detection models must be available.")
            raise SystemExit(2)
        try:
            detections = engine.detect_weapons_yolo(np.zeros((640, 640, 3), dtype=np.uint8))
        except Exception:
            logging.exception("Weapon model check failed during test-frame inference.")
            raise SystemExit(2)
        labels = sorted(primary_labels | (
            {label.lower() for label in supported_weapon_labels(engine.knife_model.names)}
            if engine.knife_model else set()
        ))
        logging.info(
            "Weapon and knife model check passed: models=%s, backend=%s, labels=%s, test-frame detections=%d",
            ", ".join(name for name in (engine.weapon_model_name, engine.knife_model_name if engine.knife_model else None) if name),
            engine.yolo_backend,
            ", ".join(labels),
            len(detections),
        )
        raise SystemExit(0)

    stream_server = ThreadingHTTPServer(
        (args.stream_host, args.stream_port),
        partial(AIFrameRequestHandler, engine=engine),
    )
    stream_server.daemon_threads = True
    stream_thread = threading.Thread(target=engine.process_stream, daemon=True)
    stream_thread.start()
    logging.info("Browser camera frame receiver listening on %s:%s", args.stream_host, args.stream_port)
    try:
        stream_server.serve_forever()
    except KeyboardInterrupt:
        logging.info("Shutting down AI engine on user signal...")
        engine.is_running = False
    finally:
        stream_server.server_close()
        stream_thread.join(timeout=3)
