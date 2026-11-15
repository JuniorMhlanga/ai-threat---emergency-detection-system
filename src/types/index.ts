export interface Role {
  id: number;
  name: string;
  description: string;
}

export interface User {
  id: number;
  username: string;
  role_id: number;
  role_name: string;
}

export interface Camera {
  id: number;
  location: string;
  stream_url: string;
  status: 'active' | 'offline' | 'maintenance' | 'warning';
  created_at: string;
}

export interface Detection {
  id: number;
  incident_id: number;
  model_name: string;
  confidence_score: number;
  metadata: {
    bbox?: number[];
    label?: string;
    skeleton?: string;
    duration_sec?: number;
    fps?: number;
    frame_id?: number;
  };
  evidence_image_path: string | null;
  created_at: string;
}

export interface Incident {
  id: number;
  incident_type: string;
  timestamp: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  camera_id: number;
  camera_location?: string;
  response_status: 'unacknowledged' | 'acknowledged' | 'pending' | 'in_progress' | 'resolved' | 'false_alarm';
  acknowledged_by?: string;
  acknowledged_at?: string;
  dispatch_responder_type?: ResponderType | null;
  dispatch_status?: DispatchStatus | null;
  detection?: Detection | null;
}

export interface Alert {
  id: number;
  incident_id: number;
  notification_channel: 'SMS' | 'Email' | 'WhatsApp' | 'Push' | 'Webhook';
  delivery_time: string;
  status: 'queued' | 'sent' | 'delivered' | 'failed';
  provider_message_sid?: string;
  error_message?: string;
}

export interface AuditLog {
  id: number;
  user_id: number | null;
  incident_id?: number | null;
  username?: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface IncidentTimelineEvent extends AuditLog {
  incident_id: number;
}

export type ResponderType = 'Police' | 'Ambulance';
export type DispatchStatus = 'requested' | 'assigned' | 'dispatched' | 'en_route' | 'completed' | 'cancelled';

export interface DispatchRequest {
  id: number;
  incident_id: number | null;
  incident_type: string | null;
  camera_location: string | null;
  responder_type: ResponderType;
  status: DispatchStatus;
  requested_by: number;
  requester_username: string;
  handled_by: number | null;
  handler_username: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface DashboardSummary {
  total_incidents: number;
  unacknowledged_incidents: number;
  active_alerts: number;
  active_cameras_count: number;
  total_cameras_count: number;
  system_health_pct: number;
  avg_response_time_minutes: number;
  incidents_by_severity: {
    CRITICAL: number;
    HIGH: number;
    MEDIUM: number;
    LOW: number;
  };
  incidents_by_type: Record<string, number>;
  recent_incidents: Incident[];
}
