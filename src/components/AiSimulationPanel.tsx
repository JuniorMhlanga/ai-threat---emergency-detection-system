import React, { useState } from 'react';
import { 
  Sparkles, 
  Upload, 
  Play, 
  AlertTriangle, 
  CheckCircle2, 
  FileText, 
  ShieldAlert, 
  Cpu, 
  Crosshair,
  Loader2
} from 'lucide-react';
import { Camera } from '../types';

interface AiSimulationPanelProps {
  accessToken: string;
  cameras: Camera[];
  onTriggerWebhook: (
    cameraId: number,
    incidentType: 'Weapon Detected' | 'Fall/Collapse',
    confidence: number,
    evidenceImage?: string,
    analysisMetadata?: Record<string, unknown>,
  ) => Promise<void>;
}

const MAX_UPLOAD_SIZE_BYTES = 14 * 1024 * 1024;
const MAX_EVIDENCE_FRAME_DIMENSION = 1920;

const captureVideoEvidence = (videoDataUrl: string): Promise<string> => new Promise((resolve, reject) => {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  let settled = false;
  let targetTime: number | null = null;
  const finish = (error?: Error, evidenceImage?: string) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeoutId);
    video.removeEventListener('loadedmetadata', onLoadedMetadata);
    video.removeEventListener('loadeddata', captureFrame);
    video.removeEventListener('seeked', captureFrame);
    video.removeEventListener('error', onVideoError);
    video.removeAttribute('src');
    video.load();

    if (error) reject(error);
    else if (evidenceImage) resolve(evidenceImage);
    else reject(new Error('Could not capture an evidence frame from the uploaded video.'));
  };

  const captureFrame = () => {
    if (targetTime === null || Math.abs(video.currentTime - targetTime) > 0.05) return;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return;

    try {
      const scale = Math.min(1, MAX_EVIDENCE_FRAME_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext('2d');
      if (!context) {
        finish(new Error('Could not prepare the uploaded video frame for evidence.'));
        return;
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      finish(undefined, canvas.toDataURL('image/jpeg', 0.85));
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Could not capture an evidence frame from the uploaded video.'));
    }
  };

  const onLoadedMetadata = () => {
    targetTime = Number.isFinite(video.duration) && video.duration > 0
      ? Math.min(video.duration / 2, Math.max(video.duration - 0.05, 0))
      : 0;

    try {
      video.currentTime = targetTime;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(video.currentTime - targetTime) <= 0.05) {
        captureFrame();
      }
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Could not seek to an evidence frame in the uploaded video.'));
    }
  };
  const onVideoError = () => finish(new Error('The uploaded video could not be decoded to capture evidence.'));
  const timeoutId = window.setTimeout(
    () => finish(new Error('Timed out while capturing an evidence frame from the uploaded video.')),
    15000,
  );

  video.addEventListener('loadedmetadata', onLoadedMetadata);
  video.addEventListener('loadeddata', captureFrame);
  video.addEventListener('seeked', captureFrame);
  video.addEventListener('error', onVideoError);
  video.src = videoDataUrl;
  video.load();
});

