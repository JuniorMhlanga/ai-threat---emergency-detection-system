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

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set POSTGRES_PASSWORD to a strong local password in .env.
docker compose up --build
```

This starts:
- PostgreSQL database on port `5432` with the required schema and seed data.
- Application server on port `3000`.
- Monitoring and detection services for live security processing.

Access the platform at: `http://localhost:3000`

Compose runs its own PostgreSQL container. The backend uses `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` for that database; it does not use the local-process `DB_*` settings. If using the PostgreSQL server already configured in pgAdmin, use the local setup below instead.

---

Option 2: Local Manual Setup

1. Application & Interface
```powershell
# Run only if Node.js 20 is not installed; reopen PowerShell afterwards.
winget install --id OpenJS.NodeJS.20 --exact

# Install the JavaScript dependencies from the project root.
npm install

if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Keep DB_* set to the verified local database; this command does not overwrite .env.
# Use DATABASE_URL, or set DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD.
# Example for the included Docker database:
# DATABASE_URL=postgresql://threat_admin:threat_secure_password_123@localhost:5432/threat_detection_db

# Start the application
npm run dev
```

The application connects directly to PostgreSQL; **pgAdmin is a database administration client, not the database server**. In pgAdmin running on your computer, register a server using host `localhost`, port `5432`, and the database, username, and password in `.env`. If pgAdmin runs in Docker on the same Compose network, use host `postgres` instead of `localhost`. The backend connects to the Compose database using the `postgres` service name and the same `POSTGRES_*` credentials.

For an externally managed PostgreSQL server, the configured app user must be able to connect to the database, create/use objects in the `public` schema, and read and write the application tables. It also needs ownership or equivalent `ALTER TABLE` privileges because the server applies additive schema updates at startup.

#### Database connection verified

The local `.env` connection was tested on 2026-10-28 against `threat_detection_db` as `threat_admin`. The expected application tables were present; a database read, a transactional insert/read, and the schema-alteration permission used by startup migrations all succeeded. The test insert was rolled back. No credentials are recorded here. This confirms the direct/local database configuration at test time; it does not test the separate PostgreSQL container used by Docker Compose.

When PostgreSQL is configured, the server checks the connection at startup and prepares any missing tables before accepting requests. Camera, incident, dashboard, authentication, and audit-log reads/writes use PostgreSQL. If no database settings are supplied, the app explicitly runs in in-memory development mode; a configured but unavailable database prevents startup instead of silently switching modes. Do not run `schema.sql` against an existing database: it contains `DROP TABLE` statements. The Compose setup executes it only when initializing a fresh database volume. Changing `POSTGRES_PASSWORD` does not change the password stored in an already-initialized PostgreSQL volume; update the database user's password there as well or use a fresh development volume.

### Recommended next steps

For the currently verified pgAdmin-managed database:

1. Run `npm install` once if dependencies are not installed.
2. From the project root, run `npm run dev` and open `http://localhost:3000`.
3. Sign in with an account already provisioned in the database. For a newly initialized database, use one of the accounts listed on the login screen.
4. Configure real camera stream URLs before relying on live monitoring; the sample camera records use `laptop://default` placeholders.
5. To use automated detection, run the AI engine with a real camera/video source and a compatible model. Weapon detection remains disabled until a weapon-trained model is configured.
6. Configure valid Gemini or Twilio credentials only if you intend to use AI review or SMS/WhatsApp notifications; placeholder values do not enable those integrations.

Use `docker compose up --build` only when you want the complete containerized stack and its separate Compose PostgreSQL database. Set a real `POSTGRES_PASSWORD` in `.env` first. The external database credentials (`DB_*`) and Compose database credentials (`POSTGRES_*`) are independent.

### SMS and WhatsApp alerts (Twilio)

