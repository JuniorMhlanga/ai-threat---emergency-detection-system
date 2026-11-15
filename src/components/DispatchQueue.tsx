import React from 'react';
import { Ambulance, Check, Clock3, MapPin, ShieldAlert, Siren } from 'lucide-react';
import { DispatchRequest, DispatchStatus } from '../types';

interface DispatchQueueProps {
  requests: DispatchRequest[];
  canManage: boolean;
  onUpdateStatus: (id: number, status: DispatchStatus) => void;
}

const nextStatus: Partial<Record<DispatchStatus, DispatchStatus>> = {
  requested: 'dispatched',
  assigned: 'dispatched',
  dispatched: 'en_route',
  en_route: 'completed',
};

const nextStatusLabel: Partial<Record<DispatchStatus, string>> = {
  requested: 'Mark as dispatched',
  assigned: 'Mark as dispatched',
  dispatched: 'Mark en route',
  en_route: 'Complete response',
};

const statusClass: Record<DispatchStatus, string> = {
  requested: 'text-amber-300',
  assigned: 'text-sky-300',
  dispatched: 'text-emerald-300',
  en_route: 'text-orange-300',
  completed: 'text-emerald-300',
  cancelled: 'text-slate-400',
};

export const DispatchQueue: React.FC<DispatchQueueProps> = ({ requests, canManage, onUpdateStatus }) => (
  <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4" aria-label="Responder dispatch queue">
    <div className="flex items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-bold text-slate-200">Responder dispatch queue</h3>
        <p className="mt-1 text-[11px] text-slate-400">Requests are shared with dispatchers and stored for follow-up.</p>
      </div>
      <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-300">
        {requests.filter((request) => !['completed', 'cancelled'].includes(request.status)).length} active
      </span>
    </div>

    {requests.length === 0 ? (
      <p className="mt-4 rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">
        No responder requests yet. Open an incident to request Police or Ambulance.
      </p>
    ) : (
      <ul className="mt-4 space-y-3">
        {requests.slice(0, 20).map((request) => {
          const next = nextStatus[request.status];
          const ResponderIcon = request.responder_type === 'Ambulance' ? Ambulance : Siren;

          return (
            <li key={request.id} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <ResponderIcon className={`mt-0.5 h-4 w-4 ${request.responder_type === 'Ambulance' ? 'text-emerald-300' : 'text-blue-300'}`} />
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      {request.responder_type} {request.incident_id ? `· Incident #${request.incident_id}` : '· Sector-wide request'}
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
                      {request.incident_type || 'General response'}
                      {request.camera_location && <><MapPin className="h-3 w-3" />{request.camera_location}</>}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-500">
                      Requested by {request.requester_username} · {new Date(request.created_at).toLocaleString()}
                    </p>
                    {request.notes && <p className="mt-2 text-[11px] text-slate-300">{request.notes}</p>}
                    {request.handler_username && (
                      <p className="mt-1 text-[10px] text-slate-500">Handled by {request.handler_username}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase ${statusClass[request.status]}`}>
                    {request.status === 'completed' || request.status === 'dispatched' ? <Check className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                    {request.status.replace('_', ' ')}
                  </span>
                  {canManage && next && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(request.id, next)}
                      className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:border-slate-500"
                    >
                      {nextStatusLabel[request.status]}
                    </button>
                  )}
                  {canManage && next && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(request.id, 'cancelled')}
                      className="text-[10px] text-slate-500 hover:text-red-300"
                    >
                      Cancel request
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    )}

    <p className="mt-3 flex items-center gap-1 text-[10px] text-amber-300/80">
      <ShieldAlert className="h-3 w-3" />
      Dispatch status records dispatcher confirmation only; this prototype does not contact Police or Ambulance services.
    </p>
  </section>
);
