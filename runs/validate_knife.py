"""Validate the trained knife detector on the held-out test split."""
import os
from ultralytics import YOLO

DATA_YAML = r"C:/Users/Junior Mhlanga/Downloads/archive/dataset_merged/data.yaml"
BEST_WEIGHTS = r"models/knife.pt"

model = YOLO(BEST_WEIGHTS)
metrics = model.val(data=DATA_YAML, split="test", device="cpu", verbose=True)
print("\n=== TEST-SPLIT VALIDATION ===")
print(f"mAP@0.5 : {metrics.box.map50:.4f}")
print(f"mAP@0.5:0.95 : {metrics.box.map:.4f}")
print(f"precision : {metrics.box.mp:.4f}")
print(f"recall    : {metrics.box.mr:.4f}")
print(f"classes   : {model.names}")