Detection events send SMS and WhatsApp alerts to the recipients configured for each channel. Copy the Twilio settings into your local `.env` file (or the deployment's secret/environment settings). The values below are format examples only: the credentials, sender numbers, recipient numbers, template SID, and URL are not real and must be replaced before sending:

```dotenv
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=replace_with_your_twilio_auth_token
TWILIO_PHONE_NUMBER=+12025550100
ALERT_SMS_RECIPIENTS=+12025550123,+12025550124
TWILIO_WHATSAPP_FROM=whatsapp:+12025550100
TWILIO_WHATSAPP_CONTENT_SID=HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
ALERT_WHATSAPP_RECIPIENTS=+12025550123
TWILIO_STATUS_CALLBACK_URL=https://your-public-host.example/api/alerts/twilio/status
```

Use a Twilio SMS-capable sender for `TWILIO_PHONE_NUMBER` and a WhatsApp-enabled Twilio sender for `TWILIO_WHATSAPP_FROM`. Recipient numbers must be in E.164 format, and WhatsApp recipients must have opted in. WhatsApp alerts use an approved Twilio Content template with these variables: `{{1}}` incident type, `{{2}}` severity, `{{3}}` camera location, `{{4}}` incident timestamp, and `{{5}}` incident ID. Twilio credentials and phone numbers are not included in source control; the Compose backend receives these settings from the root `.env` file.

`TWILIO_STATUS_CALLBACK_URL` is optional, but delivery updates require it to be a public HTTPS URL that Twilio can reach. For local development, expose the app through a secure tunnel and set the callback URL to that public address. Without a callback, the app records Twilio's initial message status but cannot track later delivery failures or confirmations. Failed or unconfigured sends are recorded as failed alerts with an error message; no message is sent until the required settings are configured. Both channels currently notify all configured recipients for each detection event.

#### Configure WhatsApp delivery

1. In Twilio, activate a WhatsApp sender. For a test, use the Twilio WhatsApp Sandbox and have each test recipient join it; for real use, configure an approved WhatsApp sender and approved message template.
2. Set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` from your Twilio account, `TWILIO_WHATSAPP_FROM` to the sender in `whatsapp:+<country-code-and-number>` format, and `TWILIO_WHATSAPP_CONTENT_SID` to the approved Content template SID.
3. Set `ALERT_WHATSAPP_RECIPIENTS` to one or more opted-in recipient numbers in E.164 format, separated by commas. Keep these values in the ignored local `.env`; do not commit or paste credentials into chat.
4. Restart the backend after editing `.env`. To trigger a test, submit a detection through the AI simulation or detection webhook. The dashboard's manual “Dispatch Alert” action does not send WhatsApp messages.

The current local `.env` has a WhatsApp recipient list, but the Twilio account credentials, WhatsApp sender, and Content template SID are still unset or example values. Replace those with active Twilio values before testing. If using the Sandbox, use the sender and recipient-join instructions shown in your Twilio Console.

#### Email notification status

Outbound email is **not implemented yet**. The `Email` channel in the database and sample alert data are not an email sender, and `SMTP_HOST` is currently only passed through Compose; application code does not use it. Email requires an email provider implementation (for example, Nodemailer with an SMTP relay), configuration for the SMTP host, port, TLS mode, username/password, sender address, and `ALERT_EMAIL_RECIPIENTS`, plus sending and recording email delivery results in the detection workflow. For Gmail, use an App Password with 2-Step Verification or an authorized Workspace SMTP relay, not your normal account password.

2. Processing Service

The AI Docker image uses Python 3.10. This version is required for the pinned YOLOv5 7.0.14 compatibility package used to load `models/model.pt`. The MediaPipe Pose Landmarker Lite task file is included at `models/pose_landmarker_lite.task`. The Python engine loads the root `.env` file.

On Windows, install Python 3.10 if needed, then create an isolated environment and install the pinned legacy YOLOv5 integration and AI dependencies:

```powershell
# Run only if Python 3.10 is not installed; reopen PowerShell afterwards.
winget install --id Python.Python.3.10 --exact

# From the project root, use Python 3.10 explicitly.
py -3.10 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r ai_engine\requirements.txt
```

Start the backend in one PowerShell window using `npm run dev`. In a second window, from the project root, start the AI engine:

```powershell
.\.venv\Scripts\python.exe ai_engine\main.py --webhook http://localhost:3000/api/detections/webhook
```

Set `AI_SOURCE` and `CAMERA_ID` in `.env`. For a network camera, set `AI_SOURCE` to its RTSP URL; for a local Python run, it can be a camera index or local video path. In Docker Compose, use a reachable RTSP URL; a camera index such as `0` refers to a camera inside the container, not the Windows host. `CAMERA_ID` must match an existing camera record in the database. You can override `AI_SOURCE` with `--source`.

The supplied `models/model.pt` checkpoint contains the weapon classes `pistol`, `rifle`, and `shotgun`. It is a legacy YOLOv5 checkpoint, so the engine now includes a YOLOv5 7.0.14 compatibility loader as a fallback to the current Ultralytics loader. Set `WEAPON_MODEL_PATH=/models/model.pt` in `.env` (this is the Compose default); local Python resolves that mounted-style path to the project's `models` directory. The model must be from a trusted source because PyTorch `.pt` checkpoints can contain executable Python objects. Legacy YOLOv5 support is intended for Python 3.10, matching the AI Docker image.

The bundled `ai_engine/yolov8n.pt` is a separate general COCO model, not weapon-trained weights. The detector only emits alerts for labels `firearm`, `gun`, `handgun`, `knife`, `pistol`, `rifle`, `shotgun`, or `weapon`; generic object classes are not treated as weapon detections. If loading fails, check the startup log for the Ultralytics and YOLOv5 loader errors.

The same model path works for local Python and Compose: local runs resolve `/models/<file>` to the project `models` folder, while Compose mounts that folder at `/models`. The Compose AI service reads `AI_SOURCE` from `.env` and loads the included pose model from the mounted folder. Fall detection is a posture heuristic built on pose landmarks; validate and tune it for the actual camera angle and environment before relying on alerts.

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
- `alerts`: `(id, incident_id, notification_channel, delivery_time, status, provider_message_sid, error_message)`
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
