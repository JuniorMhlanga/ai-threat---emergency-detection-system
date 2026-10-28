# AI model assets

`pose_landmarker_lite.task` is the official MediaPipe Pose Landmarker Lite model:

- Source: https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
- SHA-256: `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`

The model is loaded by the MediaPipe Tasks API for pose landmarks used by the fall-posture heuristic.

No weapon-trained weights are included. Place authorized Ultralytics weights in this directory and configure `WEAPON_MODEL_PATH` in `.env`; do not rename the general-purpose `ai_engine/yolov8n.pt` as a weapon model.
