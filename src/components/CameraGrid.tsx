import React, { useState } from 'react';
import { 
  Video, 
  Wifi, 
  WifiOff, 
  AlertOctagon, 
  Sparkles, 
  Maximize2, 
  RefreshCw, 
  Settings2,
  Crosshair,
  ShieldAlert
} from 'lucide-react';
import { Camera, Incident } from '../types';

interface CameraGridProps {
  cameras: Camera[];
  recentIncidents: Incident[];
  onSimulateDetection?: (cameraId: number, type: 'Weapon Detected' | 'Fall/Collapse') => void;
  onOpenCameraModal?: (camera: Camera) => void;
  laptopCameraStream?: MediaStream | null;
  laptopCameraError?: string | null;
}

export const CameraGrid: React.FC<CameraGridProps> = ({
  cameras,
  recentIncidents,
  onSimulateDetection,
  onOpenCameraModal,
  laptopCameraStream: providedLaptopCameraStream,
  laptopCameraError: providedLaptopCameraError,
}) => {
  const [fullscreenCam, setFullscreenCam] = useState<Camera | null>(null);
  const [selectedCamId, setSelectedCamId] = useState<number | null>(cameras[0]?.id ?? null);
  const [localLaptopCameraStream, setLocalLaptopCameraStream] = useState<MediaStream | null>(null);
  const [localLaptopCameraError, setLocalLaptopCameraError] = useState<string | null>(null);
  const liveVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const fullscreenVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const hasLaptopCamera = cameras.some((camera) => camera.stream_url.startsWith('laptop://'));
  const managesLaptopCamera = providedLaptopCameraStream === undefined;
  const laptopCameraStream = managesLaptopCamera ? localLaptopCameraStream : providedLaptopCameraStream;
  const laptopCameraError = managesLaptopCamera ? localLaptopCameraError : providedLaptopCameraError;

  React.useEffect(() => {
    if (!cameras.length) {
      setSelectedCamId(null);
      return;
    }

    if (!selectedCamId || !cameras.some((cam) => cam.id === selectedCamId)) {
      setSelectedCamId(cameras[0].id);
    }
  }, [cameras, selectedCamId]);

  const currentCamera = cameras.find((cam) => cam.id === selectedCamId) ?? cameras[0] ?? null;

  React.useEffect(() => {
    if (!hasLaptopCamera || !managesLaptopCamera) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      setLocalLaptopCameraError('This browser cannot access a camera. Use localhost or HTTPS and a supported browser.');
      return;
    }

    let stream: MediaStream | null = null;
    let active = true;

    const startCamera = async () => {
      try {
        const isScreenCaptureLabel = (label: string) =>
          /screen-capture-recorder|screen capture|display capture|desktop capture|window capture/i.test(label);

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'user' } },
          audio: false,
        });

        let videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack) {
          throw new Error('The selected video input did not provide a video track.');
        }

        if (isScreenCaptureLabel(videoTrack.label)) {
          const rejectedStream = stream;
          rejectedStream.getTracks().forEach((track) => track.stop());
          stream = null;

          const devices = await navigator.mediaDevices.enumerateDevices();
          const camera = devices.find(
            (device) =>
              device.kind === 'videoinput' &&
              device.deviceId !== videoTrack.getSettings().deviceId &&
              !isScreenCaptureLabel(device.label)
          );

          if (!camera) {
            throw new Error('No physical webcam is available. Screen-capture inputs are blocked; connect or enable your laptop camera and reload.');
          }

          stream = await navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: camera.deviceId } },
            audio: false,
          });
          videoTrack = stream.getVideoTracks()[0];
          if (!videoTrack || isScreenCaptureLabel(videoTrack.label)) {
            throw new Error('The browser did not provide a physical webcam feed.');
          }
        }

        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        setLocalLaptopCameraStream(stream);
        setLocalLaptopCameraError(null);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        setLocalLaptopCameraError(error instanceof Error ? error.message : 'Unable to access the laptop camera.');
      }
    };

    startCamera();

    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
      setLocalLaptopCameraStream(null);
    };
  }, [hasLaptopCamera, managesLaptopCamera]);

  React.useEffect(() => {
    const liveVideo = liveVideoRef.current;
    const fullscreenVideo = fullscreenVideoRef.current;
    const currentUsesLaptopCamera = currentCamera?.stream_url.startsWith('laptop://') ?? false;
    const fullscreenUsesLaptopCamera = fullscreenCam?.stream_url.startsWith('laptop://') ?? false;

    if (liveVideo) {
      liveVideo.srcObject = currentUsesLaptopCamera ? laptopCameraStream : null;
    }
    if (fullscreenVideo) {
      fullscreenVideo.srcObject = fullscreenUsesLaptopCamera ? laptopCameraStream : null;
    }
  }, [currentCamera?.stream_url, fullscreenCam?.stream_url, laptopCameraStream]);

  // Check if a camera currently has an unacknowledged critical threat
  const getActiveThreatForCamera = (cameraId: number) => {
    return recentIncidents.find(
      i => i.camera_id === cameraId && i.response_status === 'unacknowledged'
    );
  };

  const switchCamera = (direction: 'next' | 'prev') => {
    if (!cameras.length || !currentCamera) return;

    const currentIndex = cameras.findIndex((cam) => cam.id === currentCamera.id);
    const nextIndex = direction === 'next'
      ? (currentIndex + 1) % cameras.length
      : (currentIndex - 1 + cameras.length) % cameras.length;

    setSelectedCamId(cameras[nextIndex].id);
  };

  if (!currentCamera) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-400">
        No active camera streams available.
      </div>
    );
  }

  const activeThreat = getActiveThreatForCamera(currentCamera.id);
  const isOffline = currentCamera.status === 'offline';

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 bg-slate-900 border border-slate-800 p-3 rounded-xl text-xs md:flex-row md:items-center md:justify-between">
        <div className="flex items-center space-x-2">
          <Video className="w-4 h-4 text-blue-400" />
          <span className="font-semibold text-slate-200">Single Camera View</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => switchCamera('prev')}
            className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-white"
          >
            Previous
          </button>

          {cameras.map((cam) => (
            <button
              key={cam.id}
              onClick={() => setSelectedCamId(cam.id)}
              className={`px-2.5 py-1 rounded-md transition-all ${
                cam.id === currentCamera.id
                  ? 'bg-blue-600 text-white font-semibold'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              CAM-{cam.id}
            </button>
          ))}

          <button
            onClick={() => switchCamera('next')}
            className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-white"
          >
            Next
          </button>
        </div>
      </div>

      <div className="bg-slate-900 border rounded-xl overflow-hidden shadow-lg transition-all flex flex-col">
        <div className="bg-slate-900 border rounded-xl overflow-hidden shadow-lg transition-all flex flex-col">
          <div className="px-3 py-2.5 bg-slate-950 border-b border-slate-800/80 flex items-center justify-between text-xs">
            <div className="flex items-center space-x-2 truncate">
              <span className="font-mono text-slate-400 font-bold">CAM-{currentCamera.id}</span>
              <span className="text-slate-200 font-medium truncate" title={currentCamera.location}>
                {currentCamera.location}
              </span>
            </div>

            <div className="flex items-center space-x-2">
              <span className={`px-2 py-0.5 rounded-full font-semibold text-[10px] uppercase flex items-center space-x-1 ${
                currentCamera.status === 'active'
                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/50'
                  : currentCamera.status === 'warning'
                  ? 'bg-amber-950 text-amber-400 border border-amber-800/50'
                  : 'bg-slate-800 text-slate-400 border border-slate-700'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${currentCamera.status === 'active' ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'}`} />
                <span>{currentCamera.status}</span>
              </span>

              <button
                onClick={() => setFullscreenCam(currentCamera)}
                className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-slate-200"
                title="Fullscreen Stream"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative aspect-video bg-slate-950 flex items-center justify-center overflow-hidden group">
            {isOffline ? (
              <div className="flex flex-col items-center justify-center text-slate-500 p-4 text-center">
                <WifiOff className="w-8 h-8 mb-2 stroke-[1.5]" />
                <span className="text-xs font-semibold">RTSP Stream Offline</span>
                <span className="text-[10px] text-slate-600 mt-1">{currentCamera.stream_url}</span>
              </div>
            ) : (
              <>
                <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 flex items-center justify-center opacity-90">
                  <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:2rem_2rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)] opacity-30" />

                  {currentCamera.stream_url.startsWith('laptop://') ? (
                    <video
                      ref={liveVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover opacity-90"
                    />
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-400">
                      This camera needs a browser-compatible stream URL (HLS or WebRTC).
                    </div>
                  )}
                  {currentCamera.stream_url.startsWith('laptop://') && !laptopCameraStream && (
                    <div className="absolute inset-x-4 bottom-4 rounded-lg bg-slate-950/90 p-3 text-center text-xs text-amber-200">
                      {laptopCameraError || 'Waiting for laptop camera permission...'}
                    </div>
                  )}
                </div>

                {activeThreat && (
                  <div className="absolute inset-0 pointer-events-none p-6 flex flex-col justify-between">
                    <div className="border-2 border-red-500 bg-red-500/10 rounded p-2 animate-pulse flex flex-col justify-between h-3/4 w-3/4 mx-auto my-auto shadow-[0_0_20px_rgba(239,68,68,0.5)]">
                      <div className="bg-red-600 text-white font-mono text-[10px] font-bold px-1.5 py-0.5 rounded w-max flex items-center space-x-1">
                        <Crosshair className="w-3 h-3 animate-spin" />
                        <span>{activeThreat.incident_type.toUpperCase()} - CONF: 94.2%</span>
                      </div>
                      <div className="text-[10px] text-red-300 font-mono self-end">
                        YOLOv8 BBOX: [240, 180, 360, 290]
                      </div>
                    </div>
                  </div>
                )}

                <div className="absolute top-2 left-2 pointer-events-none flex items-center space-x-2">
                  <div className="bg-slate-950/80 backdrop-blur border border-slate-800 text-[10px] font-mono text-emerald-400 px-2 py-0.5 rounded flex items-center space-x-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                    <span>REC 29.8 FPS</span>
                  </div>
                </div>

                {activeThreat && (
                  <div className="absolute bottom-0 inset-x-0 bg-red-950/90 border-t border-red-800/80 p-2 text-xs text-red-200 flex items-center justify-between backdrop-blur">
                    <div className="flex items-center space-x-1.5 font-bold animate-pulse">
                      <ShieldAlert className="w-4 h-4 text-red-400" />
                      <span>{activeThreat.incident_type} Flagged</span>
                    </div>
                    <span className="text-[10px] text-red-300 font-mono">
                      {new Date(activeThreat.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="p-2.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs mt-auto">
            <span className="text-slate-400 font-mono text-[11px] truncate max-w-[140px]" title={currentCamera.stream_url}>
              {currentCamera.stream_url}
            </span>

            {onSimulateDetection && (
              <div className="flex items-center space-x-1.5">
              <button
                onClick={() => onSimulateDetection(currentCamera.id, 'Weapon Detected')}
                className="bg-red-950 hover:bg-red-900 border border-red-800/60 text-red-300 hover:text-white px-2 py-1 rounded text-[10px] font-medium transition-all flex items-center space-x-1"
                title="Trigger Security Weapon Detection Event"
              >
                <Sparkles className="w-3 h-3 text-red-400" />
                <span>Test Weapon</span>
              </button>

              <button
                onClick={() => onSimulateDetection(currentCamera.id, 'Fall/Collapse')}
                className="bg-amber-950 hover:bg-amber-900 border border-amber-800/60 text-amber-300 hover:text-white px-2 py-1 rounded text-[10px] font-medium transition-all flex items-center space-x-1"
                title="Trigger Security Fall Detection Event"
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>Test Fall</span>
              </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Fullscreen Modal View */}
      {fullscreenCam && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Video className="w-5 h-5 text-blue-400" />
                <span className="font-bold text-slate-100">CAM-{fullscreenCam.id}: {fullscreenCam.location}</span>
              </div>
              <button
                onClick={() => setFullscreenCam(null)}
                className="text-slate-400 hover:text-white px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold"
              >
                Close Stream
              </button>
            </div>
            <div className="aspect-video bg-black relative flex items-center justify-center">
              {fullscreenCam.stream_url.startsWith('laptop://') ? (
                <video
                  ref={fullscreenVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="p-6 text-center text-sm text-slate-400">
                  This camera needs a browser-compatible stream URL (HLS or WebRTC).
                </div>
              )}
              {fullscreenCam.stream_url.startsWith('laptop://') && !laptopCameraStream && (
                <div className="absolute inset-x-4 bottom-4 rounded-lg bg-slate-950/90 p-3 text-center text-xs text-amber-200">
                  {laptopCameraError || 'Waiting for laptop camera permission...'}
                </div>
              )}
              <div className="absolute top-4 left-4 bg-slate-950/80 border border-slate-800 text-emerald-400 px-3 py-1 rounded-full text-xs font-mono">
                LIVE: {fullscreenCam.stream_url} | laptop camera
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
