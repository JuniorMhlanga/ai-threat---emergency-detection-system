import React, { useEffect, useRef, useState } from 'react';
import { 
  Bell, 
  ShieldAlert, 
  Check, 
  ChevronRight, 
  Volume2, 
  VolumeX, 
  Clock, 
  MapPin, 
  Sparkles,
  ExternalLink
} from 'lucide-react';
import { Incident } from '../types';

interface LiveAlertsPanelProps {
  incidents: Incident[];
  onAcknowledge?: (incidentId: number) => void;
  onSelectIncident: (incident: Incident) => void;
  onClearAlerts?: () => void;
}

export const LiveAlertsPanel: React.FC<LiveAlertsPanelProps> = ({
  incidents,
  onAcknowledge,
  onSelectIncident,
  onClearAlerts
}) => {
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const previousPendingIdsRef = useRef<Set<number>>(new Set());

  const pendingIncidents = incidents.filter(i => i.response_status === 'unacknowledged');

  useEffect(() => {
    const pendingIds = new Set(pendingIncidents.map((incident) => incident.id));
    const hasNewPendingIncident = [...pendingIds].some((id) => !previousPendingIdsRef.current.has(id));
    previousPendingIdsRef.current = pendingIds;

    const context = audioContextRef.current;
    if (!audioEnabled || !hasNewPendingIncident || !context || context.state !== 'running') return;

    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.08;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.18);
  }, [audioEnabled, incidents]);

  useEffect(() => () => {
    void audioContextRef.current?.close();
    audioContextRef.current = null;
  }, []);

  const toggleAlertAudio = async () => {
    if (audioEnabled) {
      setAudioEnabled(false);
      return;
    }

    try {
      const context = audioContextRef.current ?? new AudioContext();
      audioContextRef.current = context;
      await context.resume();
      setAudioError(null);
      setAudioEnabled(true);
    } catch (error) {
      console.error('Could not enable alert audio:', error);
      setAudioError('Alert sound is unavailable in this browser.');
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg flex flex-col h-full">
      
      {/* Header */}
      <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <div className="relative">
            <Bell className="w-5 h-5 text-amber-400" />
            {pendingIncidents.length > 0 && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
            )}
          </div>
          <span className="font-bold text-sm text-slate-100">Live Threat Stream</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-950 text-red-400 border border-red-800/60">
            {pendingIncidents.length} Pending
          </span>
        </div>

        <div className="flex items-center gap-2">
          {onClearAlerts && (
            <button
              onClick={onClearAlerts}
              className="px-2 py-1 rounded-md border border-slate-700 bg-slate-800 text-[10px] font-semibold uppercase tracking-wide text-slate-200 hover:border-slate-600 hover:text-white"
            >
              Clear alerts
            </button>
          )}

          <button
            type="button"
            onClick={() => void toggleAlertAudio()}
            className={`p-1.5 rounded-lg border transition-all ${
              audioEnabled 
                ? 'bg-amber-950/60 text-amber-400 border-amber-800/60' 
                : 'bg-slate-800 text-slate-500 border-slate-700'
            }`}
            title={audioEnabled ? 'Mute Alert Sound' : 'Enable Alert Chime'}
          >
            {audioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </div>
      {audioError && <p role="status" className="border-b border-slate-800 px-4 py-2 text-[10px] text-amber-300">{audioError}</p>}

      {/* Incident List */}
      <div className="p-3 space-y-3 overflow-y-auto max-h-[500px] flex-1">
        {incidents.length === 0 ? (
          <div className="text-center py-10 text-slate-500 text-xs">
            <Check className="w-8 h-8 mx-auto mb-2 text-emerald-500/60" />
            <span>No active threat alerts in queue.</span>
          </div>
        ) : (
          incidents.slice(0, 10).map((inc) => {
            const isUnack = inc.response_status === 'unacknowledged';
            const isCritical = inc.severity === 'CRITICAL';

            return (
              <div
                key={inc.id}
                className={`p-3 rounded-xl border transition-all text-xs flex flex-col space-y-2 ${
                  isUnack && isCritical
                    ? 'bg-red-950/40 border-red-800/80 shadow-[0_0_15px_rgba(239,68,68,0.15)]'
                    : isUnack
                    ? 'bg-amber-950/30 border-amber-800/60'
                    : 'bg-slate-950/60 border-slate-800 opacity-80 hover:opacity-100'
                }`}
              >
                {/* Title & Badge */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      inc.severity === 'CRITICAL' 
                        ? 'bg-red-600 text-white' 
                        : inc.severity === 'HIGH'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}>
                      {inc.severity}
                    </span>
                    <span className="font-bold text-slate-100">{inc.incident_type}</span>
                  </div>

                  <span className="text-[10px] text-slate-500 font-mono flex items-center space-x-1">
                    <Clock className="w-3 h-3 text-slate-600" />
                    <span>{new Date(inc.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </span>
                </div>

                {/* Location & Details */}
                <div className="flex items-center text-slate-400 space-x-1.5 text-[11px]">
                  <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{inc.camera_location || `Camera #${inc.camera_id}`}</span>
                </div>

                {/* Footer Buttons */}
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between">
                  <button
                    onClick={() => onSelectIncident(inc)}
                    className="text-blue-400 hover:text-blue-300 font-medium text-[11px] flex items-center space-x-1"
                  >
                    <span>View Evidence</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  {isUnack && onAcknowledge ? (
                    <button
                      type="button"
                      onClick={() => onAcknowledge(inc.id)}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] px-2.5 py-1 rounded-md shadow flex items-center space-x-1 transition-all"
                    >
                      <Check className="w-3 h-3" />
                      <span>Acknowledge</span>
                    </button>
                  ) : !isUnack ? (
                    <span className="text-[10px] text-emerald-400 font-semibold flex items-center space-x-1">
                      <Check className="w-3 h-3" />
                      <span>Acked by {inc.acknowledged_by || 'Officer'}</span>
                    </span>
                  ) : null}
                </div>

              </div>
            );
          })
        )}
      </div>

    </div>
  );
};
