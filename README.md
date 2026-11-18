Integrated Security Monitoring & Emergency Response Platform

A prototype security-monitoring application that combines a React dashboard, an Express API, PostgreSQL persistence, a Python computer-vision service, and WebSocket incident updates. Features depend on configuring a real camera source, model dependencies, and external services; this project is not a certified or production-ready security system.

---

Core Capabilities

- Camera viewing: The browser can display the local webcam for seeded `laptop://default` camera entries. On login, `admin` and `officer_john` are prompted to allow camera access; with permission, the first active laptop camera sends JPEG frames to the AI engine. Other camera URLs are not played by the current browser UI; a browser-compatible stream integration (such as WebRTC or HLS) is needed to display them.
- AI detection: The Python engine can process a configured video source or the authenticated browser-camera frames supplied by `admin` and `officer_john`. It uses `models/model.pt` for `pistol`, `rifle`, and `shotgun`, plus the bundled `ai_engine/yolov8n.pt` COCO model for its `knife` class. These models cover different labels; a successful load does not establish detection accuracy. See [AI engine setup and verification](#ai-engine-setup-and-verification).
- Incident management: Detection webhook events can be stored in PostgreSQL (or temporary in-memory mode), reviewed, acknowledged, and resolved as false alarms or incidents. Each incident has a linked, chronological timeline. Manual test detections are simulations, not AI predictions.
- Live dashboard updates: The backend broadcasts incident and camera events over WebSockets after validating the user's dashboard permission.
- Evidence and audit: Detection payloads may include an evidence frame. Incident actions and selected system events are recorded in the audit log.
- Reporting: The administrator incident report can be downloaded as CSV or opened in the browser print dialog to print or save as PDF.
- Notifications: SMS and WhatsApp sending require valid Twilio configuration and recipients. Email alerts use the configured SMTP relay.
- Dispatch: Security officers acknowledge an incident and submit a Police or Ambulance request; dispatchers record when a responder is dispatched. A successful dispatch marks the incident `pending` until an administrator resolves it. Auditors can review incidents and their full timelines read-only. Dispatch status is an internal record only; this prototype does not contact real emergency services.

### Incident response roles and lifecycle

- **Security Officer:** acknowledges an unacknowledged incident and submits a Police or Ambulance request to the dispatcher queue. Security cannot resolve incidents.
- **Dispatcher:** views and manages requests, records a request as dispatched, and can update its en-route/completed status. A dispatch request must follow incident acknowledgement.
- **Admin:** reviews the incident timeline and is the only role permitted to resolve a case or mark it as a false alarm.
- **Auditor:** read-only access to the incident list, per-incident timeline, and audit log.

The incident status becomes `pending` when the dispatcher records a successful dispatch. The queue shows the responder type and dispatch status; the status does not mean an external agency was contacted.

---

Operational Architecture

1. Video input: The Python engine reads its configured local camera, video file, or reachable stream. In browser mode, authenticated `admin` and `officer_john` sessions stream the first active `laptop://` camera's frames to its private frame receiver. Browser camera access requires explicit permission and localhost or HTTPS.
2. Detection event: Weapon detections use supported weapon labels from the configured model; fall detections use a pose-based heuristic. The AI Lab and camera test buttons can also create simulated detections.
3. Incident recording: The backend validates the camera reference and stores incident, detection, evidence, and alert records in PostgreSQL when configured.
4. Dashboard update: WebSockets notify connected dashboards of new incidents and status changes.
5. Operator review: Security acknowledges incidents and submits responder requests. Dispatchers record the dispatch and track its progress; the case remains pending until an administrator resolves it. Every step is linked to the incident timeline. No external responder is contacted by this prototype.

---

Deployment & Setup

Option 1: Containerised Deployment

Ensure Docker and Docker Compose are installed, then run:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set POSTGRES_PASSWORD, JWT_SECRET, WEBHOOK_SECRET, and INITIAL_ADMIN_PASSWORD in .env.
# Generate each secret independently: python -c "import secrets; print(secrets.token_urlsafe(32))"
docker compose up --build
```

This starts:
- PostgreSQL database with the required schema and seed data, exposed on host port `5432` by default. If another PostgreSQL service already uses that port, set `POSTGRES_HOST_PORT=5433` in the shell before starting Compose.
- Application server on port `3000`.
- Private Python 3.14 GenAI service for authenticated Review Lab media analysis.
- Python AI service. It defaults to browser-fed mode, where authorized `admin` and `officer_john` sessions stream their permitted camera frames to the engine. To use a separate source instead, set `AI_SOURCE` to a source reachable from the container and make sure `CAMERA_ID` matches a database camera. A camera index such as `0` refers to a camera inside the container, not the Windows host, and may not be available.

The Compose stack starting successfully does not by itself confirm that the model loaded or detection is working. Check the `ai_engine` container logs for model errors and the dashboard's camera-broadcast status before relying on live detections.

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
2. From the project root, run `npm run dev` and open `http://localhost:3000`. If running the AI engine locally, configure the same `WEBHOOK_SECRET` in `.env`.
3. Sign in with an account already provisioned in the database. The isolated development seed uses `admin` / `admin123`; do not use these credentials in a shared or production deployment.
4. Configure real camera stream URLs before relying on live monitoring; the sample camera records use `laptop://default` placeholders.
5. To verify both bundled detection models load and run inference, activate the Python 3.10 environment and run `.\.venv-ai\Scripts\python.exe ai_engine\main.py --check-model`. The engine uses `models/model.pt` for weapon classes and automatically loads `ai_engine/yolov8n.pt` as a knife-only supplement. `WEAPON_MODEL_PATH` can override the weapon checkpoint. Run the normal engine command with a real camera/video source for live processing.
6. Configure valid Gemini, Twilio, or SMTP credentials only if you intend to use the corresponding integrations; placeholder values do not enable those integrations.

Use `docker compose up --build` only when you want the complete containerized stack and its separate Compose PostgreSQL database. Set a real `POSTGRES_PASSWORD`, `JWT_SECRET`, `WEBHOOK_SECRET`, and `INITIAL_ADMIN_PASSWORD` in `.env` first. Production requires independent JWT and webhook secrets of at least 32 characters. On first startup, `INITIAL_ADMIN_PASSWORD` replaces any bundled demo password; other bundled demo users are disabled. The external database credentials (`DB_*`) and Compose database credentials (`POSTGRES_*`) are independent.

### Gemini integration

Uploaded image/video review runs through a private Python GenAI service using `genai.Client(api_key=...)`. The Express backend retains authentication, permissions, upload validation, and response validation, then forwards media to this service. The Python service uses a separate Python 3.14 environment from the Python 3.10 YOLOv5 vision engine. The upstream `python-genai-main` SDK source folder is not required at runtime; `google-genai` is installed from PyPI using `genai_service/requirements.txt`.

For local development:

1. Set a valid `GEMINI_API_KEY` in the root `.env`, choose `GEMINI_MODEL` if needed, and set a random `GENAI_SERVICE_TOKEN` shared by the Express backend and Python service. Generate a token with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Keep both secrets out of Git.
2. Create and install the isolated Python 3.14 service environment:

   ```powershell
   py -3.14 -m venv .venv-genai
   .\.venv-genai\Scripts\python.exe -m pip install -r genai_service\requirements.txt
   ```

3. In one terminal run `.\.venv-genai\Scripts\python.exe genai_service\main.py`; in another, run `npm run dev`. The service listens on port `8001` for local development.
4. Sign in with an account allowed to access the Review Lab, upload a supported image or video smaller than 14 MB, and run the review.

The Express endpoint is `POST /api/ai/analyze-frame`. The internal Python service accepts requests only with the shared bearer token and should not be exposed publicly. In Docker Compose it stays on the private Compose network; `docker compose up --build` starts the service alongside the backend. A missing or placeholder Gemini key returns a configuration error. Gemini media review is distinct from live weapon detection and does not replace the Python 3.10 YOLO/MediaPipe engine.

When a review detects a supported threat, the incident stores the exact uploaded image as evidence. For video uploads, the browser captures a JPEG frame at the video's midpoint and stores it with the incident. If it cannot capture that frame, the incident is not created and the Review Lab reports the error. This applies to Review Lab incidents; manual simulation events do not include captured evidence.

### SMS and WhatsApp alerts (Twilio)

Detection events can send SMS and WhatsApp alerts when the corresponding Twilio credentials, sender, and recipient settings are valid. Copy the Twilio settings into your local `.env` file (or the deployment's secret/environment settings). The values below are format examples only: the credentials, sender numbers, recipient numbers, template SID, and URL are not real and must be replaced before sending:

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

Before presenting notifications as operational, verify a test message reaches an opted-in recipient and confirm its delivery status. Do not expose `.env` values in screenshots, source control, or a presentation.

#### Email notification status

Each detection event sends an email alert to every address in `ALERT_EMAIL_RECIPIENTS` when SMTP is configured. The message includes the incident type, severity, camera location, timestamp, and incident ID. Email times are converted from the stored UTC timestamp to `INCIDENT_TIME_ZONE` (default `Africa/Johannesburg`) and include the timezone label. Incident timestamps remain stored in UTC. Email delivery attempts and failures are recorded in the incident's `alerts` rows. A `sent` status means the SMTP server accepted the message; it does not confirm delivery to the recipient's inbox.

Configure these values in `.env` for local runs and restart the backend after changes:

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-sender@gmail.com
SMTP_PASSWORD=your-provider-app-password
SMTP_FROM=your-sender@gmail.com
ALERT_EMAIL_RECIPIENTS=recipient@example.com
```

For port 587, set `SMTP_SECURE=false` to use required STARTTLS. For implicit TLS, use the provider's SSL port (commonly 465) and set `SMTP_SECURE=true`. Gmail requires an App Password with 2-Step Verification or an authorized Workspace SMTP relay, not your normal account password. Gmail App Passwords formatted with spaces are normalized by the application. In Docker Compose, the backend receives all of these values from the root `.env`; rebuild/recreate the backend after changing the configuration. If SMTP or recipients are missing or invalid, the app records a failed Email alert instead of silently skipping the channel.

### AI engine setup and verification

The AI Docker image uses Python 3.10. This version is required for the pinned YOLOv5 7.0.14 compatibility package used to load `models/model.pt`. The MediaPipe Pose Landmarker Lite task file is included at `models/pose_landmarker_lite.task`. The Python engine loads the root `.env` file.

On Windows, install Python 3.10 if needed, then create an isolated environment and install the pinned legacy YOLOv5 integration and AI dependencies:

```powershell
# Run only if Python 3.10 is not installed; reopen PowerShell afterwards.
winget install --id Python.Python.3.10 --exact

# From the project root, use Python 3.10 explicitly.
py -3.10 -m venv .venv-ai
.\.venv-ai\Scripts\python.exe -m pip install --upgrade pip
.\.venv-ai\Scripts\python.exe -m pip install -r ai_engine\requirements.txt
```

Start the backend in one PowerShell window using `npm run dev`. In a second window, from the project root, start the AI engine:

```powershell
.\.venv-ai\Scripts\python.exe ai_engine\main.py --webhook http://localhost:3000/api/detections/webhook
```

Set `AI_SOURCE` and `CAMERA_ID` in `.env`. For a network camera, set `AI_SOURCE` to its RTSP URL; for a local Python run, it can be a camera index or local video path. In Docker Compose, use a reachable RTSP URL; a camera index such as `0` refers to a camera inside the container, not the Windows host. `CAMERA_ID` must match an existing camera record in the database. You can override `AI_SOURCE` with `--source`.

The browser-camera broadcast is enabled only for `admin` and `officer_john`. After login, allow browser camera access; the dashboard shows whether frames are reaching the AI engine. The first active camera configured with a `laptop://` URL is used. When running locally, the AI engine must be running alongside the backend, use the same `WEBHOOK_SECRET`, and listen on `AI_STREAM_HOST`/`AI_STREAM_PORT` (defaults: `127.0.0.1:8002`); the backend forwards frames to `AI_STREAM_URL` (default: `http://127.0.0.1:8002`). `AI_SOURCE=browser` leaves camera capture to the browser; set `AI_SOURCE` to an RTSP URL, video file, or local camera index to keep using a separately configured source. Avoid opening the same physical webcam in both browser and Python capture modes.

The supplied `models/model.pt` checkpoint contains the weapon classes `pistol`, `rifle`, and `shotgun`. It was saved with the YOLOv7 architecture, including `MP`, `SPPCSPC`, `RepConv`, `ImplicitA`, `ImplicitM`, and `IDetect`. The matching model and utility modules from WongKinYiu/yolov7 revision `a207844b1ce82d204ab36d87d496728d3d2348e7` are vendored under `ai_engine/models` and `ai_engine/utils`; their GPL-3.0 license is included at `ai_engine/models/YOLOV7-LICENSE.md`. The live engine also loads `ai_engine/yolov8n.pt` to detect its COCO `knife` class, while retaining `models/model.pt` for the supported firearm labels. Set `KNIFE_MODEL_PATH` to use a separate knife checkpoint (for example, `/models/knife.pt` in Compose); the models folder is mounted read-only at `/models`. Knife detections use `CONF_THRESHOLD_KNIFE` (default `0.50`); adjust it against representative footage, since lowering the threshold can increase false positives. Pointing `WEAPON_MODEL_PATH` at `yolov8n.pt` alone would replace, not supplement, the firearm checkpoint. Run `.\.venv-ai\Scripts\python.exe ai_engine\main.py --check-model` to load both detectors and run test-frame inference. A passing check verifies compatibility and execution, not detection accuracy. PyTorch `.pt` checkpoints can contain executable Python objects, so load only trusted files.

The bundled `ai_engine/yolov8n.pt` is a general COCO model, not a weapon-specific model; live inference uses it only for the COCO `knife` class. The detector emits alerts for labels `firearm`, `gun`, `handgun`, `knife`, `pistol`, `rifle`, `shotgun`, or `weapon`; generic object classes are not treated as weapon detections. Both models run on each frame, so check performance and false positives with representative, safely obtained footage before relying on alerts.

The same model path works for local Python and Compose: local runs resolve `/models/<file>` to the project `models` folder, while Compose mounts that folder at `/models`. The Compose AI service reads `AI_SOURCE` from `.env` and loads the included pose model from the mounted folder. Fall detection is a posture heuristic built on pose landmarks; validate and tune it for the actual camera angle and environment before relying on alerts.

#### Train a YOLOv8 weapon detector

The labeled dataset in `models/dataset_merged` has one `Weapon` class and train/validation/test splits. Its `data.yaml` resolves image paths relative to its own directory. The supplied `ai_engine/yolov8n.pt` is used as the default COCO knife detector and as a general pretrained initialization; the trained checkpoint is a separate YOLOv8 detector.

Training requires a CUDA-enabled PyTorch installation and an available NVIDIA GPU. Check GPU availability with:

```powershell
.\.venv-ai\Scripts\python.exe -c "import torch; print(torch.cuda.is_available())"
```

From the project root, train and validate the model with:

```powershell
.\.venv-ai\Scripts\yolo.exe detect train model=ai_engine\yolov8n.pt data=models\dataset_merged\data.yaml epochs=100 imgsz=640 device=0 project=models name=weapon-yolov8
.\.venv-ai\Scripts\yolo.exe detect val model=models\weapon-yolov8\weights\best.pt data=models\dataset_merged\data.yaml split=test device=0
```

After training and reviewing the test metrics, set `WEAPON_MODEL_PATH=/models/weapon-yolov8/weights/best.pt` in `.env` and restart the AI engine (or recreate the Compose `ai_engine` service). Keep the existing checkpoint configured until the new `best.pt` exists and passes `--check-model`; otherwise weapon detection will be unavailable. This dataset labels weapons as one class and does not establish reliable detection of every weapon type or camera condition. Validate with representative, safely obtained footage before operational use.

Detection evidence is stored in PostgreSQL as text data, with a 20 MB maximum
per webhook event. For high-volume production use, move image bytes to dedicated
file or object storage and retain only the reference in PostgreSQL.

#### Current model verification status

The checkpoint metadata identifies `pistol`, `rifle`, and `shotgun` classes, but labels alone do not prove accurate detection. The loader check verifies that the vendored YOLOv7 architecture can execute inference on a test frame; use representative, safely obtained footage and assess false positives/negatives before relying on alerts.

After installing the Python 3.10 AI dependencies, run:

```powershell
.\.venv-ai\Scripts\python.exe ai_engine\main.py --check-model
```

After a compatible checkpoint is installed, the check must report `Weapon model check passed` and list the supported labels. It runs inference on a blank test frame to confirm the loader and prediction call work; it does not measure detection accuracy. Accuracy and false positives still need to be evaluated on representative, authorized footage. Only load trusted `.pt` files because PyTorch checkpoints can contain executable objects.

---

Data Model Overview

The PostgreSQL schema in `schema.sql` supports the platform’s core operational records:

- `roles`: `(id, name, description)`
- `users`: `(id, username, password_hash, role_id, created_at)`
- `cameras`: `(id, location, stream_url, status, created_at)`
- `incidents`: `(id, incident_type, timestamp, severity, camera_id, response_status, acknowledged_by, acknowledged_at)`
- `detections`: `(id, incident_id, model_name, confidence_score, metadata, evidence_image_path TEXT, created_at)`
- `alerts`: `(id, incident_id, notification_channel, delivery_time, status, provider_message_sid, error_message)`
- `alert_recipients`: `(id, alert_id, user_id, status)`
- `audit_logs`: `(id, user_id, incident_id, action, details, timestamp)`
- `dispatch_requests`: `(id, incident_id, responder_type, status, requested_by, handled_by, notes, created_at, updated_at)`

---

API Overview

Authentication
- `POST /api/auth/login`: Authenticates a user and creates an eight-hour server-tracked session.
- `POST /api/auth/logout`: Revokes the authenticated session; its API and WebSocket access ends immediately.

The browser does not persist login credentials between page loads. Logging out revokes the server session, and returning to a cached page through browser Back requires signing in again.

Camera Management
- `GET /api/cameras`: Retrieves configured monitoring feeds.
- `POST /api/cameras`: Registers a new camera source.
- `PATCH /api/cameras/:id`: Updates camera operational status and health.
- `POST /api/cameras/:id/frame`: For authorized `admin` and `officer_john` sessions, forwards one JPEG frame from an active `laptop://` camera to the private AI engine receiver. Frames are transient; detections and evidence are recorded through the existing detection webhook.

Incident Handling
- `GET /api/incidents`: Retrieves incident records with filtering options.
- `GET /api/incidents/:id/timeline`: Retrieves the chronological, read-only event history for authorized incident viewers, including auditors.
- `POST /api/detections/webhook`: Receives detection events from monitoring services.
- `PATCH /api/incidents/:id/acknowledge`: Marks an unacknowledged incident as acknowledged by Security.
- `PATCH /api/incidents/:id/resolve`: Resolves the case or marks it as a false alarm; Admin-only.

Dispatch
- `GET /api/dispatch`: Returns the shared dispatch queue to Security, dispatchers, and admins.
- `POST /api/dispatch`: Allows Security to submit an acknowledged incident's Police or Ambulance request.
- `PATCH /api/dispatch/:id`: Allows dispatchers to record a request as dispatched, en route, completed, or cancelled. Marking it dispatched sets its incident status to pending.
  Dispatch-request records are created automatically at startup for existing PostgreSQL databases; `schema.sql` also includes the table for fresh installations.

Monitoring & Reporting
- `GET /api/dashboard/summary`: Retrieves operational metrics and system health overview.
- The administrator incident report includes a CSV download and a print-ready PDF flow; use the browser's print dialog to save the report as a PDF.
- `POST /api/ai/analyze-frame`: Performs a review of uploaded footage or frame content for additional assessment.

---

Real-Time Event Protocol

Connect via WebSockets to `ws://localhost:3000`. Send an `AUTH` message containing the login token immediately after connecting; unauthenticated clients are closed, and only authenticated users with dashboard access receive events.

Outgoing Events:
- `NEW_THREAT_DETECTION`: Raised to admin, security officer, and dispatcher dashboards when a critical incident is detected.
- `DISPATCH_REQUESTED`: Sent to dispatch-authorized operations dashboards when a responder is requested.
- `DISPATCH_UPDATED`: Sent when a dispatcher or admin changes a request's status.
- `INCIDENT_UPDATED`: Sent when an incident is acknowledged, updated, or resolved.
- `CAMERA_UPDATED`: Sent when a camera status or configuration changes.

---

## Development checks

Run these from the project root:

```powershell
npm test
npm run lint
npm run build
.\.venv-ai\Scripts\python.exe -B -m unittest discover -s tests -p test_ai_engine.py -v
.\.venv-genai\Scripts\python.exe -B -m unittest discover -s tests -p test_genai_service.py -v
```

The Python tests cover mocked weapon/knife-model result handling and the fall-detection pose path. They do not prove detection accuracy; use the `--check-model` command above to load both bundled detectors and run inference on a test frame.

## Demo and deployment limitations

- Replace seeded `laptop://default` camera entries with your approved sources. Browser broadcast uses the local webcam of a logged-in `admin` or `officer_john`; it does not connect to physical CCTV feeds on its own.
- Use a reachable video source for AI inference and a matching `CAMERA_ID`. Configure a separate stream bridge if you need RTSP displayed in the browser.
- Label manual AI Lab and camera test events as simulations.
- Dispatch requests are stored and routed to the in-app dispatcher queue, but do not contact real Police/Ambulance services; integrate and verify an approved external system before operational use.
- SMS/WhatsApp require valid provider configuration. Email alerts are implemented but require working SMTP credentials and recipients; verify delivery before presenting notifications as operational.
- Seeded demo accounts use shared example credentials and are for isolated local demonstrations only. Change or remove them before any shared or public deployment.
- The project has not been validated as a production or safety-critical system. Test model accuracy, false positives, camera connectivity, notification delivery, access controls, and recovery behavior before operational use.
