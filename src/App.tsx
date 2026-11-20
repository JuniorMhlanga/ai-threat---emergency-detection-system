import React, { useState, useEffect, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { MetricsOverview } from './components/MetricsOverview';
import { CameraGrid } from './components/CameraGrid';
import { LiveAlertsPanel } from './components/LiveAlertsPanel';
import { IncidentTable } from './components/IncidentTable';
import { IncidentModal } from './components/IncidentModal';
import { AiSimulationPanel } from './components/AiSimulationPanel';
import { AuditLogView } from './components/AuditLogView';
import { DispatchQueue } from './components/DispatchQueue';
import { User, Camera, Incident, AuditLog, DashboardSummary, DispatchRequest, DispatchStatus, IncidentTimelineEvent, ResponderType } from './types';
import { canAccess, canBroadcastCamera } from '../auth.js';
import { FileDown, Printer, ShieldAlert } from 'lucide-react';
import { createIncidentReportCsv, createIncidentReportHtml } from './reportExport';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');

  const [activeTab, setActiveTab] = useState<'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs'>('dashboard');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [broadcastCameraStream, setBroadcastCameraStream] = useState<MediaStream | null>(null);
  const [cameraBroadcastMessage, setCameraBroadcastMessage] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [dispatchRequests, setDispatchRequests] = useState<DispatchRequest[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<number>>(new Set());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [incidentTimeline, setIncidentTimeline] = useState<IncidentTimelineEvent[]>([]);
  const [incidentTimelineLoading, setIncidentTimelineLoading] = useState(false);
  const [incidentTimelineError, setIncidentTimelineError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [emergencyAlertMsg, setEmergencyAlertMsg] = useState<string | null>(null);
  const [incidentActionError, setIncidentActionError] = useState<string | null>(null);
  const [reportExportError, setReportExportError] = useState<string | null>(null);
  const [dataLoadError, setDataLoadError] = useState<string | null>(null);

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
        return ['dashboard', 'incidents', 'audit_logs'];
      default:
        return ['dashboard'];
    }
  };

  const hasAccess = (access: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs' | 'dispatch_request' | 'dispatch_view' | 'dispatch_manage' | 'acknowledge' | 'resolve' | 'flag_false_alarm' | 'refer_back') => {
    if (!currentUser) return false;
    return canAccess(currentUser.role_id, access);
  };

  const visibleTabs = currentUser ? getVisibleTabs(currentUser.role_id) : ['dashboard'];
  const canBroadcastCurrentCamera = currentUser ? canBroadcastCamera(currentUser.username) : false;
  const broadcastCameraId = cameras.find(
    (camera) => camera.status === 'active' && camera.stream_url.startsWith('laptop://')
  )?.id ?? null;

  useEffect(() => {
    if (!currentUser) return;
    if (!visibleTabs.includes(activeTab)) {
      setActiveTab(visibleTabs[0]);
    }
  }, [currentUser, visibleTabs, activeTab]);

  useEffect(() => {
    localStorage.removeItem('smart-cctv-user');
    localStorage.removeItem('smart-cctv-token');
  }, []);

  const fetchData = async () => {
    const headers = {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    };

    try {
      const [sumRes, camRes, incRes, logRes, dispatchRes] = await Promise.all([
        fetch('/api/dashboard/summary', { headers }),
        hasAccess('cameras') ? fetch('/api/cameras', { headers }) : Promise.resolve(null),
        hasAccess('incidents') ? fetch('/api/incidents', { headers }) : Promise.resolve(null),
        hasAccess('audit_logs') ? fetch('/api/audit-logs', { headers }) : Promise.resolve(null),
        hasAccess('dispatch_view') ? fetch('/api/dispatch', { headers }) : Promise.resolve(null),
      ]);

      const failures: string[] = [];
      const describeFailure = async (label: string, response: Response) => {
        let detail = `HTTP ${response.status}`;
        try {
          const data = await response.json();
          if (typeof data?.error === 'string') detail = data.error;
          else if (typeof data?.message === 'string') detail = data.message;
        } catch {
          // Keep the HTTP status when the server does not return JSON.
        }
        failures.push(`${label}: ${detail}`);
      };

      if (!sumRes.ok) await describeFailure('Dashboard summary', sumRes);
      if (camRes && !camRes.ok) await describeFailure('Camera list', camRes);
      if (incRes && !incRes.ok) await describeFailure('Incident list', incRes);
      if (logRes && !logRes.ok) await describeFailure('Audit log', logRes);
      if (dispatchRes && !dispatchRes.ok) await describeFailure('Dispatch queue', dispatchRes);
      setDataLoadError(failures.length ? `Some system data could not be loaded. ${failures.join(' ')}` : null);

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

      if (dispatchRes?.ok) {
        setDispatchRequests(await dispatchRes.json());
      } else if (dispatchRes) {
        console.error('Failed to load dispatch queue:', dispatchRes.status);
      } else {
        setDispatchRequests([]);
      }
    } catch (err) {
      console.error('Failed to load API data:', err);
      const detail = err instanceof Error ? err.message : 'Unexpected network error.';
      setDataLoadError(`Could not load system data. Check that the backend is running and your connection is available. ${detail}`);
    }
  };

  useEffect(() => {
    const incidentId = selectedIncident?.id;
    if (!incidentId || !accessToken) {
      setIncidentTimeline([]);
      setIncidentTimelineError(null);
      setIncidentTimelineLoading(false);
      return;
    }

    let active = true;
    setIncidentTimeline([]);
    setIncidentTimelineError(null);
    setIncidentTimelineLoading(true);
    fetch(`/api/incidents/${incidentId}/timeline`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error || `Server returned ${response.status}`);
        if (!Array.isArray(data)) throw new Error('The server returned an invalid incident timeline.');
        return data as IncidentTimelineEvent[];
      })
      .then((events) => {
        if (active) setIncidentTimeline(events);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Unexpected error';
        setIncidentTimelineError(`Could not load incident timeline: ${message}`);
      })
      .finally(() => {
        if (active) setIncidentTimelineLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedIncident?.id, selectedIncident?.response_status, selectedIncident?.dispatch_status, accessToken]);

  useEffect(() => {
    if (!currentUser || !accessToken) return;
    fetchData();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'AUTH', token: accessToken }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.event === 'CONNECTED') {
          console.log('[WebSocket] Connected to Smart CCTV Relay.');
          setWsConnected(true);
        } else if (data.event === 'NEW_THREAT_DETECTION') {
          fetchData();
          setEmergencyAlertMsg(`CRITICAL THREAT: ${data.payload.incident.incident_type} flagged on Camera #${data.payload.incident.camera_id}`);
          setTimeout(() => setEmergencyAlertMsg(null), 6000);
        } else if (data.event === 'DISPATCH_REQUESTED' || data.event === 'DISPATCH_UPDATED') {
          void fetchData();
          if (data.event === 'DISPATCH_REQUESTED' && data.payload?.responder_type) {
            setEmergencyAlertMsg(`${data.payload.responder_type} response requested for ${data.payload.incident_type || 'sector-wide incident'}. Check the dispatch queue.`);
          }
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

  useEffect(() => {
    if (!canBroadcastCurrentCamera || !accessToken) {
      setBroadcastCameraStream(null);
      setCameraBroadcastMessage(null);
      return;
    }

    if (!broadcastCameraId) {
      setCameraBroadcastMessage('No active laptop camera is configured for AI monitoring.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraBroadcastMessage('This browser cannot access a camera. Use localhost or HTTPS and a supported browser.');
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;
    setCameraBroadcastMessage('Waiting for camera permission...');

    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' } },
      audio: false,
    }).then((cameraStream) => {
      if (!active) {
        cameraStream.getTracks().forEach((track) => track.stop());
        return;
      }

      stream = cameraStream;
      setBroadcastCameraStream(cameraStream);
      setCameraBroadcastMessage(`Camera ${broadcastCameraId} is starting its AI broadcast...`);
    }).catch((error: unknown) => {
      if (!active) return;
      setCameraBroadcastMessage(
        error instanceof Error ? `Camera access failed: ${error.message}` : 'Camera access failed.'
      );
    });

    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
      setBroadcastCameraStream(null);
    };
  }, [canBroadcastCurrentCamera, accessToken, broadcastCameraId]);

  useEffect(() => {
    if (!canBroadcastCurrentCamera || !accessToken || !broadcastCameraStream || !broadcastCameraId) return;

    const video = document.createElement('video');
    video.srcObject = broadcastCameraStream;
    video.muted = true;
    video.playsInline = true;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraBroadcastMessage('Unable to prepare camera frames for AI detection.');
      return;
    }

    let active = true;
    let sendingFrame = false;
    let retryAfter = 0;
    let retryDelayMs = 1000;
    let intervalId: number | null = null;
    const uploadFrame = () => {
      if (!active || sendingFrame || Date.now() < retryAfter ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight) return;

      sendingFrame = true;
      const width = Math.min(video.videoWidth, 640);
      canvas.width = width;
      canvas.height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
      } catch (error) {
        sendingFrame = false;
        setCameraBroadcastMessage(
          error instanceof Error ? `Unable to capture a camera frame: ${error.message}` : 'Unable to capture a camera frame.'
        );
        return;
      }
      canvas.toBlob((frame) => {
        if (!frame || !active) {
          sendingFrame = false;
          return;
        }

        void fetch(`/api/cameras/${broadcastCameraId}/frame`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'image/jpeg',
          },
          body: frame,
        }).then(async (response) => {
          if (!response.ok) {
            const result = await response.json().catch(() => null);
            throw new Error(result?.error || `AI engine returned ${response.status}`);
          }
          retryDelayMs = 1000;
          setCameraBroadcastMessage(`Camera ${broadcastCameraId} is broadcasting to the AI engine.`);
        }).catch((error: unknown) => {
          if (active) {
            retryAfter = Date.now() + retryDelayMs;
            retryDelayMs = Math.min(retryDelayMs * 2, 30000);
            setCameraBroadcastMessage(
              error instanceof Error ? `AI camera broadcast failed: ${error.message}` : 'AI camera broadcast failed.'
            );
          }
        }).finally(() => {
          sendingFrame = false;
        });
      }, 'image/jpeg', 0.72);
    };

    video.play().then(() => {
      if (!active) return;
      setCameraBroadcastMessage(`Connecting camera ${broadcastCameraId} to the AI engine...`);
      intervalId = window.setInterval(uploadFrame, 200);
    }).catch((error: unknown) => {
      if (active) {
        setCameraBroadcastMessage(
          error instanceof Error ? `Camera playback failed: ${error.message}` : 'Camera playback failed.'
        );
      }
    });

    return () => {
      active = false;
      if (intervalId !== null) window.clearInterval(intervalId);
      video.pause();
      video.srcObject = null;
    };
  }, [canBroadcastCurrentCamera, accessToken, broadcastCameraStream, broadcastCameraId]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setLoginError(typeof data?.error === 'string' ? data.error : `Sign-in failed (HTTP ${res.status}).`);
        return;
      }
      if (!data || typeof data.token !== 'string' || !data.user) {
        setLoginError('The sign-in service returned an invalid response. Please contact the system administrator.');
        return;
      }

      const user: User = data.user;
      const token = data.token;
      setCurrentUser(user);
      setAccessToken(token);
    } catch (error) {
      console.error('Sign-in request failed:', error);
      const detail = error instanceof Error ? error.message : 'Unexpected network error.';
      setLoginError(`Could not reach the sign-in service. Check that the app server is running and try again. ${detail}`);
    }
  };

  const handleLogout = () => {
    const token = accessToken;
    if (inactivityTimeoutRef.current) {
      window.clearTimeout(inactivityTimeoutRef.current);
      inactivityTimeoutRef.current = null;
    }

    setCurrentUser(null);
    setAccessToken(null);
    setSelectedIncident(null);
    setActiveTab('dashboard');
    setSummary(null);
    setCameras([]);
    setIncidents([]);
    setDispatchRequests([]);
    setDismissedAlertIds(new Set());
    setAuditLogs([]);
    setEmergencyAlertMsg(null);
    setIncidentActionError(null);
    setDataLoadError(null);
    setLoginForm({ username: '', password: '' });
    setLoginError('');
    localStorage.removeItem('smart-cctv-user');
    localStorage.removeItem('smart-cctv-token');

    if (token) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        keepalive: true,
      }).then((res) => {
        if (!res.ok && res.status !== 401) {
          console.error('Failed to revoke authenticated session:', res.status);
        }
      }).catch((error) => {
        console.error('Failed to revoke authenticated session:', error);
      });
    }
  };

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        handleLogout();
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, [accessToken]);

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

    setIncidentActionError(null);
    try {
      const res = await fetch(`/api/incidents/${id}/acknowledge`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned ${res.status}`);
      }

      const updated: Incident = data;
      setIncidents((current) => current.map((incident) => incident.id === id ? { ...incident, ...updated } : incident));
      setSelectedIncident((current) => current?.id === id ? { ...current, ...updated } : current);
      void fetchData();
    } catch (error) {
      console.error('Acknowledge failed:', error);
      setIncidentActionError(`Could not acknowledge incident #${id}: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleResolve = async (id: number, note: string, isFalseAlarm: boolean) => {
    if (!currentUser || !hasAccess('resolve')) return;

    setIncidentActionError(null);
    try {
      const res = await fetch(`/api/incidents/${id}/resolve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          resolution_note: note,
          is_false_alarm: isFalseAlarm,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned ${res.status}`);
      }

      const updated: Incident = data;
      setIncidents((current) => current.map((incident) => incident.id === id ? { ...incident, ...updated } : incident));
      setSelectedIncident(null);
      void fetchData();
    } catch (error) {
      console.error('Resolve failed:', error);
      setIncidentActionError(`Could not resolve incident #${id}: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleFlagFalseAlarm = async (id: number, note?: string) => {
    if (!currentUser || !hasAccess('flag_false_alarm')) return;

    setIncidentActionError(null);
    try {
      const res = await fetch(`/api/incidents/${id}/false-alarm`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ resolution_note: note || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned ${res.status}`);
      }

      const updated: Incident = data?.incident ?? data;
      setIncidents((current) => current.map((incident) => incident.id === id ? { ...incident, ...updated } : incident));
      setSelectedIncident((current) => current?.id === id ? { ...current, ...updated } : current);
      void fetchData();
    } catch (error) {
      console.error('False-alarm flag failed:', error);
      setIncidentActionError(`Could not flag incident #${id} as a false alert: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleReferBack = async (id: number, note?: string) => {
    if (!currentUser || !hasAccess('refer_back')) return;

    setIncidentActionError(null);
    try {
      const res = await fetch(`/api/incidents/${id}/refer-back`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ note: note || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned ${res.status}`);
      }

      const updated: Incident = data?.incident ?? data;
      setIncidents((current) => current.map((incident) => incident.id === id ? { ...incident, ...updated } : incident));
      setSelectedIncident((current) => current?.id === id ? { ...current, ...updated } : current);
      void fetchData();
    } catch (error) {
      console.error('Refer-back failed:', error);
      setIncidentActionError(`Could not refer incident #${id} back: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleTriggerWebhook = async (
    cameraId: number,
    incidentType: 'Weapon Detected' | 'Fall/Collapse',
    conf: number = 0.94,
    evidenceImage?: string,
    analysisMetadata?: Record<string, unknown>,
  ) => {
    if (!currentUser || !hasAccess('ai_lab')) return;

    try {
      const res = await fetch('/api/detections/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          camera_id: cameraId,
          incident_type: incidentType,
          severity: incidentType === 'Weapon Detected' ? 'CRITICAL' : 'HIGH',
          model_name: analysisMetadata
            ? 'Gemini Review Lab'
            : incidentType === 'Weapon Detected' ? 'YOLOv8x-Weapon' : 'PoseNet-FallDetect',
          confidence_score: conf,
          metadata: analysisMetadata ?? { bbox: [240, 180, 360, 290], fps: 29.8 },
          ...(evidenceImage ? { evidence_image: evidenceImage } : {}),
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

  const handleEmergencyBroadcast = async (
    incidentId?: number,
    responderType: ResponderType = 'Police',
    notes?: string,
  ): Promise<boolean> => {
    if (!currentUser || !accessToken || !hasAccess('dispatch_request')) return false;

    setIncidentActionError(null);
    try {
      const res = await fetch('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify({
          ...(incidentId === undefined ? {} : { incident_id: incidentId }),
          responder_type: responderType,
          ...(notes?.trim() ? { notes: notes.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned ${res.status}`);
      }

      setEmergencyAlertMsg(data?.message || `${responderType} request recorded in the dispatch queue.`);
      const request = data?.request as DispatchRequest | undefined;
      if (request) {
        setDispatchRequests((current) => [request, ...current.filter((item) => item.id !== request.id)]);
        if (request.incident_id !== null) {
          setSelectedIncident((current) => current?.id === request.incident_id
            ? {
                ...current,
                dispatch_responder_type: request.responder_type,
                dispatch_status: request.status,
              }
            : current);
        }
      }
      window.setTimeout(() => setEmergencyAlertMsg(null), 8000);
      void fetchData();
      return true;
    } catch (error) {
      console.error('Dispatch request failed:', error);
      setIncidentActionError(`Could not record dispatch request: ${error instanceof Error ? error.message : 'Unexpected error'}`);
      return false;
    }
  };

  const handleUpdateDispatchStatus = async (id: number, status: DispatchStatus) => {
    if (!accessToken || !hasAccess('dispatch_manage')) return;
    setIncidentActionError(null);
    try {
      const res = await fetch(`/api/dispatch/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Server returned ${res.status}`);

      const updatedRequest: DispatchRequest = data;
      setDispatchRequests((current) => current.map((request) => request.id === id ? updatedRequest : request));
      if (updatedRequest.incident_id !== null) {
        setSelectedIncident((current) => current?.id === updatedRequest.incident_id
          ? {
              ...current,
              ...(updatedRequest.status === 'dispatched' ? { response_status: 'pending' as const } : {}),
              dispatch_responder_type: updatedRequest.responder_type,
              dispatch_status: updatedRequest.status,
            }
          : current);
      }
      void fetchData();
    } catch (error) {
      console.error('Dispatch status update failed:', error);
      setIncidentActionError(`Could not update dispatch request #${id}: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleIncidentDispatch = (
    incidentId: number,
    responderType: ResponderType,
    notes: string,
  ) => handleEmergencyBroadcast(incidentId, responderType, notes);

  const handleCameraTestDetection = async (
    cameraId: number,
    incidentType: 'Weapon Detected' | 'Fall/Collapse',
  ) => {
    try {
      await handleTriggerWebhook(cameraId, incidentType);
    } catch (error) {
      setIncidentActionError(`Could not create the simulated detection: ${error instanceof Error ? error.message : 'Unexpected error'}`);
    }
  };

  const handleClearAlerts = () => {
    setEmergencyAlertMsg(null);
    setDismissedAlertIds(new Set(incidents.map((incident) => incident.id)));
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
    pending: 'border-violet-500/30 bg-violet-500/10 text-violet-200',
    resolved: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    false_alarm: 'border-slate-500/30 bg-slate-500/10 text-slate-200',
  };

  const adminReportRows = incidents.map((incident) => {
    const assignedSecurity = incident.acknowledged_by || 'Unassigned';
    const dispatchEntry = auditLogs.find((log) =>
      log.action.startsWith('DISPATCH_') && log.details.includes(`Incident #${incident.id}`)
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
    .filter((log) => log.action.startsWith('DISPATCH_') || log.action === 'RESPONDER_DISPATCHED')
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

  const exportReportCsv = () => {
    try {
      const generatedAt = new Date().toLocaleString();
      const csv = createIncidentReportCsv(adminReportSummary, adminReportRows, dispatchReportRows, generatedAt);
      const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `incident-security-report-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setReportExportError(null);
    } catch (error) {
      console.error('Failed to export incident report as CSV:', error);
      setReportExportError('Could not create the CSV report. Please try again.');
    }
  };

  const exportReportPdf = () => {
    try {
      const printWindow = window.open('', '_blank');
      if (!printWindow) {
        setReportExportError('Allow pop-ups for this site to print or save the PDF report.');
        return;
      }

      const generatedAt = new Date().toLocaleString();
      printWindow.document.open();
      printWindow.document.write(createIncidentReportHtml(
        adminReportSummary,
        adminReportRows,
        dispatchReportRows,
        generatedAt,
      ));
      printWindow.document.close();
      printWindow.focus();
      window.setTimeout(() => {
        if (!printWindow.closed) printWindow.print();
      }, 250);
      setReportExportError(null);
    } catch (error) {
      console.error('Failed to prepare incident report for printing:', error);
      setReportExportError('Could not prepare the PDF report. Please try again.');
    }
  };

  const renderRoleDashboard = () => {
    if (!currentUser) return null;

    if (currentUser.role_id === 4) {
      return (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <p className="text-xs uppercase tracking-[0.25em] text-sky-400">Auditor view</p>
              <h2 className="mt-2 text-2xl font-bold text-white">Compliance and review dashboard</h2>
              <p className="mt-2 text-sm text-slate-400">Read-only access to system health, complete incident timelines, and audit records for accountability and reporting.</p>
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
            <p className="mt-2 text-sm text-slate-300">Prioritize incoming incidents, route Police or Ambulance requests, and track response progress.</p>
          </div>

          <MetricsOverview
            summary={summary}
            onFilterSeverity={() => setActiveTab('incidents')}
          />

          <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-slate-200">Priority incident queue</h3>
                <p className="mt-1 text-[11px] text-slate-400">Security requests appear here after an incident is acknowledged.</p>
              </div>
              <IncidentTable
                incidents={incidents.filter((incident) => incident.severity === 'CRITICAL' || incident.severity === 'HIGH')}
                onSelectIncident={setSelectedIncident}
                onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
              />
            </div>

            <div className="space-y-4">
              <LiveAlertsPanel
                incidents={incidents.filter((incident) => !dismissedAlertIds.has(incident.id))}
                onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
                onSelectIncident={setSelectedIncident}
                onClearAlerts={handleClearAlerts}
              />
              <DispatchQueue
                requests={dispatchRequests}
                canManage={hasAccess('dispatch_manage')}
                onUpdateStatus={handleUpdateDispatchStatus}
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
            <p className="mt-2 text-sm text-slate-300">Review live camera health, acknowledge incidents, and flag false alerts. The dispatcher assigns Police or Ambulance; only an administrator can resolve a case or refer it back.</p>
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
                onSimulateDetection={hasAccess('ai_lab') ? handleCameraTestDetection : undefined}
                laptopCameraStream={canBroadcastCurrentCamera ? broadcastCameraStream : undefined}
                laptopCameraError={canBroadcastCurrentCamera ? cameraBroadcastMessage : undefined}
              />
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <h3 className="text-sm font-bold text-slate-200">Opened incidents</h3>
                <div className="mt-4">
                  <IncidentTable
                    incidents={incidents.filter((incident) => incident.response_status !== 'resolved' && incident.response_status !== 'false_alarm')}
                    onSelectIncident={setSelectedIncident}
                    onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <LiveAlertsPanel
                incidents={incidents.filter((incident) => !dismissedAlertIds.has(incident.id))}
                onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
                onSelectIncident={setSelectedIncident}
                onClearAlerts={handleClearAlerts}
              />
              <DispatchQueue
                requests={dispatchRequests}
                canManage={hasAccess('dispatch_manage')}
                onUpdateStatus={handleUpdateDispatchStatus}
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
              onClick={() => void fetchData()}
              className="rounded-xl border border-slate-700 bg-slate-900/70 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-[0.18em] text-slate-100 transition hover:border-slate-600 hover:bg-slate-800"
            >
              Refresh dashboard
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
              onSimulateDetection={hasAccess('ai_lab') ? handleCameraTestDetection : undefined}
              laptopCameraStream={canBroadcastCurrentCamera ? broadcastCameraStream : undefined}
              laptopCameraError={canBroadcastCurrentCamera ? cameraBroadcastMessage : undefined}
            />
          </div>

          <DispatchQueue
            requests={dispatchRequests}
            canManage={hasAccess('dispatch_manage')}
            onUpdateStatus={handleUpdateDispatchStatus}
          />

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
              onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
            />
          )}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-lg shadow-slate-950/20">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-200">Incident Security Report</h3>
              <p className="text-xs text-slate-400">Incident history, summary metrics, and dispatch accountability.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-[10px] uppercase tracking-[0.2em] text-slate-300">
                {adminReportRows.length} incidents
              </span>
              <button
                type="button"
                onClick={exportReportCsv}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                <FileDown className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={exportReportPdf}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                Export PDF
              </button>
            </div>
          </div>
          {reportExportError && (
            <p role="alert" className="mb-3 text-xs text-red-300">{reportExportError}</p>
          )}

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
        canDispatch={hasAccess('dispatch_request')}
        setActiveTab={(tab) => {
          if (hasAccess(tab)) setActiveTab(tab);
        }}
        wsConnected={wsConnected}
        unacknowledgedCount={unackCount}
        onEmergencyBroadcast={() => { void handleEmergencyBroadcast(); }}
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

      {canBroadcastCurrentCamera && cameraBroadcastMessage && (
        <div role="status" className="border-b border-blue-800 bg-blue-950/70 px-4 py-2 text-xs text-blue-200">
          {cameraBroadcastMessage}
        </div>
      )}

      {dataLoadError && (
        <div role="alert" className="flex items-center justify-between gap-4 border-b border-amber-800 bg-amber-950 px-4 py-2 text-xs text-amber-200">
          <span>{dataLoadError}</span>
          <button type="button" onClick={() => setDataLoadError(null)} className="text-amber-200 hover:text-white" aria-label="Dismiss data loading error">
            ✕
          </button>
        </div>
      )}

      {incidentActionError && (
        <div role="alert" className="flex items-center justify-between gap-4 border-b border-red-800 bg-red-950 px-4 py-2 text-xs text-red-200">
          <span>{incidentActionError}</span>
          <button type="button" onClick={() => setIncidentActionError(null)} className="text-red-200 hover:text-white" aria-label="Dismiss error">
            ✕
          </button>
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
              onSimulateDetection={hasAccess('ai_lab') ? handleCameraTestDetection : undefined}
              laptopCameraStream={canBroadcastCurrentCamera ? broadcastCameraStream : undefined}
              laptopCameraError={canBroadcastCurrentCamera ? cameraBroadcastMessage : undefined}
            />
          </div>
        )}

        {hasAccess('incidents') && activeTab === 'incidents' && (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-100">Incident Management Console</h2>
              <p className="text-xs text-slate-400">
                {hasAccess('acknowledge') || hasAccess('resolve')
                  ? 'Search, filter, acknowledge, and review incident response status'
                  : 'Read-only incident history. Open any incident to review its complete timeline.'}
              </p>
            </div>
            <IncidentTable
              incidents={incidents}
              onSelectIncident={setSelectedIncident}
              onAcknowledge={hasAccess('acknowledge') ? handleAcknowledge : undefined}
            />
          </div>
        )}

        {hasAccess('ai_lab') && activeTab === 'ai_lab' && (
          <AiSimulationPanel accessToken={accessToken || ''} cameras={cameras} onTriggerWebhook={handleTriggerWebhook} />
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
        onDispatch={handleIncidentDispatch}
        onFlagFalseAlarm={handleFlagFalseAlarm}
        onReferBack={handleReferBack}
        canAcknowledge={hasAccess('acknowledge')}
        canResolve={hasAccess('resolve')}
        canFlagFalseAlarm={hasAccess('flag_false_alarm')}
        canReferBack={hasAccess('refer_back')}
        // Only the dispatcher (Sara) assigns Police or Ambulance to an acknowledged incident.
        canDispatch={currentUser?.role_id === 3 && hasAccess('dispatch_request')}
        timeline={incidentTimeline}
        timelineLoading={incidentTimelineLoading}
        timelineError={incidentTimelineError}
        actionError={incidentActionError}
      />

      <footer className="bg-slate-900 border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        <p>Security Command Centre • Integrated Monitoring, Response & Incident Management Architecture</p>
      </footer>
    </div>
  );
}
