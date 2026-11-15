import React, { useState } from 'react';
import { 
  ShieldAlert, 
  Search, 
  Filter, 
  Eye, 
  Check, 
  Clock, 
  Camera as CameraIcon,
  ChevronDown
} from 'lucide-react';
import { Incident } from '../types';

interface IncidentTableProps {
  incidents: Incident[];
  onSelectIncident: (incident: Incident) => void;
  onAcknowledge?: (id: number) => void;
}

export const IncidentTable: React.FC<IncidentTableProps> = ({
  incidents,
  onSelectIncident,
  onAcknowledge
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filteredIncidents = incidents.filter((inc) => {
    const matchesSearch =
      inc.incident_type.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (inc.camera_location && inc.camera_location.toLowerCase().includes(searchTerm.toLowerCase())) ||
      inc.id.toString().includes(searchTerm);

    const matchesSeverity = severityFilter === 'ALL' || inc.severity === severityFilter;
    const matchesStatus = statusFilter === 'ALL' || inc.response_status === statusFilter;

    return matchesSearch && matchesSeverity && matchesStatus;
  });

  const activeFilters = searchTerm || severityFilter !== 'ALL' || statusFilter !== 'ALL';

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-4">
      <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by incident type, location, or ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center space-x-2 flex-wrap">
          <div className="relative">
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 pr-8 focus:outline-none focus:border-blue-500 appearance-none cursor-pointer"
            >
              <option value="ALL">All severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 pr-8 focus:outline-none focus:border-blue-500 appearance-none cursor-pointer"
            >
              <option value="ALL">All statuses</option>
              <option value="unacknowledged">Unacknowledged</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
              <option value="false_alarm">False alarm</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {activeFilters && (
            <button
              onClick={() => {
                setSearchTerm('');
                setSeverityFilter('ALL');
                setStatusFilter('ALL');
              }}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-[10px] font-medium uppercase tracking-wide text-slate-300 hover:border-slate-600 hover:text-white"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
              <th className="py-3 px-4">Incident ID</th>
              <th className="py-3 px-4">Incident type</th>
              <th className="py-3 px-4">Camera / zone</th>
              <th className="py-3 px-4">Severity</th>
              <th className="py-3 px-4">Confidence</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Logged</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filteredIncidents.length === 0 ? (
              <tr>
                <td colSpan={8} className="text-center py-12 text-slate-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <ShieldAlert className="w-6 h-6 text-slate-600" />
                    <div className="text-sm font-medium text-slate-300">No incidents match the current filters.</div>
                    <div className="text-xs text-slate-500">The live monitoring queue is clear or the selected filter is too narrow.</div>
                  </div>
                </td>
              </tr>
            ) : (
              filteredIncidents.map((inc) => {
                const det = inc.detection;
                const isUnack = inc.response_status === 'unacknowledged';

                return (
                  <tr key={inc.id} className={`hover:bg-slate-800/40 transition-colors ${isUnack ? 'bg-red-950/10' : ''}`}>
                    <td className="py-3 px-4 font-mono font-bold text-slate-400">#{inc.id}</td>

                    <td className="py-3 px-4 font-semibold text-slate-100 flex items-center space-x-2">
                      <ShieldAlert className={`w-4 h-4 ${inc.severity === 'CRITICAL' ? 'text-red-400' : 'text-amber-400'}`} />
                      <span>{inc.incident_type}</span>
                    </td>

                    <td className="py-3 px-4 text-slate-300">{inc.camera_location || `Camera #${inc.camera_id}`}</td>

                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        inc.severity === 'CRITICAL'
                          ? 'bg-red-950 text-red-400 border border-red-800/60'
                          : inc.severity === 'HIGH'
                          ? 'bg-amber-950 text-amber-400 border border-amber-800/60'
                          : 'bg-slate-800 text-slate-300'
                      }`}>
                        {inc.severity}
                      </span>
                    </td>

                    <td className="py-3 px-4 font-mono text-emerald-400 font-bold">
                      {det ? `${(det.confidence_score * 100).toFixed(1)}%` : '92.0%'}
                    </td>

                    <td className="py-3 px-4 text-[10px] font-bold">
                      <div className="flex flex-col items-start gap-1">
                        <span className={`px-2 py-0.5 rounded-full uppercase ${
                        inc.response_status === 'unacknowledged'
                          ? 'bg-red-950 text-red-400 border border-red-800'
                          : inc.response_status === 'acknowledged'
                          ? 'bg-amber-950 text-amber-400 border border-amber-800'
                          : inc.response_status === 'pending' || inc.response_status === 'in_progress'
                          ? 'bg-violet-950 text-violet-300 border border-violet-800'
                          : 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                      }`}>
                        {inc.response_status.replace('_', ' ')}
                        </span>
                        {inc.dispatch_responder_type && inc.dispatch_status && (
                          <span className="text-[9px] font-medium normal-case text-slate-400">
                            {inc.dispatch_responder_type} {inc.dispatch_status === 'dispatched' ? 'dispatched' : inc.dispatch_status.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-slate-400 font-mono text-[11px]">{new Date(inc.timestamp).toLocaleString()}</td>

                    <td className="py-3 px-4 text-right space-x-2">
                      {isUnack && onAcknowledge && (
                        <button
                          type="button"
                          onClick={() => onAcknowledge(inc.id)}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[10px] font-bold transition-all"
                        >
                          Acknowledge
                        </button>
                      )}

                      <button
                        onClick={() => onSelectIncident(inc)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] font-medium border border-slate-700 transition-all inline-flex items-center space-x-1"
                      >
                        <Eye className="w-3 h-3" />
                        <span>View evidence</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
