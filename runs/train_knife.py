import os
from ultralytics import YOLO

os.environ["PYTHONUNBUFFERED"] = "1"

DATA_YAML = r"C:/Users/Junior Mhlanga/Downloads/archive/dataset_merged/data.yaml"
BASE_MODEL = r"ai_engine/yolov8n.pt"

model = YOLO(BASE_MODEL)
model.train(
    data=DATA_YAML,
    epochs=20,
    imgsz=320,
    batch=32,
    device="cpu",
    project="runs/train",
    name="knife_yolov8n",
    exist_ok=True,
    cache=False,
    workers=0,
    close_mosaic=5,
    amp=False,
    verbose=True,
)

print("Training complete. Best weights:", model.trainer.best)
