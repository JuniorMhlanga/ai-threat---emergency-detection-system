-- =============================================================================
-- AI-Based Integrated Monitoring System for Real-Time Threat & Emergency Detection
-- Database Schema (PostgreSQL DDl) & Initial Seed Data
-- =============================================================================

DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS alert_recipients CASCADE;
DROP TABLE IF EXISTS alerts CASCADE;
DROP TABLE IF EXISTS dispatch_requests CASCADE;
DROP TABLE IF EXISTS detections CASCADE;
DROP TABLE IF EXISTS incidents CASCADE;
DROP TABLE IF EXISTS cameras CASCADE;
DROP TABLE IF EXISTS users CASCADE;
DROP TABLE IF EXISTS roles CASCADE;

-- -----------------------------------------------------------------------------
-- 1. Roles Table
-- -----------------------------------------------------------------------------
CREATE TABLE roles (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT
);

-- -----------------------------------------------------------------------------
-- 2. Users Table
-- -----------------------------------------------------------------------------
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 3. Cameras Table
-- -----------------------------------------------------------------------------
CREATE TABLE cameras (
    id SERIAL PRIMARY KEY,
    location VARCHAR(255) NOT NULL,
    stream_url VARCHAR(500) NOT NULL,
    status VARCHAR(50) NOT NULL CHECK (status IN ('active', 'offline', 'maintenance', 'warning')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 4. Incidents Table
-- -----------------------------------------------------------------------------
CREATE TABLE incidents (
    id SERIAL PRIMARY KEY,
    incident_type VARCHAR(100) NOT NULL, -- e.g., 'Weapon Detected', 'Fall/Collapse', 'Fire Hazard', 'Unauthorized Entry'
    timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    severity VARCHAR(50) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
    camera_id INTEGER NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    response_status VARCHAR(50) NOT NULL CHECK (response_status IN ('unacknowledged', 'acknowledged', 'pending', 'in_progress', 'resolved', 'false_alarm')) DEFAULT 'unacknowledged',
    acknowledged_by VARCHAR(100),
    acknowledged_at TIMESTAMP WITH TIME ZONE
);

-- -----------------------------------------------------------------------------
-- 5. Detections Table
-- -----------------------------------------------------------------------------
CREATE TABLE detections (
    id SERIAL PRIMARY KEY,
    incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    model_name VARCHAR(100) NOT NULL, -- e.g., 'YOLOv8x-Weapon', 'PoseNet-FallDetect', 'MediaPipe-Action'
    confidence_score DOUBLE PRECISION NOT NULL,
    metadata JSONB, -- Stores bounding boxes [{x1,y1,x2,y2,label,conf}], keypoints, frame_number, etc.
    evidence_image_path TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 6. Alerts Table
-- -----------------------------------------------------------------------------
CREATE TABLE alerts (
    id SERIAL PRIMARY KEY,
    incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    notification_channel VARCHAR(50) NOT NULL CHECK (notification_channel IN ('SMS', 'Email', 'WhatsApp', 'Push', 'Webhook')),
    delivery_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(50) NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'failed')) DEFAULT 'sent',
    provider_message_sid VARCHAR(64),
    error_message TEXT
);
CREATE UNIQUE INDEX alerts_provider_message_sid_idx
    ON alerts(provider_message_sid) WHERE provider_message_sid IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 7. Alert Recipients Table
-- -----------------------------------------------------------------------------
CREATE TABLE alert_recipients (
    id SERIAL PRIMARY KEY,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(50) NOT NULL CHECK (status IN ('sent', 'read', 'failed')) DEFAULT 'sent'
);

-- -----------------------------------------------------------------------------
-- 8. Audit Logs Table
-- -----------------------------------------------------------------------------
CREATE TABLE audit_logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    incident_id INTEGER REFERENCES incidents(id) ON DELETE SET NULL,
    action VARCHAR(255) NOT NULL,
    details TEXT,
    timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE dispatch_requests (
    id SERIAL PRIMARY KEY,
    incident_id INTEGER REFERENCES incidents(id) ON DELETE SET NULL,
    responder_type VARCHAR(20) NOT NULL CHECK (responder_type IN ('Police', 'Ambulance')),
    status VARCHAR(20) NOT NULL CHECK (status IN ('requested', 'assigned', 'dispatched', 'en_route', 'completed', 'cancelled')) DEFAULT 'requested',
    requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =============================================================================
-- INDEXES FOR PERFORMANCE & QUERY OPTIMIZATION
-- =============================================================================
CREATE INDEX idx_incidents_timestamp ON incidents(timestamp DESC);
CREATE INDEX idx_incidents_camera_id ON incidents(camera_id);
CREATE INDEX idx_incidents_response_status ON incidents(response_status);
CREATE INDEX idx_detections_incident_id ON detections(incident_id);
CREATE INDEX idx_alerts_incident_id ON alerts(incident_id);
CREATE INDEX idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
CREATE INDEX audit_logs_incident_id_idx ON audit_logs(incident_id);
CREATE INDEX dispatch_requests_created_at_idx ON dispatch_requests(created_at DESC);
CREATE INDEX dispatch_requests_status_idx ON dispatch_requests(status);

-- =============================================================================
-- INITIAL SEED DATA
-- =============================================================================

-- 1. Roles Seed
INSERT INTO roles (id, name, description) VALUES
(1, 'Super Admin', 'Full system control, rule configuration, and security management'),
(2, 'Security Officer', 'Monitors live feeds, acknowledges incidents, and submits responder requests to dispatch'),
(3, 'Dispatcher', 'Coordinates emergency response teams and field personnel'),
(4, 'Auditor', 'Read-only access for compliance and audit logging');

-- Reset Sequence for Roles
SELECT setval('roles_id_seq', (SELECT MAX(id) FROM roles));

-- 2. Development seed users (Password: 'admin123'; production startup replaces this hash)
INSERT INTO users (id, username, password_hash, role_id) VALUES
(1, 'admin', '$2a$10$PgCXvCdV43NnZHO6Q8Ho/.QUruJuZA5PoP2n3wl5GdMj5v4Ny78p.', 1),
(2, 'officer_john', '$2a$10$PgCXvCdV43NnZHO6Q8Ho/.QUruJuZA5PoP2n3wl5GdMj5v4Ny78p.', 2),
(3, 'dispatcher_sara', '$2a$10$PgCXvCdV43NnZHO6Q8Ho/.QUruJuZA5PoP2n3wl5GdMj5v4Ny78p.', 3);

SELECT setval('users_id_seq', (SELECT MAX(id) FROM users));

-- 3. Cameras Seed
INSERT INTO cameras (id, location, stream_url, status) VALUES
-- Cam 1: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(1, 'Main Entrance Lobby Gate A', 'laptop://default', 'active'),
-- Cam 2: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(2, 'West Parking Structure - Level 2', 'laptop://default', 'active'),
-- Cam 3: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(3, 'Server Room Corridor South', 'laptop://default', 'active'),
-- Cam 4: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(4, 'Executive Floor Elevators', 'laptop://default', 'active'),
-- Cam 5: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(5, 'Loading Dock East Wing', 'laptop://default', 'active'),
-- Cam 6: Replace laptop://default with this camera's browser-compatible stream URL when connected.
(6, 'Perimeter Fence - North Corridor', 'laptop://default', 'active');

SELECT setval('cameras_id_seq', (SELECT MAX(id) FROM cameras));

-- 4. Incidents Seed
INSERT INTO incidents (id, incident_type, timestamp, severity, camera_id, response_status) VALUES
(101, 'Weapon Detected', CURRENT_TIMESTAMP - INTERVAL '12 minutes', 'CRITICAL', 1, 'unacknowledged'),
(102, 'Fall/Collapse', CURRENT_TIMESTAMP - INTERVAL '35 minutes', 'HIGH', 2, 'acknowledged'),
(103, 'Weapon Detected', CURRENT_TIMESTAMP - INTERVAL '2 hours', 'CRITICAL', 3, 'resolved'),
(104, 'Fall/Collapse', CURRENT_TIMESTAMP - INTERVAL '5 hours', 'MEDIUM', 4, 'resolved'),
(105, 'Unauthorized Entry', CURRENT_TIMESTAMP - INTERVAL '1 day', 'LOW', 5, 'false_alarm');

SELECT setval('incidents_id_seq', (SELECT MAX(id) FROM incidents));

-- 5. Detections Seed
INSERT INTO detections (id, incident_id, model_name, confidence_score, metadata, evidence_image_path) VALUES
(1, 101, 'YOLOv8x-Weapon', 0.942, '{"bbox": [240, 180, 360, 290], "label": "Handgun", "cls_id": 0, "fps": 29.8, "frame_id": 1420}', '/evidence/evt_101_weapon.jpg'),
(2, 102, 'PoseNet-FallDetect', 0.887, '{"skeleton": "vertical_axis_delta_gt_70deg", "duration_sec": 4.2, "keypoints_dropped": 12, "fps": 30.0}', '/evidence/evt_102_fall.jpg'),
(3, 103, 'YOLOv8x-Weapon', 0.965, '{"bbox": [110, 210, 280, 310], "label": "Automatic Rifle", "cls_id": 1, "fps": 28.5, "frame_id": 8920}', '/evidence/evt_103_rifle.jpg'),
(4, 104, 'PoseNet-FallDetect', 0.821, '{"skeleton": "sudden_acceleration_z_axis", "duration_sec": 3.1, "fps": 29.2}', '/evidence/evt_104_fall.jpg'),
(5, 105, 'YOLOv8x-Human', 0.810, '{"bbox": [50, 60, 200, 400], "label": "Person", "zone": "restricted_area"}', '/evidence/evt_105_boundary.jpg');

SELECT setval('detections_id_seq', (SELECT MAX(id) FROM detections));

-- 6. Alerts Seed
INSERT INTO alerts (id, incident_id, notification_channel, delivery_time, status) VALUES
(1, 101, 'SMS', CURRENT_TIMESTAMP - INTERVAL '11 minutes', 'sent'),
(2, 101, 'Email', CURRENT_TIMESTAMP - INTERVAL '11 minutes', 'delivered'),
(3, 102, 'WhatsApp', CURRENT_TIMESTAMP - INTERVAL '34 minutes', 'delivered'),
(4, 103, 'SMS', CURRENT_TIMESTAMP - INTERVAL '1 hour 59 minutes', 'delivered');

SELECT setval('alerts_id_seq', (SELECT MAX(id) FROM alerts));

-- 7. Alert Recipients Seed
INSERT INTO alert_recipients (id, alert_id, user_id, status) VALUES
(1, 1, 2, 'sent'),
(2, 2, 1, 'sent'),
(3, 3, 2, 'read'),
(4, 4, 3, 'read');

SELECT setval('alert_recipients_id_seq', (SELECT MAX(id) FROM alert_recipients));

-- 8. Audit Logs Seed
INSERT INTO audit_logs (id, user_id, action, details, timestamp) VALUES
(1, 1, 'SYSTEM_BOOT', 'AI Threat Detection Core Engine initialized. Webhook listening on /api/detections/webhook', CURRENT_TIMESTAMP - INTERVAL '2 days'),
(2, 2, 'INCIDENT_ACKNOWLEDGE', 'Security Officer John acknowledged Incident #102 (Fall/Collapse in West Parking)', CURRENT_TIMESTAMP - INTERVAL '30 minutes'),
(3, 1, 'CAMERA_UPDATE', 'Camera #5 status updated to warning (low frame rate detected)', CURRENT_TIMESTAMP - INTERVAL '10 minutes');

SELECT setval('audit_logs_id_seq', (SELECT MAX(id) FROM audit_logs));
