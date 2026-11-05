# AI model assets

`pose_landmarker_lite.task` is the official MediaPipe Pose Landmarker Lite model:

- Source: https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
- SHA-256: `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`

The model is loaded by the MediaPipe Tasks API for pose landmarks used by the fall-posture heuristic.

`model.pt` is the included legacy weapon checkpoint. Its embedded class labels are `pistol`, `rifle`, and `shotgun`. The AI engine selects it by default for local runs and the Compose service mounts it at `/models/model.pt`. The current Ultralytics package rejects the checkpoint format, and the pinned `yolov5==7.0.14` fallback also cannot load it: the checkpoint references a custom `models.common.MP` class missing from that package. Weapon detection remains disabled until its matching model architecture is supplied or compatible weights replace it. Do not invent a substitute class because its behavior may not match the checkpoint's architecture.

The checkpoint SHA-256 is `4b09056ab0d24f01e3db16140ef9df595924ea055f9c698a6f5ab1425ddab838`. PyTorch `.pt` checkpoints can contain executable Python objects: only load this checkpoint if its source is trusted. The separate `ai_engine/yolov8n.pt` file is a general-purpose model and is not used for weapon detection.
