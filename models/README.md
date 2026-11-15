# AI model assets

`pose_landmarker_lite.task` is the official MediaPipe Pose Landmarker Lite model:

- Source: https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
- SHA-256: `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`

The model is loaded by the MediaPipe Tasks API for pose landmarks used by the fall-posture heuristic.

`model.pt` is the included legacy weapon checkpoint. Its embedded class labels are `pistol`, `rifle`, and `shotgun`. It was saved with the YOLOv7 architecture, including `models.common.MP`, `SPPCSPC`, `RepConv`, `ImplicitA`, `ImplicitM`, and `models.yolo.IDetect`. The matching upstream YOLOv7 model modules are vendored under `ai_engine/models` and `ai_engine/utils`; the AI engine uses them to load this checkpoint through its YOLOv5 inference wrapper.

`ai_engine/yolov8n.pt` is the bundled general COCO checkpoint. Its class list includes `knife`; the live AI engine loads it as a knife-only supplement alongside `model.pt`. It is not a firearm detector and should not replace `model.pt` when pistol/rifle/shotgun coverage is required.

The vendored source is from [WongKinYiu/yolov7](https://github.com/WongKinYiu/yolov7) revision `a207844b1ce82d204ab36d87d496728d3d2348e7` and is distributed under GPL-3.0; see `ai_engine/models/YOLOV7-LICENSE.md`. Run `.\.venv-ai\Scripts\python.exe ai_engine\main.py --check-model` to confirm loading and test-frame inference. A successful load does not establish detection accuracy; validate with representative, safely obtained footage before operational use.

The checkpoint SHA-256 is `4b09056ab0d24f01e3db16140ef9df595924ea055f9c698a6f5ab1425ddab838`. PyTorch `.pt` checkpoints can contain executable Python objects: only load these checkpoints if their source is trusted.
