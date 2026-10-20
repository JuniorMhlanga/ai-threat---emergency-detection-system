import React, { useState, useEffect, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { MetricsOverview } from './components/MetricsOverview';
import { CameraGrid } from './components/CameraGrid';
import { LiveAlertsPanel } from './components/LiveAlertsPanel';
import { IncidentTable } from './components/IncidentTable';
import { IncidentModal } from './components/IncidentModal';
import { AiSimulationPanel } from './components/AiSimulationPanel';
import { AuditLogView } from './components/AuditLogView';
import { User, Camera, Incident, AuditLog, DashboardSummary } from './types';
import { canAccess } from '../auth.js';
import { AlertOctagon, CheckCircle2, ShieldAlert } from 'lucide-react';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loginForm, setLoginForm] = useState({ username: 'admin', password: 'admin123' });
  const [loginError, setLoginError] = useState('');

  const [activeTab, setActiveTab] = useState<'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs'>('dashboard');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<number>>(new Set());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [emergencyAlertMsg, setEmergencyAlertMsg] = useState<string | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inactivityTimeoutRef = useRef<number | null>(null);
  const ADMIN_INACTIVITY_TIMEOUT_MS = 120000;

  const getVisibleTabs = (roleId: number): Array<'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs'> => {
    switch (roleId) {
      case 1:
        return ['dashboard', 'cameras', 'incidents', 'ai_lab', 'audit_logs'];
      case 2:
        return ['dashboard', 'cameras', 'incidents'];
      case 3:
        return ['dashboard', 'incidents'];
      case 4:
        return ['dashboard', 'audit_logs'];
      default:
        return ['dashboard'];
    }
  };

  const hasAccess = (access: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs' | 'dispatch' | 'acknowledge' | 'resolve') => {
    if (!currentUser) return false;
    return canAccess(currentUser.role_id, access);
  };

  const visibleTabs = currentUser ? getVisibleTabs(currentUser.role_id) : ['dashboard'];

  useEffect(() => {
    if (!currentUser) return;
    if (!visibleTabs.includes(activeTab)) {
      setActiveTab(visibleTabs[0]);
    }
  }, [currentUser, visibleTabs, activeTab]);

  useEffect(() => {
    const savedUser = localStorage.getItem('smart-cctv-user');
    const savedToken = localStorage.getItem('smart-cctv-token');
    if (savedUser) {
      try {
        const parsedUser = JSON.parse(savedUser) as User;
        setCurrentUser(parsedUser);
      } catch (error) {
        localStorage.removeItem('smart-cctv-user');
      }
    }
    if (savedToken) {
      setAccessToken(savedToken);
    }
  }, []);

  const fetchData = async () => {
    const headers = {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    };

    try {
      const [sumRes, camRes, incRes, logRes] = await Promise.all([
        fetch('/api/dashboard/summary', { headers }),
        hasAccess('cameras') ? fetch('/api/cameras', { headers }) : Promise.resolve(null),
        hasAccess('incidents') ? fetch('/api/incidents', { headers }) : Promise.resolve(null),
        hasAccess('audit_logs') ? fetch('/api/audit-logs', { headers }) : Promise.resolve(null),
      ]);

      const dashboardSummary: DashboardSummary | null = sumRes.ok ? await sumRes.json() : null;
      if (dashboardSummary) {
        setSummary(dashboardSummary);
      } else {
        console.error('Failed to load dashboard summary:', sumRes.status);
      }

      if (camRes?.ok) {
        setCameras(await camRes.json());
      } else if (camRes) {
        console.error('Failed to load cameras:', camRes.status);
      }

      if (incRes?.ok) {
        setIncidents(await incRes.json());
      } else if (!incRes && dashboardSummary) {
        setIncidents(dashboardSummary.recent_incidents);
      } else if (incRes) {
        console.error('Failed to load incidents:', incRes.status);
      }

      if (logRes?.ok) {
        setAuditLogs(await logRes.json());
      } else if (logRes) {
        console.error('Failed to load audit logs:', logRes.status);
      }
    } catch (err) {
      console.error('Failed to load API data:', err);
    }
  };

  useEffect(() => {
    if (!currentUser) return;
    fetchData();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('[WebSocket] Connected to Smart CCTV Relay.');
      setWsConnected(true);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.event === 'NEW_THREAT_DETECTION') {
          fetchData();
          setEmergencyAlertMsg(`CRITICAL THREAT: ${data.payload.incident.incident_type} flagged on Camera #${data.payload.incident.camera_id}`);
          setTimeout(() => setEmergencyAlertMsg(null), 6000);
        } else if (data.event === 'INCIDENT_UPDATED' || data.event === 'CAMERA_UPDATED') {
          fetchData();
        }
      } catch (e) {
        // ignore
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
    };

    return () => {
      ws.close();
    };
  }, [currentUser, accessToken]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm),
      });

      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || 'Unable to sign in');
        return;
      }

      const user: User = data.user;
      const token = data.token;
      setCurrentUser(user);
      setAccessToken(token);
      localStorage.setItem('smart-cctv-user', JSON.stringify(user));
      localStorage.setItem('smart-cctv-token', token);
    } catch (error) {
      setLoginError('Login failed. Please try again.');
    }
  };

  const handleLogout = () => {
    if (inactivityTimeoutRef.current) {
      window.clearTimeout(inactivityTimeoutRef.current);
      inactivityTimeoutRef.current = null;
    }

    setCurrentUser(null);
    setAccessToken(null);
    setSelectedIncident(null);
    setActiveTab('dashboard');
    setDismissedAlertIds(new Set());
    localStorage.removeItem('smart-cctv-user');
    localStorage.removeItem('smart-cctv-token');
  };

  useEffect(() => {
    if (!currentUser || currentUser.role_id !== 1 || activeTab !== 'dashboard') {
      if (inactivityTimeoutRef.current) {
        window.clearTimeout(inactivityTimeoutRef.current);
        inactivityTimeoutRef.current = null;
      }
      return;
    }

    const resetTimer = () => {
      if (inactivityTimeoutRef.current) {
        window.clearTimeout(inactivityTimeoutRef.current);
      }

      inactivityTimeoutRef.current = window.setTimeout(() => {
        handleLogout();
      }, ADMIN_INACTIVITY_TIMEOUT_MS);
    };

    const activityEvents = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'click'];

    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, resetTimer, { passive: true });
    });

    resetTimer();

    return () => {
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, resetTimer);
      });

      if (inactivityTimeoutRef.current) {
        window.clearTimeout(inactivityTimeoutRef.current);
        inactivityTimeoutRef.current = null;
      }
    };
  }, [currentUser, activeTab]);

  const handleAcknowledge = async (id: number) => {
    if (!currentUser || !hasAccess('acknowledge')) return;

    try {
      const res = await fetch(`/api/incidents/${id}/acknowledge`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ username: currentUser.username }),
      });
      if (res.ok) {
        fetchData();
        if (selectedIncident && selectedIncident.id === id) {
          const updated = await res.json();
          setSelectedIncident(updated);
        }
      }
    } catch (err) {
      console.error('Acknowledge failed:', err);
    }
  };

  const handleResolve = async (id: number, note: string, isFalseAlarm: boolean) => {
    if (!currentUser || !hasAccess('resolve')) return;

    try {
      const res = await fetch(`/api/incidents/${id}/resolve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          username: currentUser.username,
          resolution_note: note,
          is_false_alarm: isFalseAlarm,
        }),
      });
      if (res.ok) {
        fetchData();
        setSelectedIncident(null);
      }
    } catch (err) {
      console.error('Resolve failed:', err);
    }
  };

  const handleTriggerWebhook = async (cameraId: number, incidentType: 'Weapon Detected' | 'Fall/Collapse', conf: number = 0.94) => {
    if (!currentUser || !hasAccess('ai_lab')) return;

    try {
      const res = await fetch('/api/detections/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          camera_id: cameraId,
          incident_type: incidentType,
          severity: incidentType === 'Weapon Detected' ? 'CRITICAL' : 'HIGH',
          model_name: incidentType === 'Weapon Detected' ? 'YOLOv8x-Weapon' : 'PoseNet-FallDetect',
          confidence_score: conf,
          metadata: { bbox: [240, 180, 360, 290], fps: 29.8 },
        }),
      });
      if (res.ok) {
        fetchData();
        return;
      }
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'The detection was analyzed but could not be saved as an incident.');
    } catch (err) {
      console.error('Webhook trigger failed:', err);
      throw err;
    }
  };

  const handleEmergencyBroadcast = () => {
    if (!currentUser || !hasAccess('dispatch')) return;

    const dispatchMessage = `EMERGENCY BROADCAST ISSUED: Security Units Dispatched to All Sector Gates.`;
    setEmergencyAlertMsg(dispatchMessage);
    setAuditLogs((prev) => [{
      id: Date.now(),
      user_id: currentUser.id,
      username: currentUser.username,
      action: 'DISPATCH_STARTED',
      details: `${currentUser.username} initiated emergency dispatch for sector-wide security response.`,
      timestamp: new Date().toISOString(),
    }, ...prev]);
    setTimeout(() => setEmergencyAlertMsg(null), 8000);
  };

  const handleClearAlerts = () => {
    setEmergencyAlertMsg(null);
    setDismissedAlertIds(new Set(incidents.map((incident) => incident.id)));
  };

  const handleResetSystem = () => {
    setResetConfirmOpen(true);
  };

  const confirmResetSystem = () => {
    setResetConfirmOpen(false);
    setEmergencyAlertMsg(null);
    setSelectedIncident(null);
    setIncidents([]);
    setAuditLogs([]);
    setCameras([]);
    setSummary({
      total_incidents: 0,
      unacknowledged_incidents: 0,
      active_alerts: 0,
      active_cameras_count: 0,
      total_cameras_count: 0,
      system_health_pct: 100,
      avg_response_time_minutes: 0,
      incidents_by_severity: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      incidents_by_type: {},
      recent_incidents: [],
    });
  };

  const cancelResetSystem = () => {
    setResetConfirmOpen(false);
  };

  const unackCount = incidents.filter((i) => i.response_status === 'unacknowledged').length;

  const severityStyleMap: Record<string, string> = {
    CRITICAL: 'border-red-500/30 bg-red-500/10 text-red-200',
    HIGH: 'border-orange-500/30 bg-orange-500/10 text-orange-200',
    MEDIUM: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
    LOW: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
  };

  const statusStyleMap: Record<string, string> = {
    unacknowledged: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
    acknowledged: 'border-blue-500/30 bg-blue-500/10 text-blue-200',
    resolved: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    false_alarm: 'border-slate-500/30 bg-slate-500/10 text-slate-200',
  };

  const adminReportRows = incidents.map((incident) => {
    const assignedSecurity = incident.acknowledged_by || 'Unassigned';
    const dispatchEntry = auditLogs.find((log) =>
      log.action === 'DISPATCH_STARTED' || /dispatch/i.test(log.details)
    );

    return {
      incidentId: incident.id,
      incidentType: incident.incident_type,
      camera: incident.camera_location || `Camera #${incident.camera_id}`,
      severity: incident.severity,
      severityTone: severityStyleMap[incident.severity] || 'border-slate-500/30 bg-slate-500/10 text-slate-200',
      securityOwner: assignedSecurity,
      status: incident.response_status,
      statusTone: statusStyleMap[incident.response_status] || 'border-slate-500/30 bg-slate-500/10 text-slate-200',
      dispatchInitiator: dispatchEntry?.username || 'No dispatch recorded',
      timestamp: incident.timestamp,
    };
  });

  const dispatchReportRows = auditLogs
    .filter((log) => log.action === 'DISPATCH_STARTED' || /dispatch/i.test(log.details))
    .slice(0, 5)
    .map((log) => ({
      initiator: log.username || 'Unknown',
      detail: log.details,
      timestamp: log.timestamp,
    }));

  const adminReportSummary = [
    {
      label: 'Open cases',
      value: incidents.filter((incident) => incident.response_status !== 'resolved' && incident.response_status !== 'false_alarm').length,
      tone: 'text-amber-300',
      accent: 'from-amber-500/20 to-transparent',
      detail: 'Awaiting triage',
    },
    {
      label: 'Critical alerts',
      value: incidents.filter((incident) => incident.severity === 'CRITICAL').length,
      tone: 'text-red-300',
      accent: 'from-red-500/20 to-transparent',
      detail: 'Priority escalation',
    },
    {
      label: 'System health',
      value: `${summary?.system_health_pct ?? 100}%`,
      tone: 'text-emerald-300',
      accent: 'from-emerald-500/20 to-transparent',
      detail: 'Operational readiness',
    },
  ];

  const renderRoleDashboard = () => {
    if (!currentUser) return null;

    if (currentUser.role_id === 4) {
      return (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <p className="text-xs uppercase tracking-[0.25em] text-sky-400">Auditor view</p>
            <h2 className="mt-2 text-2xl font-bold text-white">Compliance and review dashboard</h2>
            <p className="mt-2 text-sm text-slate-400">Read-only access to system health, incident history, and audit records for accountability and reporting.</p>
          </div>

          <MetricsOverview
            summary={summary}
            onFilterSeverity={hasAccess('incidents') ? () => setActiveTab('incidents') : undefined}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-bold text-slate-200">Recent incident overview</h3>
              <div className="mt-4 space-y-3">
                {incidents.slice(0, 5).map((incident) => (
                  <div key={incident.id} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-100">{incident.incident_type}</span>
                      <span className="text-[10px] uppercase tracking-wide text-slate-400">{incident.severity}</span>
                    </div>
                    <div className="mt-2 text-xs text-slate-400">
                      <div>Camera #{incident.camera_id}</div>
                      <div>{new Date(incident.timestamp).toLocaleString()}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <AuditLogView logs={auditLogs.slice(0, 10)} />
          </div>
        </div>
      );
    }

    if (currentUser.role_id === 3) {
      return (
        <div className="space-y-6">
          <div className="rounded-2xl border border-amber-700/40 bg-amber-950/20 p-5">
            <p className="text-xs uppercase tracking-[0.25em] text-amber-300">Dispatcher view</p>
            <h2 className="mt-2 text-2xl font-bold text-white">Emergency dispatch and response board</h2>
            <p className="mt-2 text-sm text-slate-300">Prioritize incidents, trigger emergency alerts, and coordinate response actions for critical threats.</p>
          </div>

          <MetricsOverview
            summary={summary}
            onFilterSeverity={() => setActiveTab('incidents')}
          />

          <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-200">Priority incident queue</h3>
                <button
                  onClick={handleEmergencyBroadcast}
                  className="rounded-lg bg-red-600 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-white hover:bg-red-500"
                >
                  Dispatch alert
                </button>
              </div>
              <IncidentTable
                incidents={incidents.filter((incident) => incident.severity === 'CRITICAL' || incident.severity === 'HIGH')}
                onSelectIncident={setSelectedIncident}
                onAcknowledge={handleAcknowledge}
              />
            </div>

            <div className="space-y-4">
              <LiveAlertsPanel
                incidents={incidents.filter((incident) => !dismissedAlertIds.has(incident.id))}
                onAcknowledge={handleAcknowledge}
                onSelectIncident={setSelectedIncident}
                onClearAlerts={handleClearAlerts}
              />
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <h3 className="text-sm font-bold text-slate-200">Dispatch checklist</h3>
                <ul className="mt-3 space-y-2 text-sm text-slate-300">
                  <li>• Verify the incident severity and camera source.</li>
                  <li>• Notify the nearest response team.</li>
                  <li>• Confirm security patrol route and escalation order.</li>
                  <li>• Log the dispatch action in the audit trail.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (currentUser.role_id === 2) {
      return (
        <div className="space-y-6">
          <div className="rounded-2xl border border-blue-700/40 bg-blue-950/20 p-5">
            <p className="text-xs uppercase tracking-[0.25em] text-blue-300">Security officer view</p>
            <h2 className="mt-2 text-2xl font-bold text-white">Monitoring and response dashboard</h2>
            <p className="mt-2 text-sm text-slate-300">Review live camera health, acknowledge active incidents, and resolve confirmed threats in real time.</p>
          </div>

          <MetricsOverview
            summary={summary}
            onFilterSeverity={() => setActiveTab('incidents')}
          />

          <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-6">
            <div className="space-y-6">
              <CameraGrid
                cameras={cameras}
                recentIncidents={incidents}
                onSimulateDetection={hasAccess('ai_lab') ? handleTriggerWebhook : () => undefined}
              />
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <h3 className="text-sm font-bold text-slate-200">Opened incidents</h3>
                <div className="mt-4">
                  <IncidentTable
                    incidents={incidents.filter((incident) => incident.response_status !== 'resolved' && incident.response_status !== 'false_alarm')}
                    onSelectIncident={setSelectedIncident}
                    onAcknowledge={handleAcknowledge}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <LiveAlertsPanel
                incidents={incidents.filter((incident) => !dismissedAlertIds.has(incident.id))}
                onAcknowledge={handleAcknowledge}
                onSelectIncident={setSelectedIncident}
                onClearAlerts={handleClearAlerts}
              />
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <div className="overflow-hidden rounded-3xl border border-red-700/40 bg-gradient-to-r from-red-950/80 via-slate-950 to-slate-900 p-5 shadow-2xl shadow-red-950/20">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.25em] text-red-200">
                  Administrator view
                </span>
                <span className="rounded-full border border-slate-700 bg-slate-900/70 px-2.5 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-300">
                  Live operations
                </span>
              </div>
              <h2 className="mt-3 text-2xl font-bold text-white md:text-3xl">Unified security command dashboard</h2>
              <p className="mt-2 max-w-2xl text-sm text-slate-300">Monitor live coverage, review detected incidents, coordinate response flow, and maintain full operational oversight from a single command center.</p>
            </div>

            <button
              onClick={handleResetSystem}
              className="rounded-xl border border-red-700 bg-red-950/70 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-[0.18em] text-red-100 transition hover:border-red-600 hover:bg-red-900/80"
            >
              Reset dashboard
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {adminReportSummary.map((item) => (
            <div key={item.label} className={`rounded-2xl border border-slate-800 bg-gradient-to-br ${item.accent} to-slate-900/80 p-4 shadow-lg shadow-slate-950/30`}>
              <div className="flex items-center justify-between gap-3">
                <div className="text-[10px] uppercase tracking-[0.2em] text-slate-400">{item.label}</div>
                <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
              </div>
              <div className={`mt-4 text-3xl font-bold ${item.tone}`}>{item.value}</div>
              <div className="mt-2 text-[11px] uppercase tracking-[0.16em] text-slate-400">{item.detail}</div>
            </div>
          ))}
        </div>

        <MetricsOverview
          summary={summary}
          onFilterSeverity={() => setActiveTab('incidents')}
        />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <CameraGrid
              cameras={cameras}
              recentIncidents={incidents}
              onSimulateDetection={hasAccess('ai_lab') ? handleTriggerWebhook : () => undefined}
            />
          </div>

          <div className="lg:col-span-1">
            <LiveAlertsPanel
              incidents={incidents.filter((incident) => !dismissedAlertIds.has(incident.id))}
              onAcknowledge={handleAcknowledge}
              onSelectIncident={setSelectedIncident}
              onClearAlerts={handleClearAlerts}
            />
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-200">Recent incident records</h3>
          {incidents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
              No incidents are currently recorded in the live system. The monitoring queue is clear and ready for the next event.
            </div>
          ) : (
            <IncidentTable
              incidents={incidents.slice(0, 5)}
              onSelectIncident={setSelectedIncident}
              onAcknowledge={handleAcknowledge}
            />
          )}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-lg shadow-slate-950/20">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-200">Incident Security Report</h3>
              <p className="text-xs text-slate-400">Assigned coverage and dispatch accountability across current incident activity.</p>
            </div>
            <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-[10px] uppercase tracking-[0.2em] text-slate-300">
              {adminReportRows.length} incidents
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4 font-medium">Incident</th>
                  <th className="py-2 pr-4 font-medium">Camera / Zone</th>
                  <th className="py-2 pr-4 font-medium">Severity</th>
                  <th className="py-2 pr-4 font-medium">Security</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Dispatch Started By</th>
                </tr>
              </thead>
              <tbody>
                {adminReportRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">No incident report data available. The current monitoring log is clear.</td>
                  </tr>
                ) : (
                  adminReportRows.map((row) => (
                    <tr key={row.incidentId} className="border-b border-slate-800/80 align-top">
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-slate-100">#{row.incidentId} {row.incidentType}</div>
                        <div className="mt-1 text-[10px] text-slate-500">{new Date(row.timestamp).toLocaleString()}</div>
                      </td>
                      <td className="py-3 pr-4 text-slate-300">{row.camera}</td>
                      <td className="py-3 pr-4">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${row.severityTone}`}>
                          {row.severity}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-slate-200">{row.securityOwner}</td>
                      <td className="py-3 pr-4">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${row.statusTone}`}>
                          {row.status}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-slate-300">{row.dispatchInitiator}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-lg shadow-slate-950/20">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-200">Dispatch Initiation Log</h3>
            <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-[10px] uppercase tracking-[0.2em] text-slate-300">
              {dispatchReportRows.length} events
            </span>
          </div>
          <div className="mt-3 space-y-3">
            {dispatchReportRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-4 text-xs text-slate-500">
                No dispatch events recorded. The response queue remains unassigned.
              </div>
            ) : (
              dispatchReportRows.map((row, index) => (
                <div key={`${row.initiator}-${index}`} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />
                      <span className="font-semibold text-slate-100">{row.initiator}</span>
                    </div>
                    <span className="text-[10px] text-slate-500">{new Date(row.timestamp).toLocaleString()}</span>
                  </div>
                  <p className="mt-2 text-xs leading-5 text-slate-400">{row.detail}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  };

  if (!currentUser) {
    return (
      <div className="relative min-h-screen overflow-hidden bg-slate-950 text-slate-100 flex items-center justify-center px-4">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{
            backgroundImage:
              "url('https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=1600&q=80')",
          }}
        />
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-[2px]" />

        <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-900/80 p-8 shadow-2xl shadow-slate-950/70 backdrop-blur-sm">
          <div className="mb-6">
            <div className="text-xs uppercase tracking-[0.3em] text-red-400">Security Command Centre</div>
            <h1 className="mt-3 text-3xl font-bold text-white">Access Portal</h1>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-2 block text-xs uppercase tracking-wide text-slate-400">Username</label>
              <input
                value={loginForm.username}
                onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-red-500"
              />
            </div>

            <div>
              <label className="mb-2 block text-xs uppercase tracking-wide text-slate-400">Password</label>
              <input
                type="password"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-red-500"
              />
            </div>

            {loginError && <div className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-2 text-xs text-red-300">{loginError}</div>}

            <button type="submit" className="w-full rounded-xl bg-red-600 px-4 py-3 font-semibold text-white hover:bg-red-500">
              Sign In
            </button>
          </form>

          <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-400">
            <p className="font-semibold text-slate-200 mb-2">Operational access accounts</p>
            <ul className="space-y-1">
              <li>admin / admin123</li>
              <li>officer_john / admin123</li>
              <li>dispatcher_sara / admin123</li>
              <li>auditor_lee / admin123</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-red-500 selection:text-white">
      <div
        className="pointer-events-none absolute inset-0 -z-10 bg-cover bg-center opacity-25 blur-md"
        style={{
          backgroundImage:
            "url('https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=1600&q=80')",
        }}
      />
      <div className="pointer-events-none absolute inset-0 -z-10 bg-slate-950/80" />

      <Navbar
        currentUser={currentUser}
        activeTab={activeTab}
        visibleTabs={visibleTabs}
        setActiveTab={(tab) => {
          if (hasAccess(tab)) setActiveTab(tab);
        }}
        wsConnected={wsConnected}
        unacknowledgedCount={unackCount}
        onEmergencyBroadcast={handleEmergencyBroadcast}
        onLogout={handleLogout}
      />



      {emergencyAlertMsg && (
        <div className="bg-red-600 text-white px-4 py-2 text-xs font-bold shadow-lg flex items-center justify-between animate-bounce">
          <div className="flex items-center space-x-2 max-w-7xl mx-auto w-full">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>{emergencyAlertMsg}</span>
          </div>
          <button onClick={() => setEmergencyAlertMsg(null)} className="text-white hover:text-red-200">
            ✕
          </button>
        </div>
      )}

      {resetConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-red-800/50 bg-gradient-to-b from-slate-900 to-slate-950 p-6 shadow-2xl shadow-red-950/50">
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-full bg-red-600/20 p-2 text-red-500">
                <AlertOctagon className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-slate-100">Dashboard Reset Confirmation</h2>
            </div>
            
            <p className="mb-6 text-sm text-slate-300 leading-6">
              This clears the current dashboard view only. It does not delete database records; refreshing the page will load them again. Continue?
            </p>

            <div className="flex gap-3">
              <button
                onClick={confirmResetSystem}
                className="flex-1 rounded-lg bg-red-600 hover:bg-red-700 active:scale-95 text-white font-semibold text-sm px-4 py-2.5 transition-all shadow-lg shadow-red-900/30 border border-red-500/50"
              >
                Reset Dashboard
              </button>
              <button
                onClick={cancelResetSystem}
                className="flex-1 rounded-lg bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 font-semibold text-sm px-4 py-2.5 transition-all border border-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {!hasAccess(activeTab) && (
          <div className="rounded-xl border border-amber-800 bg-amber-950/40 px-4 py-3 text-sm text-amber-200">
            Your role does not permit access to this section.
          </div>
        )}

        {hasAccess('dashboard') && activeTab === 'dashboard' && renderRoleDashboard()}

        {hasAccess('cameras') && activeTab === 'cameras' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-100">Live Camera Infrastructure</h2>
                <p className="text-xs text-slate-400">Live surveillance feeds with real-time incident overlays and monitoring markers</p>
              </div>
            </div>
            <CameraGrid
              cameras={cameras}
              recentIncidents={incidents}
              onSimulateDetection={hasAccess('ai_lab') ? handleTriggerWebhook : () => undefined}
            />
          </div>
        )}

        {hasAccess('incidents') && activeTab === 'incidents' && (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-100">Incident Management Console</h2>
              <p className="text-xs text-slate-400">Search, filter, acknowledge, and resolve detected threats</p>
            </div>
            <IncidentTable
              incidents={incidents}
              onSelectIncident={setSelectedIncident}
              onAcknowledge={handleAcknowledge}
            />
          </div>
        )}

        {hasAccess('ai_lab') && activeTab === 'ai_lab' && (
          <AiSimulationPanel accessToken={accessToken || ''} onTriggerWebhook={handleTriggerWebhook} />
        )}

        {hasAccess('audit_logs') && activeTab === 'audit_logs' && (
          <AuditLogView logs={auditLogs} />
        )}
      </main>

      <IncidentModal
        incident={selectedIncident}
        onClose={() => setSelectedIncident(null)}
        onAcknowledge={handleAcknowledge}
        onResolve={handleResolve}
      />

      <footer className="bg-slate-900 border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        <p>Security Command Centre • Integrated Monitoring, Response & Incident Management Architecture</p>
      </footer>
    </div>
  );
}
