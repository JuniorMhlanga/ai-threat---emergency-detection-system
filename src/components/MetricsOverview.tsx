import React from 'react';
import { 
  ShieldAlert, 
  Bell, 
  Video, 
  Clock, 
  CheckCircle2, 
  AlertTriangle,
  Zap,
  TrendingUp
} from 'lucide-react';
import { DashboardSummary } from '../types';

interface MetricsOverviewProps {
  summary: DashboardSummary | null;
  onFilterSeverity?: (severity: string) => void;
}

export const MetricsOverview: React.FC<MetricsOverviewProps> = ({ summary, onFilterSeverity }) => {
  if (!summary) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      
      {/* 1. Total Incidents */}
      <button
        type="button"
        disabled={!onFilterSeverity}
        onClick={() => onFilterSeverity?.('ALL')}
        className={`w-full text-left bg-slate-900/90 border border-slate-800 rounded-xl p-4 shadow-sm transition-all group ${
          onFilterSeverity ? 'cursor-pointer hover:border-slate-700' : ''
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Total Flagged Incidents</span>
          <div className="p-2 bg-red-950/60 border border-red-800/40 rounded-lg text-red-400 group-hover:scale-105 transition-transform">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>
        <div className="mt-3 flex items-baseline space-x-2">
          <span className="text-2xl font-bold text-slate-100">{summary.total_incidents}</span>
          {summary.unacknowledged_incidents > 0 && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-red-950 text-red-400 border border-red-800/60">
              {summary.unacknowledged_incidents} Unacknowledged
            </span>
          )}
        </div>
        <div className="mt-2 text-xs text-slate-500 flex items-center space-x-1">
          <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          <span>Real-time YOLOv8 & PoseNet logging</span>
        </div>
      </button>

      {/* 2. Active Multi-Channel Alerts */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Active Alerts Triggered</span>
          <div className="p-2 bg-amber-950/60 border border-amber-800/40 rounded-lg text-amber-400">
            <Bell className="w-5 h-5 animate-bounce" />
          </div>
        </div>
        <div className="mt-3 flex items-baseline space-x-2">
          <span className="text-2xl font-bold text-slate-100">{summary.active_alerts}</span>
          <span className="text-xs text-amber-400/90 font-medium">SMS / WhatsApp</span>
        </div>
        <div className="mt-2 text-xs text-slate-500 flex items-center space-x-1">
          <Zap className="w-3.5 h-3.5 text-amber-400" />
          <span>Twilio delivery status</span>
        </div>
      </div>

      {/* 3. System Stream Health & Cameras */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">System Health & RTSP Streams</span>
          <div className="p-2 bg-emerald-950/60 border border-emerald-800/40 rounded-lg text-emerald-400">
            <Video className="w-5 h-5" />
          </div>
        </div>
        <div className="mt-3 flex items-baseline space-x-2">
          <span className="text-2xl font-bold text-emerald-400">{summary.system_health_pct}%</span>
          <span className="text-xs text-slate-400">
            ({summary.active_cameras_count}/{summary.total_cameras_count} Streams Active)
          </span>
        </div>
        <div className="mt-2 text-xs text-slate-500 flex items-center space-x-1">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>OpenCV RTSP frame buffer ok</span>
        </div>
      </div>

      {/* 4. Avg Response Rate */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Avg Security Response Time</span>
          <div className="p-2 bg-blue-950/60 border border-blue-800/40 rounded-lg text-blue-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>
        <div className="mt-3 flex items-baseline space-x-2">
          <span className="text-2xl font-bold text-slate-100">{summary.avg_response_time_minutes} min</span>
          <span className="text-xs text-emerald-400 font-medium">-18% vs benchmark</span>
        </div>
        <div className="mt-2 text-xs text-slate-500 flex items-center space-x-1">
          <AlertTriangle className="w-3.5 h-3.5 text-blue-400" />
          <span>Guard dispatch efficiency rate</span>
        </div>
      </div>

    </div>
  );
};
