import React, { useEffect, useState } from 'react';
import { 
  X, 
  ShieldAlert, 
  Check, 
  Crosshair, 
  Radio, 
  AlertCircle, 
  Clock, 
  MapPin, 
  Cpu, 
  FileCheck,
  Building,
  UserCheck
} from 'lucide-react';
import { Incident, IncidentTimelineEvent, ResponderType } from '../types';

interface IncidentModalProps {
  incident: Incident | null;
  onClose: () => void;
  onAcknowledge: (id: number) => void;
  onResolve: (id: number, note: string, isFalseAlarm: boolean) => void;
  onDispatch: (incidentId: number, responderType: ResponderType, notes: string) => Promise<boolean>;
  canAcknowledge: boolean;
  canResolve: boolean;
  canDispatch: boolean;
  canFlagFalseAlarm: boolean;
  canReferBack: boolean;
  onFlagFalseAlarm: (id: number, note?: string) => void;
  onReferBack: (id: number, note?: string) => void;
  timeline: IncidentTimelineEvent[];
  timelineLoading: boolean;
  timelineError?: string | null;
  actionError?: string | null;
}

export const IncidentModal: React.FC<IncidentModalProps> = ({
  incident,
  onClose,
  onAcknowledge,
  onResolve,
  onDispatch,
  canAcknowledge,
  canResolve,
  canDispatch,
  canFlagFalseAlarm,
  canReferBack,
  onFlagFalseAlarm,
  onReferBack,
  timeline,
  timelineLoading,
  timelineError,
  actionError
}) => {
  const [resolutionNote, setResolutionNote] = useState('');
  const [dispatchSuccess, setDispatchSuccess] = useState(false);
  const [responderType, setResponderType] = useState<ResponderType>('Police');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [referralNote, setReferralNote] = useState('');

  useEffect(() => {
    if (!incident) return;
    setResponderType(incident.incident_type === 'Fall/Collapse' ? 'Ambulance' : 'Police');
    setDispatchNotes('');
    setDispatchSuccess(false);
  }, [incident?.id, incident?.incident_type]);

  if (!incident) return null;

  const detection = incident.detection;
  const isUnack = incident.response_status === 'unacknowledged';
  const isClosed = incident.response_status === 'resolved' || incident.response_status === 'false_alarm';
  const hasOpenDispatch = Boolean(
    incident.dispatch_status && !['completed', 'cancelled'].includes(incident.dispatch_status),
  );
  const canRequestDispatch = canDispatch
    && !isClosed
    && ['acknowledged', 'pending'].includes(incident.response_status)
    && !hasOpenDispatch;

  const handleDispatchGuard = async () => {
    if (await onDispatch(incident.id, responderType, dispatchNotes)) {
      setDispatchSuccess(true);
      setTimeout(() => setDispatchSuccess(false), 4000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl my-8">
        
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className={`p-2 rounded-xl border ${
              incident.severity === 'CRITICAL'
                ? 'bg-red-950/80 text-red-400 border-red-800/80'
                : 'bg-amber-950/80 text-amber-400 border-amber-800/80'
            }`}>
              <ShieldAlert className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-base font-bold text-slate-100">
                  Incident #{incident.id}: {incident.incident_type}
                </h3>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  incident.severity === 'CRITICAL' ? 'bg-red-600 text-white' : 'bg-amber-600 text-white'
                }`}>
                  {incident.severity}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Logged at {new Date(incident.timestamp).toLocaleString()}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6">
          
          {/* Dispatch Banner Alert */}
          {dispatchSuccess && (
            <div className="p-3 bg-emerald-950/90 border border-emerald-800 text-emerald-300 rounded-xl text-xs flex items-center space-x-2 animate-bounce">
              <UserCheck className="w-5 h-5 text-emerald-400" />
              <span>{responderType} request queued for dispatcher follow-up. No external agency has been contacted.</span>
            </div>
          )}

          {/* Evidence Frame View */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Image Preview Box */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-300 flex items-center space-x-1">
                <Crosshair className="w-4 h-4 text-red-400" />
                <span>Captured Security Frame Evidence</span>
              </span>
              <div className="aspect-video bg-black rounded-xl overflow-hidden border border-slate-800 relative group">
                {detection?.evidence_image_path ? (
                  <img
                    src={detection.evidence_image_path}
                    alt="Evidence Frame"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
                    No evidence image was captured for this incident.
                  </div>
                )}
                
                {/* Visual Bounding Box Overlay */}
                {detection?.metadata.bbox?.length === 4 && (
                  <div className="absolute inset-4 border-2 border-red-500 bg-red-500/10 rounded pointer-events-none flex flex-col justify-between p-2">
                    <span className="bg-red-600 text-white text-[9px] font-mono font-bold px-1 rounded w-max">
                      {detection.model_name} - CONF: {(detection.confidence_score * 100).toFixed(1)}%
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* AI Model & Metadata Details */}
            <div className="space-y-4">
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3 text-xs">
                <h4 className="font-bold text-slate-200 border-b border-slate-800 pb-2 flex items-center space-x-1.5">
                  <Cpu className="w-4 h-4 text-purple-400" />
                  <span>Detection Metadata</span>
                </h4>

                <div className="grid grid-cols-2 gap-2 text-slate-400">
                  <div>
                    <span className="block text-[10px] text-slate-500 uppercase">Model Engine</span>
                    <span className="font-mono text-slate-200 font-semibold">{detection?.model_name || 'YOLOv8x-Weapon'}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 uppercase">Confidence Score</span>
                    <span className="font-mono text-emerald-400 font-bold">
                      {((detection?.confidence_score || 0.94) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 uppercase">Camera Source</span>
                    <span className="text-slate-200">{incident.camera_location || `CAM-${incident.camera_id}`}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 uppercase">Response Status</span>
                    <span className="font-bold uppercase text-amber-400">{incident.response_status.replace('_', ' ')}</span>
                  </div>
                </div>

                {/* Raw BBOX / Metadata JSON */}
                <div className="mt-2">
                  <span className="block text-[10px] text-slate-500 uppercase mb-1">Raw Payload JSON</span>
                  <pre className="bg-slate-900 p-2 rounded text-[10px] font-mono text-slate-300 overflow-x-auto border border-slate-800">
                    {JSON.stringify(detection?.metadata || { bbox: [240, 180, 360, 290], fps: 29.8 }, null, 2)}
                  </pre>
                </div>
              </div>
            </div>

          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <h4 className="text-xs font-bold uppercase tracking-[0.2em] text-slate-300">Incident timeline</h4>
            {timelineLoading ? (
              <p className="mt-3 text-xs text-slate-400">Loading incident history...</p>
            ) : timelineError ? (
              <p role="alert" className="mt-3 text-xs text-red-300">{timelineError}</p>
            ) : timeline.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No timeline events are available for this incident.</p>
            ) : (
              <ol className="mt-3 space-y-3">
                {timeline.map((event) => (
                  <li key={`${event.id}-${event.timestamp}`} className="border-l-2 border-slate-700 pl-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-sky-300">
                        {event.action.replace(/_/g, ' ')}
                      </span>
                      <time className="text-[10px] font-mono text-slate-500">{new Date(event.timestamp).toLocaleString()}</time>
                    </div>
                    <p className="mt-1 text-xs text-slate-200">{event.details}</p>
                    <p className="mt-1 text-[10px] text-slate-500">Recorded by {event.username || 'System Engine'}</p>
                  </li>
                ))}
              </ol>
            )}
            {incident.dispatch_responder_type && incident.dispatch_status && (
              <div className="mt-4 rounded-lg border border-violet-800/60 bg-violet-950/30 p-3 text-xs text-violet-200">
                {incident.dispatch_responder_type} response status: {incident.dispatch_status.replace('_', ' ')}.
                {incident.dispatch_status === 'dispatched' && ' Case remains pending for administrator review.'}
              </div>
            )}
            </div>

          {/* Action Area */}
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <h4 className="text-xs font-bold text-slate-300">Incident actions</h4>
            
            <div className="flex flex-wrap gap-2">
              {canAcknowledge && isUnack && (
                <button
                  type="button"
                  onClick={() => onAcknowledge(incident.id)}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow flex items-center space-x-1.5 transition-all"
                >
                  <Check className="w-4 h-4" />
                  <span>Acknowledge Incident</span>
                </button>
              )}

              {canRequestDispatch && (
                <div className="flex w-full flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-[10px] text-slate-400">
                    Responder
                    <select
                      value={responderType}
                      onChange={(event) => setResponderType(event.target.value as ResponderType)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                    >
                      <option value="Police">Police</option>
                      <option value="Ambulance">Ambulance</option>
                    </select>
                  </label>
                  <label className="flex min-w-48 flex-1 flex-col gap-1 text-[10px] text-slate-400">
                    Dispatch note (optional)
                    <input
                      value={dispatchNotes}
                      onChange={(event) => setDispatchNotes(event.target.value.slice(0, 1000))}
                      maxLength={1000}
                      placeholder="Additional location or response details"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleDispatchGuard()}
                    className="bg-red-600 hover:bg-red-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow flex items-center space-x-1.5 transition-all"
                  >
                    <Radio className="w-4 h-4" />
                    <span>Assign {responderType}</span>
                  </button>
                </div>
              )}
              {canDispatch && isUnack && (
                <p className="w-full text-[10px] text-amber-300">Acknowledge this incident before submitting a responder request to the dispatcher.</p>
              )}
              {canDispatch && hasOpenDispatch && incident.dispatch_responder_type && incident.dispatch_status && (
                <p className="w-full text-[10px] text-slate-400">
                  {incident.dispatch_responder_type} request is {incident.dispatch_status.replace('_', ' ')} in the dispatcher queue.
                </p>
              )}

              {canFlagFalseAlarm && !isClosed && incident.response_status === 'acknowledged' && (
                <button
                  type="button"
                  onClick={() => onFlagFalseAlarm(incident.id)}
                  className="bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow flex items-center space-x-1.5 transition-all"
                >
                  <AlertCircle className="w-4 h-4" />
                  <span>Mark as False Alert (no responder)</span>
                </button>
              )}

              {canReferBack && !isClosed && incident.response_status === 'acknowledged' && (
                <div className="flex w-full flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-[10px] text-slate-400">
                    Referral note (optional)
                    <input
                      value={referralNote}
                      onChange={(event) => setReferralNote(event.target.value.slice(0, 500))}
                      maxLength={500}
                      placeholder="Why is this being returned to the dispatcher?"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => onReferBack(incident.id, referralNote || undefined)}
                    className="bg-slate-600 hover:bg-slate-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow flex items-center space-x-1.5 transition-all"
                  >
                    <MapPin className="w-4 h-4" />
                    <span>Refer back to dispatcher</span>
                  </button>
                </div>
              )}

              {canResolve && !isClosed && (
                <>
                  <button
                    type="button"
                    onClick={() => onResolve(incident.id, resolutionNote, false)}
                    className="bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow flex items-center space-x-1.5 transition-all"
                  >
                    <FileCheck className="w-4 h-4" />
                    <span>Mark Resolved</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onResolve(incident.id, 'Verified false trigger by operator', true)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs px-4 py-2.5 rounded-xl border border-slate-700 transition-all"
                  >
                    <span>Flag False Alarm</span>
                  </button>
                </>
              )}
            </div>
            {actionError && <p role="alert" className="text-xs text-red-300">{actionError}</p>}
            <p className="text-[10px] text-slate-500">Fall incidents default to Ambulance; weapons default to Police. Dispatcher status changes are recorded for review; this prototype does not contact external agencies.</p>
          </div>

        </div>

      </div>
    </div>
  );
};
