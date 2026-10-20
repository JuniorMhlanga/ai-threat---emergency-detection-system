Integrated Security Monitoring & Emergency Response Platform

An executive-ready security operations platform designed to strengthen existing CCTV infrastructure and support faster response to safety incidents. The system monitors live camera streams, identifies potential security events through structured video analysis, logs incidents with supporting evidence, and helps teams coordinate response actions through a clear operational dashboard.

---

Core Capabilities

- Live Camera Monitoring: Tracks live surveillance feeds with clear incident overlays, event summaries, and continuous operational visibility.
- Threat Detection & Classification: Identifies suspicious objects and emergency events using structured video review tools while supporting careful assessment of each alert.
- Security Response Coordination: Enables staff to acknowledge incidents, escalate response actions, and record operational decisions from a single platform.
- Multi-Channel Alerting: Pushes immediate notifications across connected communication and monitoring channels to support rapid intervention.
- Evidence Review Workspace: Captures supporting imagery and incident context so response teams can assess severity, origin, and response actions quickly.
- Audit Trail & Decision Tracking: Maintains a structured record of security activity, incident ownership, dispatch actions, and system accountability.

---

Operational Architecture

1. Video Ingestion & Monitoring: Camera feeds are observed in real time and reviewed for unusual activity or risk indicators using the platform’s detection engine.
2. Incident Event Trigger: When a risk threshold is reached, the platform records the relevant incident details and forwards the event for review and response handling.
3. Operational Logging & Context: Detected events are stored with supporting metadata, camera references, severity, and response status for accountability.
4. Live Response Broadcast: Security teams receive live status updates through connected dashboard channels and alert notifications.
5. Response & Review Workflow: Operators investigate each event, assign ownership, confirm action, and maintain a clear audit trail for compliance and reporting.

---

Deployment & Setup

Option 1: Containerised Deployment

Ensure Docker and Docker Compose are installed, then run:

```bash
docker-compose up --build
```

This starts:
- PostgreSQL database on port `5432` with the required schema and seed data.
- Application server on port `3000`.
- Monitoring and detection services for live security processing.

Access the platform at: `http://localhost:3000`

---

Option 2: Local Manual Setup

1. Application & Interface
```bash
# Install project dependencies
npm install

# Add your PostgreSQL settings to .env before starting the app.
# Use DATABASE_URL, or set DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD.
# Example for the included Docker database:
# DATABASE_URL=postgresql://threat_admin:threat_secure_password_123@localhost:5432/threat_detection_db

# Start the application
npm run dev
```

The application connects directly to PostgreSQL; **pgAdmin is a database administration client, not the database server**. In pgAdmin, use the same host, port, database, and login details that you configure for the app. For the included Compose database, the local pgAdmin connection is `localhost:5432`, database `threat_detection_db`, user `threat_admin`. The example Compose credentials are for local development only.

When PostgreSQL is configured, the server checks the connection at startup and prepares any missing tables before accepting requests. Camera, incident, dashboard, authentication, and audit-log reads/writes use PostgreSQL. If no database settings are supplied, the app explicitly runs in in-memory development mode; a configured but unavailable database prevents startup instead of silently switching modes. Do not run `schema.sql` against an existing database: it contains `DROP TABLE` statements. The Compose setup executes it only when initializing a fresh database volume.

2. Processing Service
```bash
# Navigate to the monitoring engine folder
cd ai_engine

# Install required dependencies
pip install opencv-python numpy ultralytics mediapipe requests

# Configure WEAPON_MODEL_PATH to point to a weapon-trained Ultralytics model.
# Without one, weapon detection is disabled; generic object models and image
# shape heuristics are not used to raise weapon alerts.
# Run the monitoring service against a camera source or local video source.
python main.py --source 0 --webhook http://localhost:3000/api/detections/webhook --camera_id 1
```

For Docker Compose, place the weapon-trained model in the local `models` folder
and set `WEAPON_MODEL_PATH=/models/<model-file>` in `.env`. The model must expose
weapon class names such as `handgun`, `pistol`, `rifle`, `shotgun`, `knife`, or
`firearm`; general classes such as `person` are never reported as weapons.
Detection evidence is stored in PostgreSQL as text data, with a 20 MB maximum
per webhook event. For high-volume production use, move image bytes to dedicated
file or object storage and retain only the reference in PostgreSQL.

---

Data Model Overview

The PostgreSQL schema in `schema.sql` supports the platform’s core operational records:

- `roles`: `(id, name, description)`
- `users`: `(id, username, password_hash, role_id, created_at)`
- `cameras`: `(id, location, stream_url, status, created_at)`
- `incidents`: `(id, incident_type, timestamp, severity, camera_id, response_status)`
- `detections`: `(id, incident_id, model_name, confidence_score, metadata, evidence_image_path TEXT, created_at)`
- `alerts`: `(id, incident_id, notification_channel, delivery_time, status)`
- `alert_recipients`: `(id, alert_id, user_id, status)`
- `audit_logs`: `(id, user_id, action, details, timestamp)`

---

API Overview

Authentication
- `POST /api/auth/login`: Authenticates a user session for secure access.

Camera Management
- `GET /api/cameras`: Retrieves configured monitoring feeds.
- `POST /api/cameras`: Registers a new camera source.
- `PATCH /api/cameras/:id`: Updates camera operational status and health.

Incident Handling
- `GET /api/incidents`: Retrieves incident records with filtering options.
- `POST /api/detections/webhook`: Receives detection events from monitoring services.
- `PATCH /api/incidents/:id/acknowledge`: Marks an incident as acknowledged by operational staff.
- `PATCH /api/incidents/:id/resolve`: Resolves the case or marks it as false alarm.

Monitoring & Reporting
- `GET /api/dashboard/summary`: Retrieves operational metrics and system health overview.
- `POST /api/ai/analyze-frame`: Performs a review of uploaded footage or frame content for additional assessment.

---

Real-Time Event Protocol

Connect via WebSockets to `ws://localhost:3000`.

Outgoing Events:
- `NEW_THREAT_DETECTION`: Raised when a critical incident is detected and needs immediate attention.
- `INCIDENT_UPDATED`: Sent when an incident is acknowledged, updated, or resolved.
- `CAMERA_UPDATED`: Sent when a camera status or configuration changes.
