#!/usr/bin/env bash
set -e
cd "/c/Users/Junior Mhlanga/Desktop/My Files/Academics/ISJ117V/ISJ107V/ai-threat---emergency-detection-system"
export PYTHONUNBUFFERED=1
".venv-ai/Scripts/python.exe" -m yolo detect train \
  data="C:/Users/Junior Mhlanga/Downloads/archive/dataset_merged/data.yaml" \
  model="ai_engine/yolov8n.pt" \
  epochs=50 \
  imgsz=640 \
  batch=16 \
  device=cpu \
  project="runs/train" \
  name=knife_yolov8n \
  exist_ok=True \
  cache=False \
  workers=0 \
  close_mosaic=10 \
  amp=False