export const AiSimulationPanel: React.FC<AiSimulationPanelProps> = ({ accessToken, cameras, onTriggerWebhook }) => {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState<any>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [incidentSaveError, setIncidentSaveError] = useState<string | null>(null);
  const [selectedCameraId, setSelectedCameraId] = useState(cameras[0]?.id ?? 0);
  const [customPrompt, setCustomPrompt] = useState('');

  React.useEffect(() => {
    if (cameras.length === 0) {
      setSelectedCameraId(0);
    } else if (!cameras.some((camera) => camera.id === selectedCameraId)) {
      setSelectedCameraId(cameras[0].id);
    }
  }, [cameras, selectedCameraId]);

  // Handle file drop or selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    const isVideo = ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);

    if (!isImage && !isVideo) {
      setSelectedImage(null);
      setSelectedVideo(null);
      setAiResult(null);
      setUploadError('Choose a JPEG, PNG, or WebP image, or an MP4, WebM, or MOV video.');
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      setSelectedImage(null);
      setSelectedVideo(null);
      setAiResult(null);
      setUploadError('The file is too large. Choose a file smaller than 14 MB for inline AI analysis.');
      return;
    }

    setSelectedImage(null);
    setSelectedVideo(null);
    setAiResult(null);
    setUploadError(null);
    setIncidentSaveError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setUploadError('The selected file could not be read.');
        return;
      }
      const result = reader.result;
      if (isImage) {
        setSelectedImage(result);
        setSelectedVideo(null);
      } else {
        setSelectedVideo(result);
        setSelectedImage(null);
      }
      setAiResult(null);
    };
    reader.onerror = () => setUploadError('The selected file could not be read.');
    reader.readAsDataURL(file);
  };

  // Run a security review against the uploaded frame or video
  const runSecurityReviewAnalysis = async () => {
    if ((!selectedImage && !selectedVideo) || !selectedCameraId) return;

    setAnalyzing(true);
    setIncidentSaveError(null);
    try {
      const payload: { camera_id: number; prompt?: string; image?: string; video?: string; content_type?: 'video' } = {
        camera_id: selectedCameraId,
        prompt: customPrompt.trim() || undefined
      };

      if (selectedImage) {
        payload.image = selectedImage;
      } else if (selectedVideo) {
        payload.video = selectedVideo;
        payload.content_type = 'video';
      }

      const response = await fetch('/api/ai/analyze-frame', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Security review failed.');
      }
      setAiResult(data);

      if (data.threat_detected && ['Weapon Detected', 'Fall/Collapse'].includes(data.incident_type)) {
        try {
          const evidenceImage = selectedImage || (selectedVideo ? await captureVideoEvidence(selectedVideo) : undefined);
          if (!evidenceImage) {
            throw new Error('The review found a threat, but no evidence image was available. Please retry with a supported image or video.');
          }

          await onTriggerWebhook(selectedCameraId, data.incident_type, data.confidence_score, evidenceImage, {
            source: selectedImage ? 'review_lab_image' : 'review_lab_video',
            bounding_boxes: Array.isArray(data.bounding_boxes) ? data.bounding_boxes : [],
            frames_analyzed: data.frames_analyzed,
          });
        } catch (error) {
          setIncidentSaveError(error instanceof Error ? error.message : 'The detection was analyzed but could not be saved as an incident.');
        }
      }
    } catch (err) {
      console.error("Security review failed:", err);
      setAiResult({ error: err instanceof Error ? err.message : 'Analysis failed. Please try again.' });
    } finally {
      setAnalyzing(false);
    }
  };

  const triggerSimulation = async (cameraId: number, incidentType: 'Weapon Detected' | 'Fall/Collapse', confidence: number) => {
    setIncidentSaveError(null);
    try {
      await onTriggerWebhook(cameraId, incidentType, confidence);
    } catch (error) {
      setIncidentSaveError(error instanceof Error ? error.message : 'The test detection could not be saved as an incident.');
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-purple-950/80 via-slate-900 to-slate-900 border border-purple-800/40 p-5 rounded-2xl shadow-xl flex items-center justify-between">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <Sparkles className="w-5 h-5 text-purple-400 animate-pulse" />
            <h2 className="text-lg font-bold text-slate-100">Security Review Lab</h2>
          </div>
          <p className="text-xs text-slate-400">
            Upload footage or frame snapshots to review event confidence, assess risk indicators, and validate response workflows before escalation.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Left Column: Image/Video Frame Upload & Analysis Trigger */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-200 flex items-center space-x-2">
            <Upload className="w-4 h-4 text-blue-400" />
            <span>Upload Test Footage or Frame Snapshot</span>
          </h3>

          {/* Upload Area */}
          <div className="border-2 border-dashed border-slate-800 hover:border-slate-700 rounded-xl p-6 text-center bg-slate-950/50 flex flex-col items-center justify-center space-y-3 cursor-pointer relative">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={handleFileChange}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
            
            {selectedImage ? (
              <div className="aspect-video w-full max-h-56 overflow-hidden rounded-lg relative">
                <img src={selectedImage} alt="Uploaded Frame" className="w-full h-full object-cover" />
                <div className="absolute top-2 right-2 bg-slate-950/80 text-emerald-400 text-[10px] font-mono px-2 py-0.5 rounded">
                  Image Loaded
                </div>
              </div>
            ) : selectedVideo ? (
              <div className="aspect-video w-full max-h-56 overflow-hidden rounded-lg relative bg-slate-950">
                <video src={selectedVideo} controls className="w-full h-full object-cover" />
                <div className="absolute top-2 right-2 bg-slate-950/80 text-blue-400 text-[10px] font-mono px-2 py-0.5 rounded">
                  Video Loaded
                </div>
              </div>
            ) : (
              <>
                <div className="p-3 bg-slate-900 rounded-full text-slate-400 border border-slate-800">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs font-semibold text-slate-200 block">Click or Drag File</span>
                  <span className="text-[10px] text-slate-500">JPEG, PNG, WebP, MP4, WebM, or MOV · Max 14 MB</span>
                </div>
              </>
            )}
          </div>
          {uploadError && (
            <div role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-2 text-xs text-red-300">
              {uploadError}
            </div>
          )}

          {/* Target Camera Selection */}
          <div className="flex items-center space-x-3">
            <label className="text-xs text-slate-400 font-medium">Assign Camera:</label>
            <select
              disabled={cameras.length === 0}
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(parseInt(e.target.value, 10))}
              className="bg-slate-950 border border-slate-800 text-xs text-slate-200 rounded-lg px-3 py-1.5 focus:outline-none"
            >
              {cameras.map((camera) => (
                <option key={camera.id} value={camera.id}>
                  Camera {camera.id}: {camera.location}
                </option>
              ))}
            </select>
            {cameras.length === 0 && <span className="text-[10px] text-amber-300">No configured cameras are available.</span>}
          </div>

          {/* Run Security Review Button */}
          <button
            onClick={runSecurityReviewAnalysis}
            disabled={(!selectedImage && !selectedVideo) || analyzing || !selectedCameraId}
            className={`w-full py-2.5 rounded-xl text-xs font-bold flex items-center justify-center space-x-2 transition-all shadow-lg ${
              (!selectedImage && !selectedVideo) || analyzing || !selectedCameraId
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                : 'bg-purple-600 hover:bg-purple-500 text-white shadow-purple-900/30'
            }`}
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-purple-300" />
                <span>Running security review assessment...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Run Security Review</span>
              </>
            )}
          </button>
        </div>

        {/* Right Column: AI Analysis Results Output */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-200 flex items-center space-x-2">
            <Cpu className="w-4 h-4 text-purple-400" />
            <span>Threat Review Results</span>
          </h3>

          {aiResult?.error ? (
            <div className="py-8 px-4 text-center">
              <div className="bg-red-950/50 border border-red-800 rounded-lg p-4">
                <span className="text-red-200 text-xs">{aiResult.error}</span>
              </div>
            </div>
          ) : aiResult ? (
            <div className="space-y-4 text-xs">
              
              {/* Verdict Header */}
              <div className={`p-4 rounded-xl border flex items-start space-x-3 ${
                aiResult.threat_detected
                  ? 'bg-red-950/50 border-red-800 text-red-200'
                  : 'bg-emerald-950/50 border-emerald-800 text-emerald-200'
              }`}>
                {aiResult.threat_detected ? (
                  <ShieldAlert className="w-6 h-6 text-red-400 shrink-0 mt-0.5 animate-pulse" />
                ) : (
                  <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-bold text-sm">
                    {aiResult.threat_detected ? `THREAT DETECTED: ${aiResult.incident_type}` : 'NO THREAT DETECTED'}
                  </div>
                  <p className="mt-1 text-slate-300 text-[11px] leading-relaxed">
                    {aiResult.analysis_summary}
                  </p>
                </div>
              </div>

              {/* Confidence & Severity */}
              <div className="grid grid-cols-2 gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div>
                  <span className="block text-[10px] text-slate-500 uppercase">Confidence Score</span>
                  <span className="text-sm font-mono font-bold text-emerald-400">
                    {((aiResult.confidence_score || 0.94) * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500 uppercase">Severity Level</span>
                  <span className={`text-xs font-bold uppercase ${
                    aiResult.severity === 'CRITICAL' ? 'text-red-400' : 'text-amber-400'
                  }`}>
                    {aiResult.severity || 'MEDIUM'}
                  </span>
                </div>
              </div>

              {/* Recommended Action Items */}
              {aiResult.recommended_actions && (
                <div className="space-y-1.5">
                  <span className="font-bold text-slate-300">Recommended Dispatch Protocols:</span>
                  <ul className="space-y-1 pl-4 list-disc text-slate-400 text-[11px]">
                    {aiResult.recommended_actions.map((act: string, idx: number) => (
                      <li key={idx}>{act}</li>
                    ))}
                  </ul>
                </div>
              )}

            </div>
          ) : (
            <div className="py-16 text-center text-slate-500 text-xs">
              <Crosshair className="w-8 h-8 mx-auto mb-2 text-slate-600" />
              <span>Upload an image or video and run a review to assess the detected security event.</span>
            </div>
          )}
          {incidentSaveError && (
            <div role="alert" className="rounded-lg border border-amber-800 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
              {incidentSaveError}
            </div>
          )}

        </div>

      </div>

      {/* Manual Webhook Pipeline Testing Cards */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-200">Incident Simulation Controls</h3>
        <p className="text-xs text-slate-400">
          Use the controls below to test response workflows and verify event logging, escalation, and live status updates.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            disabled={!selectedCameraId}
            onClick={() => void triggerSimulation(selectedCameraId, 'Weapon Detected', 0.945)}
            className="p-3 bg-red-950/60 hover:bg-red-900/80 border border-red-800/80 rounded-xl text-left transition-all group disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="flex items-center justify-between text-xs font-bold text-red-300">
              <span>Trigger simulated weapon webhook (Cam {selectedCameraId || '—'})</span>
              <Sparkles className="w-4 h-4 text-red-400 group-hover:scale-110 transition-transform" />
            </div>
            <p className="text-[10px] text-red-400/80 mt-1">Creates a simulated weapon event with 94.5% confidence. This is not a model prediction.</p>
          </button>

          <button
            type="button"
            disabled={!selectedCameraId}
            onClick={() => void triggerSimulation(selectedCameraId, 'Fall/Collapse', 0.882)}
            className="p-3 bg-amber-950/60 hover:bg-amber-900/80 border border-amber-800/80 rounded-xl text-left transition-all group disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="flex items-center justify-between text-xs font-bold text-amber-300">
              <span>Trigger simulated fall webhook (Cam {selectedCameraId || '—'})</span>
              <Sparkles className="w-4 h-4 text-amber-400 group-hover:scale-110 transition-transform" />
            </div>
            <p className="text-[10px] text-amber-400/80 mt-1">Creates a simulated fall event with 88.2% confidence. This is not a model prediction.</p>
          </button>
        </div>
      </div>

    </div>
  );
};
