import React, { useState } from 'react';
import { FileText, Search, User, Clock, ShieldCheck } from 'lucide-react';
import { AuditLog } from '../types';

interface AuditLogViewProps {
  logs: AuditLog[];
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ logs }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('ALL');

  const filtered = logs.filter((log) => {
    const matchesSearch =
      log.action.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.details.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(log.incident_id ?? '').includes(searchTerm) ||
      (log.username && log.username.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesAction = actionFilter === 'ALL' || log.action === actionFilter;
    return matchesSearch && matchesAction;
  });

  const actionOptions = Array.from(new Set(logs.map((log) => log.action))).slice(0, 8);

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-4">
      <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center space-x-2">
          <FileText className="w-5 h-5 text-blue-400" />
          <h3 className="font-bold text-sm text-slate-100">Security audit trail</h3>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search log entries..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
            />
          </div>

          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-lg px-3 py-1.5 focus:outline-none"
          >
            <option value="ALL">All actions</option>
            {actionOptions.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
              <th className="py-3 px-4">Log ID</th>
              <th className="py-3 px-4">User</th>
              <th className="py-3 px-4">Incident</th>
              <th className="py-3 px-4">Action</th>
              <th className="py-3 px-4">Details</th>
              <th className="py-3 px-4">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-10 text-slate-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <FileText className="w-6 h-6 text-slate-600" />
                    <div className="text-sm font-medium text-slate-300">No audit records match the current search.</div>
                    <div className="text-xs text-slate-500">No system activity has been logged for the selected filter.</div>
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((log) => (
                <tr key={log.id} className="hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-4 font-mono font-bold text-slate-500">#{log.id}</td>

                  <td className="py-3 px-4 font-semibold text-slate-200 flex items-center space-x-1.5">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    <span>{log.username || 'System Engine'}</span>
                  </td>

                  <td className="py-3 px-4 font-mono text-slate-400">
                    {log.incident_id ? `#${log.incident_id}` : '-'}
                  </td>

                  <td className="py-3 px-4 font-mono font-bold text-blue-400">{log.action}</td>

                  <td className="py-3 px-4 text-slate-300 max-w-md truncate">{log.details}</td>

                  <td className="py-3 px-4 text-slate-400 font-mono text-[11px]">{new Date(log.timestamp).toLocaleString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
