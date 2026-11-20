import "dotenv/config";
import { randomBytes } from "crypto";
import express from "express";
import path from "path";
import http from "http";
import cors from "cors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Pool } from "pg";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createViteServer } from "vite";
import twilio from "twilio";
import { canAccess, canBroadcastCamera, ROLE_PERMISSIONS } from "./auth.js";
import { DISPATCH_STATUS_TRANSITIONS, isDispatchTransitionAllowed } from "./incidentWorkflow.js";
import { DEMO_PASSWORD_HASHES, isDemoPasswordHash } from "./demoCredentials.js";
import {
  createSmtpTransport,
  getSmtpConfigurationError,
  isValidEmailAddress,
  readSmtpSettings,
  sendIncidentEmail,
} from "./email.js";

declare global {
  namespace Express {
    interface Request {
      user: { id: number; username: string; role_id: number };
    }
  }
}

// Initialize Express & HTTP Server
const app = express();
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SECRET_PLACEHOLDER_PATTERN = /^(MY_|YOUR_|CHANGE_ME|CHANGEME|<.*>|replace_with)/i;
function configuredSecret(name: string, developmentFallback: string) {
  const value = process.env[name]?.trim();
  if (IS_PRODUCTION && (!value || value.length < 32 || SECRET_PLACEHOLDER_PATTERN.test(value))) {
    throw new Error(`${name} must be configured with a non-placeholder value of at least 32 characters in production.`);
  }
  if (!value) {
    console.warn(`[Security] ${name} is unset; using a development-only fallback. Do not expose this server.`);
    return developmentFallback;
  }
  return value;
}
const JWT_SECRET = configuredSecret("JWT_SECRET", "smart-cctv-dev-secret");
const WEBHOOK_SECRET = configuredSecret("WEBHOOK_SECRET", "ai_engine_secret_key");
const INITIAL_ADMIN_PASSWORD = process.env.INITIAL_ADMIN_PASSWORD?.trim();
if (IS_PRODUCTION && INITIAL_ADMIN_PASSWORD &&
  (INITIAL_ADMIN_PASSWORD.length < 12 || SECRET_PLACEHOLDER_PATTERN.test(INITIAL_ADMIN_PASSWORD))) {
  throw new Error("INITIAL_ADMIN_PASSWORD must be a non-placeholder value of at least 12 characters in production.");
}
const GENAI_SERVICE_URL = (process.env.GENAI_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
const GENAI_SERVICE_TOKEN = process.env.GENAI_SERVICE_TOKEN || "";
const AI_STREAM_URL = (process.env.AI_STREAM_URL || "http://127.0.0.1:8002").replace(/\/+$/, "");
const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID;
const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const TWILIO_STATUS_CALLBACK_URL = process.env.TWILIO_STATUS_CALLBACK_URL;
const SMTP_SETTINGS = readSmtpSettings(process.env);
const SMTP_CONFIGURATION_ERROR = getSmtpConfigurationError(SMTP_SETTINGS);
const SMTP_TRANSPORT = SMTP_CONFIGURATION_ERROR ? null : createSmtpTransport(SMTP_SETTINGS);
const MAX_REVIEW_UPLOAD_BYTES = 14 * 1024 * 1024;
const MAX_WEBHOOK_EVIDENCE_BYTES = 20 * 1024 * 1024;

// --- Auth rate limiting (in-memory, per IP+username) ---
const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 10;
type RateLimitEntry = { count: number; firstAttempt: number };
const authRateLimitMap = new Map<string, RateLimitEntry>();
function getAuthRateLimitKey(req: express.Request, username: string) {
  const ip = (req.ip || req.socket.remoteAddress || "unknown").toString();
  return `${ip}:${username.toLowerCase()}`;
}
function checkAuthRateLimit(req: express.Request, username: string): { allowed: boolean; retryAfterMs?: number } {
  const key = getAuthRateLimitKey(req, username);
  const now = Date.now();
  let entry = authRateLimitMap.get(key);
  if (!entry || now - entry.firstAttempt > AUTH_RATE_LIMIT_WINDOW_MS) {
    entry = { count: 1, firstAttempt: now };
    authRateLimitMap.set(key, entry);
    return { allowed: true };
  }
  entry.count++;
  if (entry.count > AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
    const retryAfterMs = AUTH_RATE_LIMIT_WINDOW_MS - (now - entry.firstAttempt);
    return { allowed: false, retryAfterMs: Math.max(retryAfterMs, 0) };
  }
  return { allowed: true };
}
const DB_HOST = process.env.DB_HOST || process.env.PGHOST;
const DB_PORT = process.env.DB_PORT || process.env.PGPORT || "5432";
const DB_NAME = process.env.DB_NAME || process.env.PGDATABASE;
const DB_USER = process.env.DB_USER || process.env.PGUSER;
const DB_PASSWORD = process.env.DB_PASSWORD || process.env.PGPASSWORD;
const DB_ENABLED = Boolean(
  process.env.DATABASE_URL ||
  process.env.USE_POSTGRES === "true" ||
  DB_HOST || process.env.DB_PORT || process.env.PGPORT ||
  DB_NAME || DB_USER || DB_PASSWORD
);
if (DB_ENABLED && !process.env.DATABASE_URL && (!DB_HOST || !DB_NAME || !DB_USER || !DB_PASSWORD)) {
  throw new Error("PostgreSQL is enabled but not fully configured. Set DATABASE_URL or DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD.");
}
const DATABASE_URL = process.env.DATABASE_URL || (
  DB_ENABLED
    ? `postgresql://${encodeURIComponent(DB_USER!)}:${encodeURIComponent(DB_PASSWORD!)}@${DB_HOST}:${DB_PORT}/${DB_NAME}`
    : undefined
);
const pool = DB_ENABLED ? new Pool({
  connectionString: DATABASE_URL,
  ...(process.env.DB_SSL === "true"
    ? { ssl: { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false" } }
    : {}),
}) : null;
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const activeSessions = new Map<string, number>();
if (IS_PRODUCTION && !pool) {
  throw new Error("PostgreSQL must be configured in production; in-memory demo accounts are development-only.");
}
if (pool) {
  pool.on("error", error => {
    console.error("[Database Error] Unexpected PostgreSQL pool error", error);
  });
}

app.use(cors());
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
});

app.use((err: any, req: any, res: any, next: any) => {
  console.error("[Server Error]", err);
  res.status(500).json({
    error: "Internal server error",
    message: process.env.NODE_ENV === "production" ? "The system encountered a server-side issue. Please retry shortly." : err.message,
  });
});

// =============================================================================
// IN-MEMORY DATA STORE (INITIALIZED WITH SEED DATA MATCHING schema.sql)
// =============================================================================

interface Role {
  id: number;
  name: string;
  description: string;
}

interface User {
  id: number;
  username: string;
  role_id: number;
  role_name: string;
  created_at: string;
}

interface Camera {
  id: number;
  location: string;
  stream_url: string;
  status: "active" | "offline" | "maintenance" | "warning";
  created_at: string;
}

interface Incident {
  id: number;
  incident_type: string;
  timestamp: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  camera_id: number;
  camera_location?: string;
  response_status: "unacknowledged" | "acknowledged" | "pending" | "in_progress" | "resolved" | "false_alarm";
  acknowledged_by?: string;
  acknowledged_at?: string;
  dispatch_responder_type?: ResponderType | null;
  dispatch_status?: DispatchStatus | null;
}

interface Detection {
  id: number;
  incident_id: number;
  model_name: string;
  confidence_score: number;
  metadata: any;
  evidence_image_path: string | null;
  created_at: string;
}

interface Alert {
  id: number;
  incident_id: number;
  notification_channel: "SMS" | "Email" | "WhatsApp" | "Push" | "Webhook";
  delivery_time: string;
  status: "queued" | "sent" | "delivered" | "failed";
  provider_message_sid?: string;
  error_message?: string;
}

type OutboundAlertChannel = "SMS" | "WhatsApp" | "Email";

interface OutboundAlert extends Alert {
  notification_channel: OutboundAlertChannel;
  recipient?: string;
}

interface AuditLog {
  id: number;
  user_id: number | null;
  incident_id?: number | null;
  username?: string;
  action: string;
  details: string;
  timestamp: string;
}

type ResponderType = "Police" | "Ambulance";
type DispatchStatus = "requested" | "assigned" | "dispatched" | "en_route" | "completed" | "cancelled";

interface DispatchRequest {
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

async function ensureDatabaseReady() {
  if (!pool) {
    return false;
  }

  await pool.query("SELECT 1");
  await pool.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL UNIQUE,
        description TEXT
      );

      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(100) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS cameras (
        id SERIAL PRIMARY KEY,
        location VARCHAR(255) NOT NULL,
        stream_url VARCHAR(500) NOT NULL,
        status VARCHAR(50) NOT NULL CHECK (status IN ('active', 'offline', 'maintenance', 'warning')),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id SERIAL PRIMARY KEY,
        incident_type VARCHAR(100) NOT NULL,
        timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        severity VARCHAR(50) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
        camera_id INTEGER NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
        response_status VARCHAR(50) NOT NULL CHECK (response_status IN ('unacknowledged', 'acknowledged', 'pending', 'in_progress', 'resolved', 'false_alarm')) DEFAULT 'unacknowledged'
      );

      CREATE TABLE IF NOT EXISTS detections (
        id SERIAL PRIMARY KEY,
        incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
        model_name VARCHAR(100) NOT NULL,
        confidence_score DOUBLE PRECISION NOT NULL,
        metadata JSONB,
        evidence_image_path TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id SERIAL PRIMARY KEY,
        incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
        notification_channel VARCHAR(50) NOT NULL CHECK (notification_channel IN ('SMS', 'Email', 'WhatsApp', 'Push', 'Webhook')),
        delivery_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        status VARCHAR(50) NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'failed')) DEFAULT 'sent',
        provider_message_sid VARCHAR(64),
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS alert_recipients (
        id SERIAL PRIMARY KEY,
        alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(50) NOT NULL CHECK (status IN ('sent', 'read', 'failed')) DEFAULT 'sent'
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        incident_id INTEGER REFERENCES incidents(id) ON DELETE SET NULL,
        action VARCHAR(255) NOT NULL,
        details TEXT,
        timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS dispatch_requests (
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
      CREATE INDEX IF NOT EXISTS dispatch_requests_created_at_idx ON dispatch_requests(created_at DESC);
      CREATE INDEX IF NOT EXISTS dispatch_requests_status_idx ON dispatch_requests(status);

      CREATE TABLE IF NOT EXISTS auth_sessions (
        id VARCHAR(64) PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        revoked_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions(user_id);
    `);

  await pool.query(`
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_by VARCHAR(100);
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMP WITH TIME ZONE;
    ALTER TABLE incidents DROP CONSTRAINT IF EXISTS incidents_response_status_check;
    ALTER TABLE incidents ADD CONSTRAINT incidents_response_status_check
      CHECK (response_status IN ('unacknowledged', 'acknowledged', 'pending', 'in_progress', 'resolved', 'false_alarm'));
    ALTER TABLE detections ALTER COLUMN evidence_image_path TYPE TEXT;
    ALTER TABLE alerts ADD COLUMN IF NOT EXISTS provider_message_sid VARCHAR(64);
    ALTER TABLE alerts ADD COLUMN IF NOT EXISTS error_message TEXT;
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS incident_id INTEGER REFERENCES incidents(id) ON DELETE SET NULL;
    ALTER TABLE dispatch_requests DROP CONSTRAINT IF EXISTS dispatch_requests_status_check;
    ALTER TABLE dispatch_requests ADD CONSTRAINT dispatch_requests_status_check
      CHECK (status IN ('requested', 'assigned', 'dispatched', 'en_route', 'completed', 'cancelled'));
    CREATE INDEX IF NOT EXISTS audit_logs_incident_id_idx ON audit_logs(incident_id);
    CREATE UNIQUE INDEX IF NOT EXISTS alerts_provider_message_sid_idx
      ON alerts(provider_message_sid) WHERE provider_message_sid IS NOT NULL;
  `);
  await pool.query(`
    UPDATE audit_logs
    SET incident_id = substring(details FROM 'Incident #([0-9]+)')::INTEGER
    WHERE incident_id IS NULL
      AND action IN ('INCIDENT_ACKNOWLEDGE', 'INCIDENT_RESOLVED', 'INCIDENT_FALSE_ALARM', 'DISPATCH_REQUESTED')
      AND details ~ 'Incident #[0-9]+';

    UPDATE audit_logs a
    SET incident_id = d.incident_id
    FROM dispatch_requests d
    WHERE a.incident_id IS NULL
      AND a.action = 'DISPATCH_STATUS_UPDATED'
      AND a.details ~* 'dispatch request #[0-9]+'
      AND d.id = substring(a.details FROM '(?i)dispatch request #([0-9]+)')::INTEGER
      AND d.incident_id IS NOT NULL;
  `);

  const roleCount = await pool.query('SELECT COUNT(*)::int AS count FROM roles');
  if (roleCount.rows[0].count === 0) {
    await pool.query(`
        INSERT INTO roles (id, name, description) VALUES
          (1, 'Super Admin', 'Full system control, rule configuration, and security management'),
          (2, 'Security Officer', 'Monitors live feeds, acknowledges incidents, and submits responder requests to dispatch'),
          (3, 'Dispatcher', 'Coordinates emergency response teams and field personnel'),
          (4, 'Auditor', 'Read-only access for compliance and audit logging');
      `);
  }
  await pool.query(
    "UPDATE roles SET description = $1 WHERE id = 2 AND name = 'Security Officer'",
    ["Monitors live feeds, acknowledges incidents, and submits responder requests to dispatch"]
  );

  const userCount = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  if (userCount.rows[0].count === 0) {
    if (IS_PRODUCTION && !INITIAL_ADMIN_PASSWORD) {
      throw new Error("Set INITIAL_ADMIN_PASSWORD before starting with an empty production database.");
    }
    const passwordHash = await bcrypt.hash(IS_PRODUCTION ? INITIAL_ADMIN_PASSWORD! : 'admin123', 10);
    if (IS_PRODUCTION) {
      await pool.query(
        'INSERT INTO users (username, password_hash, role_id) VALUES ($1, $2, 1)',
        ['admin', passwordHash]
      );
    } else {
      await pool.query(`
          INSERT INTO users (username, password_hash, role_id) VALUES
            ('admin', $1, 1),
            ('officer_john', $1, 2),
            ('dispatcher_sara', $1, 3),
            ('auditor_lee', $1, 4);
        `, [passwordHash]);
    }
  } else {
    const defaultPasswordCandidates = await pool.query(
      `SELECT id, username, password_hash FROM users
       WHERE password_hash = ANY($1::text[]) OR LOWER(username) = ANY($2::text[])`,
      [DEMO_PASSWORD_HASHES, ['admin', 'officer_john', 'dispatcher_sara', 'auditor_lee']]
    );
    const defaultPasswordUsers: Array<{ id: number; username: string }> = [];
    for (const user of defaultPasswordCandidates.rows) {
      if (await isDemoPasswordHash(user.password_hash)) {
        defaultPasswordUsers.push(user);
      }
    }
    if (defaultPasswordUsers.length > 0) {
      if (!INITIAL_ADMIN_PASSWORD) {
        if (IS_PRODUCTION) {
          throw new Error("The database still contains demo credentials. Set INITIAL_ADMIN_PASSWORD to replace them before production startup.");
        }
      }
      for (const user of defaultPasswordUsers) {
        const password = IS_PRODUCTION && user.username.toLowerCase() !== 'admin'
          ? randomBytes(32).toString('hex')
          : IS_PRODUCTION ? INITIAL_ADMIN_PASSWORD! : 'admin123';
        const passwordHash = await bcrypt.hash(password, 10);
        await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.id]);
      }
    }
  }

  const auditorRole = await pool.query("SELECT id FROM roles WHERE name = 'Auditor'");
  if (auditorRole.rows[0]) {
    const auditorUser = await pool.query("SELECT 1 FROM users WHERE username = 'auditor_lee'");
    if (auditorUser.rowCount === 0) {
      if (IS_PRODUCTION && !INITIAL_ADMIN_PASSWORD) {
        throw new Error("Set INITIAL_ADMIN_PASSWORD before creating production seed users.");
      }
      const password = IS_PRODUCTION ? randomBytes(32).toString('hex') : 'admin123';
      const passwordHash = await bcrypt.hash(password, 10);
      await pool.query(
        'INSERT INTO users (username, password_hash, role_id) VALUES ($1, $2, $3)',
        ['auditor_lee', passwordHash, auditorRole.rows[0].id]
      );
    }
  }

  const cameraCount = await pool.query('SELECT COUNT(*)::int AS count FROM cameras');
  if (cameraCount.rows[0].count === 0) {
    await pool.query(`
        INSERT INTO cameras (location, stream_url, status) VALUES
          -- Cam 1: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('Main Entrance Lobby Gate A', 'laptop://default', 'active'),
          -- Cam 2: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('West Parking Structure - Level 2', 'laptop://default', 'active'),
          -- Cam 3: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('Server Room Corridor South', 'laptop://default', 'active'),
          -- Cam 4: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('Executive Floor Elevators', 'laptop://default', 'active'),
          -- Cam 5: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('Loading Dock East Wing', 'laptop://default', 'active'),
          -- Cam 6: Replace laptop://default with this camera's browser-compatible stream URL when connected.
          ('Perimeter Fence - North Corridor', 'laptop://default', 'active');
      `);
  }

  return true;
}

function getToken(user: User, sessionId: string) {
  return jwt.sign(
    { id: user.id, username: user.username, role_id: user.role_id },
    JWT_SECRET,
    { expiresIn: SESSION_TTL_SECONDS, jwtid: sessionId }
  );
}

type SessionClaims = {
  id: number;
  username: string;
  role_id: number;
  jti: string;
};

async function isActiveSession(sessionId: string, userId: number) {
  if (pool) {
    const result = await pool.query(
      `SELECT 1 FROM auth_sessions
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
      [sessionId, userId]
    );
    return result.rowCount === 1;
  }

  const expiresAt = activeSessions.get(sessionId);
  if (!expiresAt || expiresAt <= Date.now()) {
    activeSessions.delete(sessionId);
    return false;
  }
  return true;
}

async function revokeSession(sessionId: string, userId: number) {
  if (pool) {
    const result = await pool.query(
      `UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [sessionId, userId]
    );
    return result.rowCount === 1;
  }

  return activeSessions.delete(sessionId);
}

async function createSession(user: User) {
  const sessionId = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  if (pool) {
    await pool.query(
      "INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, $3)",
      [sessionId, user.id, expiresAt]
    );
  } else {
    activeSessions.set(sessionId, expiresAt.getTime());
  }
  return getToken(user, sessionId);
}

function getVerifiedSession(token: string) {
  const decoded = jwt.verify(token, JWT_SECRET) as SessionClaims;
  if (!decoded.jti || !Number.isInteger(decoded.id)) {
    const error = new Error("Token does not contain a valid session");
    error.name = "InvalidSessionTokenError";
    throw error;
  }
  return decoded;
}

async function requireAuth(req: any, res: any, next: any) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = getVerifiedSession(token);
    if (!await isActiveSession(decoded.jti, decoded.id)) {
      return res.status(401).json({ error: "Session has expired or been revoked" });
    }
    req.user = decoded;
    return next();
  } catch (error) {
    if (error && typeof error === "object" && "name" in error && error.name === "TokenExpiredError") {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    if (error && typeof error === "object" && "name" in error &&
      (error.name === "JsonWebTokenError" || error.name === "InvalidSessionTokenError")) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    console.error("[Session Error] Could not validate the authenticated session", error);
    return res.status(500).json({ error: "Unable to validate the authenticated session" });
  }
}

function requirePermission(permission: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs' | 'dispatch_request' | 'dispatch_view' | 'dispatch_manage' | 'acknowledge' | 'resolve' | 'flag_false_alarm' | 'refer_back') {
  return (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!canAccess(req.user.role_id, permission)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action' });
    }

    next();
  };
}

async function requireWebhookAuth(req: any, res: any, next: any) {
  const authHeader = (req.headers.authorization || "").toString();
  const secretHeader = Array.isArray(req.headers["x-webhook-secret"]) ? req.headers["x-webhook-secret"][0] : req.headers["x-webhook-secret"];
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (token === WEBHOOK_SECRET || secretHeader === WEBHOOK_SECRET) {
    req.user = { id: 0, username: "ai_engine", role_id: 1 };
    return next();
  }

  if (authHeader) {
    try {
      const decoded = getVerifiedSession(authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader);
      if (!await isActiveSession(decoded.jti, decoded.id)) {
        return res.status(401).json({ error: "Session has expired or been revoked" });
      }
      req.user = decoded;
      if (canAccess(decoded.role_id, 'ai_lab')) {
        return next();
      }
      return res.status(403).json({ error: 'You do not have permission to perform this action' });
    } catch (error) {
      if (error && typeof error === "object" && "name" in error &&
        (error.name === "TokenExpiredError" || error.name === "JsonWebTokenError" ||
          error.name === "InvalidSessionTokenError")) {
        return res.status(401).json({ error: 'Webhook authentication failed' });
      }
      console.error("[Session Error] Could not validate webhook session", error);
      return res.status(500).json({ error: "Unable to validate webhook session" });
    }
  }

  return res.status(401).json({ error: 'Webhook authentication failed' });
}

// Initial Data Sets
let roles: Role[] = [
  { id: 1, name: "Super Admin", description: "Full system control, rule configuration, and security management" },
  { id: 2, name: "Security Officer", description: "Monitors live feeds, acknowledges incidents, and submits responder requests to dispatch" },
  { id: 3, name: "Dispatcher", description: "Coordinates emergency response teams and field personnel" },
  { id: 4, name: "Auditor", description: "Read-only access for compliance and audit logging" },
];

let users: User[] = [
  { id: 1, username: "admin", role_id: 1, role_name: "Super Admin", created_at: new Date(Date.now() - 86400000 * 30).toISOString() },
  { id: 2, username: "officer_john", role_id: 2, role_name: "Security Officer", created_at: new Date(Date.now() - 86400000 * 15).toISOString() },
  { id: 3, username: "dispatcher_sara", role_id: 3, role_name: "Dispatcher", created_at: new Date(Date.now() - 86400000 * 5).toISOString() },
  { id: 4, username: "auditor_lee", role_id: 4, role_name: "Auditor", created_at: new Date(Date.now() - 86400000 * 2).toISOString() },
];

let cameras: Camera[] = [
  // Cam 1: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 1, location: "Main Entrance Lobby Gate A", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 60).toISOString() },
  // Cam 2: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 2, location: "West Parking Structure - Level 2", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 60).toISOString() },
  // Cam 3: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 3, location: "Server Room Corridor South", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 45).toISOString() },
  // Cam 4: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 4, location: "Executive Floor Elevators", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 30).toISOString() },
  // Cam 5: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 5, location: "Loading Dock East Wing", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 20).toISOString() },
  // Cam 6: Replace laptop://default with this camera's browser-compatible stream URL when connected.
  { id: 6, location: "Perimeter Fence - North Corridor", stream_url: "laptop://default", status: "active", created_at: new Date(Date.now() - 86400000 * 10).toISOString() },
];

// High quality placeholder vector evidence graphics
const sampleEvidenceHandgun = "https://images.unsplash.com/photo-1595590424283-b8f17842773f?auto=format&fit=crop&w=800&q=80";
const sampleEvidenceFall = "https://images.unsplash.com/photo-1509099836639-18ba1795216d?auto=format&fit=crop&w=800&q=80";
const sampleEvidenceRifle = "https://images.unsplash.com/photo-1541701494587-cb58502866ab?auto=format&fit=crop&w=800&q=80";

let incidents: Incident[] = [
  { id: 101, incident_type: "Weapon Detected", timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(), severity: "CRITICAL", camera_id: 1, camera_location: "Main Entrance Lobby Gate A", response_status: "unacknowledged" },
  { id: 102, incident_type: "Fall/Collapse", timestamp: new Date(Date.now() - 1000 * 60 * 35).toISOString(), severity: "HIGH", camera_id: 2, camera_location: "West Parking Structure - Level 2", response_status: "acknowledged", acknowledged_by: "officer_john", acknowledged_at: new Date(Date.now() - 1000 * 60 * 30).toISOString() },
  { id: 103, incident_type: "Weapon Detected", timestamp: new Date(Date.now() - 1000 * 60 * 120).toISOString(), severity: "CRITICAL", camera_id: 3, camera_location: "Server Room Corridor South", response_status: "resolved", acknowledged_by: "dispatcher_sara", acknowledged_at: new Date(Date.now() - 1000 * 60 * 110).toISOString() },
  { id: 104, incident_type: "Fall/Collapse", timestamp: new Date(Date.now() - 1000 * 60 * 300).toISOString(), severity: "MEDIUM", camera_id: 4, camera_location: "Executive Floor Elevators", response_status: "resolved", acknowledged_by: "officer_john", acknowledged_at: new Date(Date.now() - 1000 * 60 * 290).toISOString() },
  { id: 105, incident_type: "Unauthorized Entry", timestamp: new Date(Date.now() - 1000 * 60 * 1440).toISOString(), severity: "LOW", camera_id: 5, camera_location: "Loading Dock East Wing", response_status: "false_alarm", acknowledged_by: "admin", acknowledged_at: new Date(Date.now() - 1000 * 60 * 1400).toISOString() },
];

let detections: Detection[] = [
  { id: 1, incident_id: 101, model_name: "YOLOv8x-Weapon", confidence_score: 0.942, metadata: { bbox: [240, 180, 360, 290], label: "Handgun", cls_id: 0, fps: 29.8, frame_id: 1420 }, evidence_image_path: sampleEvidenceHandgun, created_at: new Date(Date.now() - 1000 * 60 * 12).toISOString() },
  { id: 2, incident_id: 102, model_name: "PoseNet-FallDetect", confidence_score: 0.887, metadata: { skeleton: "vertical_axis_delta_gt_70deg", duration_sec: 4.2, keypoints_dropped: 12, fps: 30.0 }, evidence_image_path: sampleEvidenceFall, created_at: new Date(Date.now() - 1000 * 60 * 35).toISOString() },
  { id: 3, incident_id: 103, model_name: "YOLOv8x-Weapon", confidence_score: 0.965, metadata: { bbox: [110, 210, 280, 310], label: "Automatic Rifle", cls_id: 1, fps: 28.5, frame_id: 8920 }, evidence_image_path: sampleEvidenceRifle, created_at: new Date(Date.now() - 1000 * 60 * 120).toISOString() },
  { id: 4, incident_id: 104, model_name: "PoseNet-FallDetect", confidence_score: 0.821, metadata: { skeleton: "sudden_acceleration_z_axis", duration_sec: 3.1, fps: 29.2 }, evidence_image_path: sampleEvidenceFall, created_at: new Date(Date.now() - 1000 * 60 * 300).toISOString() },
  { id: 5, incident_id: 105, model_name: "YOLOv8x-Human", confidence_score: 0.810, metadata: { bbox: [50, 60, 200, 400], label: "Person", zone: "restricted_area" }, evidence_image_path: sampleEvidenceHandgun, created_at: new Date(Date.now() - 1000 * 60 * 1440).toISOString() },
];

let alerts: Alert[] = [
  { id: 1, incident_id: 101, notification_channel: "SMS", delivery_time: new Date(Date.now() - 1000 * 60 * 11).toISOString(), status: "sent" },
  { id: 2, incident_id: 101, notification_channel: "Email", delivery_time: new Date(Date.now() - 1000 * 60 * 11).toISOString(), status: "delivered" },
  { id: 3, incident_id: 102, notification_channel: "WhatsApp", delivery_time: new Date(Date.now() - 1000 * 60 * 34).toISOString(), status: "delivered" },
  { id: 4, incident_id: 103, notification_channel: "SMS", delivery_time: new Date(Date.now() - 1000 * 60 * 119).toISOString(), status: "delivered" },
];

function prepareOutboundAlerts(): OutboundAlert[] {
  const hasCredentials = Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN);
  const channels: Array<{
    channel: OutboundAlertChannel;
    recipients: string;
    sender: string;
    senderIsValid: (value: string) => boolean;
  }> = [
    {
      channel: "SMS",
      recipients: process.env.ALERT_SMS_RECIPIENTS || "",
      sender: process.env.TWILIO_PHONE_NUMBER || "",
      senderIsValid: value => /^\+[1-9]\d{7,14}$/.test(value),
    },
    {
      channel: "WhatsApp",
      recipients: process.env.ALERT_WHATSAPP_RECIPIENTS || "",
      sender: process.env.TWILIO_WHATSAPP_FROM || "",
      senderIsValid: value => /^whatsapp:\+[1-9]\d{7,14}$/.test(value),
    },
  ];

  const notificationAlerts = channels.flatMap(({ channel, recipients, sender, senderIsValid }) => {
    const configuredRecipients = recipients.split(",").map(value => value.trim()).filter(Boolean);
    if (configuredRecipients.length === 0) {
      return [{
        id: 0,
        incident_id: 0,
        notification_channel: channel,
        delivery_time: new Date().toISOString(),
        status: "failed" as const,
        error_message: `No ${channel} recipients configured`,
      }];
    }

    return configuredRecipients.map(recipient => {
      let error_message: string | undefined;
      if (!/^\+[1-9]\d{7,14}$/.test(recipient)) {
        error_message = "Recipient must be in E.164 format (for example, +14155550123)";
      } else if (!hasCredentials) {
        error_message = "Twilio account SID and auth token are not configured";
      } else if (!sender || !senderIsValid(sender)) {
        error_message = channel === "SMS"
          ? "TWILIO_PHONE_NUMBER must be a valid E.164 sender number"
          : "TWILIO_WHATSAPP_FROM must be whatsapp: followed by a valid E.164 sender number";
      } else if (channel === "WhatsApp" && !process.env.TWILIO_WHATSAPP_CONTENT_SID) {
        error_message = "TWILIO_WHATSAPP_CONTENT_SID must reference an approved WhatsApp alert template";
      }

      if (error_message) {
        console.error(`[Alert Error] ${channel} alert is not configured: ${error_message}`);
      }

      return {
        id: 0,
        incident_id: 0,
        notification_channel: channel,
        delivery_time: new Date().toISOString(),
        status: error_message ? "failed" as const : "queued" as const,
        error_message,
        ...(!error_message ? { recipient } : {}),
      };
    });
  });

  const configuredEmailRecipients = SMTP_SETTINGS.recipients;
  const emailRecipients = configuredEmailRecipients.length > 0 ? configuredEmailRecipients : [""];
  const emailAlerts = emailRecipients.map(recipient => {
    let error_message: string | undefined;
    if (!recipient) {
      error_message = "No Email recipients configured";
    } else if (!isValidEmailAddress(recipient)) {
      error_message = "Email recipient must be a valid email address";
    } else if (SMTP_CONFIGURATION_ERROR) {
      error_message = SMTP_CONFIGURATION_ERROR;
    }

    if (error_message) {
      console.error(`[Alert Error] Email alert is not configured: ${error_message}`);
    }

    return {
      id: 0,
      incident_id: 0,
      notification_channel: "Email" as const,
      delivery_time: new Date().toISOString(),
      status: error_message ? "failed" as const : "queued" as const,
      error_message,
      ...(!error_message ? { recipient } : {}),
    };
  });

  return [...notificationAlerts, ...emailAlerts];
}

function mapTwilioStatus(status: string): Alert["status"] {
  if (status === "queued" || status === "sending" || status === "accepted") return "queued";
  if (status === "sent") return "sent";
  if (status === "delivered" || status === "read") return "delivered";
  return "failed";
}

function formatTwilioError(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    const code = "code" in error && (typeof error.code === "string" || typeof error.code === "number")
      ? ` (Twilio ${error.code})`
      : "";
    return `${error.message}${code}`;
  }
  return "Twilio could not send the message";
}

async function sendOutboundAlert(alert: OutboundAlert, incident: Incident, camera: Camera) {
  if (alert.status !== "queued" || !alert.recipient) return;

  try {
    if (alert.notification_channel === "Email") {
      if (!SMTP_TRANSPORT) {
        throw new Error(SMTP_CONFIGURATION_ERROR || "SMTP is not configured");
      }
      await sendIncidentEmail(SMTP_TRANSPORT, SMTP_SETTINGS.from, alert.recipient, incident, camera);
      alert.status = "sent";
    } else {
      const client = twilio(TWILIO_ACCOUNT_SID!, TWILIO_AUTH_TOKEN!);
      const statusCallback = TWILIO_STATUS_CALLBACK_URL
        ? { statusCallback: TWILIO_STATUS_CALLBACK_URL }
        : {};
      const message = alert.notification_channel === "SMS"
        ? await client.messages.create({
            from: process.env.TWILIO_PHONE_NUMBER!,
            to: alert.recipient,
            body: `Security alert: ${incident.incident_type} (${incident.severity}) at ${camera.location}. Incident #${incident.id}. Review the security dashboard and follow response procedures.`,
            ...statusCallback,
          })
        : await client.messages.create({
            from: process.env.TWILIO_WHATSAPP_FROM!,
            to: `whatsapp:${alert.recipient}`,
            contentSid: process.env.TWILIO_WHATSAPP_CONTENT_SID!,
            contentVariables: JSON.stringify({
              "1": incident.incident_type,
              "2": incident.severity,
              "3": camera.location,
              "4": incident.timestamp,
              "5": String(incident.id),
            }),
            ...statusCallback,
          });

      alert.provider_message_sid = message.sid;
      alert.status = mapTwilioStatus(message.status);
    }
    alert.delivery_time = new Date().toISOString();
  } catch (error) {
    alert.status = "failed";
    alert.error_message = alert.notification_channel === "Email"
      ? formatSmtpError(error)
      : formatTwilioError(error);
    console.error(`[Alert Error] ${alert.notification_channel} delivery failed: ${alert.error_message}`);
  } finally {
    delete alert.recipient;
  }

  function formatSmtpError(error: unknown) {
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
      const code = "code" in error && typeof error.code === "string" ? ` (${error.code})` : "";
      return `${error.message}${code}`;
    }
    return "SMTP could not send the email";
  }
}

let auditLogs: AuditLog[] = [
  { id: 1, user_id: 1, username: "admin", action: "SYSTEM_BOOT", details: "Security monitoring core initialised. Webhook listening on /api/detections/webhook", timestamp: new Date(Date.now() - 86400000 * 2).toISOString() },
  { id: 2, user_id: 2, incident_id: 102, username: "officer_john", action: "INCIDENT_ACKNOWLEDGE", details: "Acknowledged Incident #102 (Fall/Collapse in West Parking)", timestamp: new Date(Date.now() - 1000 * 60 * 30).toISOString() },
  { id: 3, user_id: 1, username: "admin", action: "CAMERA_UPDATE", details: "Camera #5 status updated to warning (low frame rate detected)", timestamp: new Date(Date.now() - 1000 * 60 * 10).toISOString() },
];
let dispatchRequests: DispatchRequest[] = [];

// Helper to write to audit log
async function addAuditLog(userId: number | null, username: string, action: string, details: string, incidentId?: number | null) {
  let newLog: AuditLog;
  if (pool) {
    const result = await pool.query(
      `INSERT INTO audit_logs (user_id, incident_id, action, details)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, incident_id, action, details, timestamp`,
      [userId, incidentId ?? null, action, details]
    );
    newLog = { ...result.rows[0], username };
  } else {
    newLog = {
      id: auditLogs.length + 1,
      user_id: userId,
      incident_id: incidentId ?? null,
      username,
      action,
      details,
      timestamp: new Date().toISOString(),
    };
  }
  auditLogs.unshift(newLog);
  return newLog;
}

// =============================================================================
// WEBSOCKET BROADCAST SERVER SETUP
// =============================================================================

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

function broadcastWebSocketMessage(event: string, payload: any, roleIds?: number[]) {
  const message = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && authenticatedWebSocketClients.has(client) &&
      (!roleIds || roleIds.includes(webSocketRoleIds.get(client) ?? -1))) {
      client.send(message);
    }
  });
}

const authenticatedWebSocketClients = new WeakSet<WebSocket>();
const webSocketRoleIds = new WeakMap<WebSocket, number>();
const webSocketSessionIds = new WeakMap<WebSocket, string>();
const webSocketsBySession = new Map<string, Set<WebSocket>>();

function closeSessionWebSockets(sessionId: string) {
  const sockets = webSocketsBySession.get(sessionId);
  if (!sockets) return;
  for (const socket of sockets) {
    socket.close(1008, "Session revoked");
  }
  webSocketsBySession.delete(sessionId);
}

wss.on("connection", (ws) => {
  const authenticationTimeout = setTimeout(() => {
    if (!authenticatedWebSocketClients.has(ws)) {
      ws.close(1008, "Authentication required");
    }
  }, 5000);

  ws.on("message", async (data) => {
    let parsed: any;
    try {
      parsed = JSON.parse(data.toString());
    } catch (err) {
      ws.close(1008, "Invalid message");
      return;
    }

    if (!authenticatedWebSocketClients.has(ws)) {
      if (parsed.type !== "AUTH" || typeof parsed.token !== "string") {
        ws.close(1008, "Authentication required");
        return;
      }

      try {
        const decoded = getVerifiedSession(parsed.token);
        if (!await isActiveSession(decoded.jti, decoded.id)) {
          ws.close(1008, "Session expired or revoked");
          return;
        }
        if (!canAccess(decoded.role_id, "dashboard")) {
          ws.close(1008, "Access denied");
          return;
        }
        authenticatedWebSocketClients.add(ws);
        webSocketRoleIds.set(ws, decoded.role_id);
        webSocketSessionIds.set(ws, decoded.jti);
        const sessionSockets = webSocketsBySession.get(decoded.jti) || new Set<WebSocket>();
        sessionSockets.add(ws);
        webSocketsBySession.set(decoded.jti, sessionSockets);
        clearTimeout(authenticationTimeout);
        console.log("[WebSocket] Authenticated client connected to live threat stream.");
        ws.send(JSON.stringify({
          event: "CONNECTED",
          payload: {
            message: "Connected to secure monitoring relay",
            active_cameras: cameras.filter(c => c.status === "active").length,
            unacknowledged_incidents: incidents.filter(i => i.response_status === "unacknowledged").length
          }
        }));
      } catch (error) {
        if (error && typeof error === "object" && "name" in error &&
          error.name !== "TokenExpiredError" && error.name !== "JsonWebTokenError") {
          console.error("[WebSocket Error] Could not validate authenticated session", error);
        }
        ws.close(1008, "Authentication failed");
      }
      return;
    }

    if (parsed.type === "PING") {
      ws.send(JSON.stringify({ event: "PONG" }));
    }
  });

  ws.on("close", () => {
    clearTimeout(authenticationTimeout);
    const sessionId = webSocketSessionIds.get(ws);
    if (!sessionId) return;
    const sessionSockets = webSocketsBySession.get(sessionId);
    sessionSockets?.delete(ws);
    if (sessionSockets?.size === 0) webSocketsBySession.delete(sessionId);
  });
});

// =============================================================================
// REST API ENDPOINTS
// =============================================================================

// 1. Authentication
app.post("/api/auth/login", async (req, res) => {
  const { username, password } = req.body;
  if (!username) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!password) {
    return res.status(400).json({ error: "Password is required" });
  }

  const rateLimit = checkAuthRateLimit(req, username);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      error: "Too many login attempts. Please try again later.",
      retryAfterSeconds: Math.ceil((rateLimit.retryAfterMs ?? 0) / 1000),
    });
  }

  let existingUser: User | undefined;
  let passwordHash: string | undefined;
  if (pool) {
    try {
      const result = await pool.query(
        `SELECT u.id, u.username, u.password_hash, u.role_id, r.name AS role_name, u.created_at
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.username) = LOWER($1)`,
        [username]
      );
      if (result.rows[0]) {
        existingUser = result.rows[0];
        passwordHash = result.rows[0].password_hash;
      }
    } catch (error) {
      console.error("[Database Error] Login query failed", error);
      return res.status(500).json({ error: "Unable to authenticate against the configured database" });
    }
  } else {
    existingUser = users.find(u => u.username.toLowerCase() === username.toLowerCase());
  }

  if (!existingUser) {
    try {
      await addAuditLog(null, null, "USER_LOGIN_FAILED", `Failed login attempt for unknown user: ${username}`);
    } catch (error) {
      console.error("[Database Error] Could not record failed login audit", error);
    }
    return res.status(401).json({ error: "Unknown user" });
  }

  const matches = passwordHash
    ? await bcrypt.compare(password, passwordHash)
    : password === 'admin123';

  if (!matches) {
    try {
      await addAuditLog(existingUser.id, existingUser.username, "USER_LOGIN_FAILED", `Failed login attempt for user ${existingUser.username}: invalid password`);
    } catch (error) {
      console.error("[Database Error] Could not record failed login audit", error);
    }
    return res.status(401).json({ error: "Invalid password" });
  }

  const roleName = existingUser.role_name || roles.find(role => role.id === existingUser!.role_id)?.name;
  if (!existingUser.role_id || !roleName) {
    return res.status(403).json({ error: "User role is not configured correctly." });
  }

  try {
    await addAuditLog(existingUser.id, existingUser.username, "USER_LOGIN", `User ${existingUser.username} logged into Monitoring Console`);
  } catch (error) {
    console.error("[Database Error] Could not record login audit", error);
    return res.status(500).json({ error: "Unable to record login in the configured database" });
  }

  let token: string;
  try {
    token = await createSession(existingUser);
  } catch (error) {
    console.error("[Session Error] Could not create authenticated session", error);
    return res.status(500).json({ error: "Unable to create authenticated session" });
  }

  res.json({
    token,
    user: {
      id: existingUser.id,
      username: existingUser.username,
      role_id: existingUser.role_id,
      role_name: roleName,
    },
  });
});

app.post("/api/auth/logout", requireAuth, async (req, res) => {
  try {
    const sessionId = (req as any).user.jti as string;
    const revoked = await revokeSession(sessionId, (req as any).user.id);
    if (!revoked) {
      return res.status(401).json({ error: "Session has already expired or been revoked" });
    }
    closeSessionWebSockets(sessionId);
    return res.status(204).end();
  } catch (error) {
    console.error("[Session Error] Could not revoke authenticated session", error);
    return res.status(500).json({ error: "Unable to revoke authenticated session" });
  }
});

// 2. Camera Management
app.get("/api/cameras", requireAuth, requirePermission('cameras'), async (req, res) => {
  if (!pool) return res.json(cameras);
  try {
    const result = await pool.query("SELECT id, location, stream_url, status, created_at FROM cameras ORDER BY id");
    res.json(result.rows);
  } catch (error) {
    console.error("[Database Error] Camera query failed", error);
    res.status(500).json({ error: "Failed to read cameras from the configured database" });
  }
});

app.post(
  "/api/cameras/:id/frame",
  requireAuth,
  requirePermission('cameras'),
  express.raw({ type: "image/jpeg", limit: "1mb" }),
  async (req, res) => {
    if (!canBroadcastCamera(req.user.username)) {
      return res.status(403).json({ error: "You do not have permission to broadcast a camera feed" });
    }

    const cameraId = Number(req.params.id);
    if (!Number.isSafeInteger(cameraId) || cameraId < 1) {
      return res.status(400).json({ error: "Camera ID must be a positive integer" });
    }

    const frame = req.body;
    if (!Buffer.isBuffer(frame) || frame.length === 0) {
      return res.status(400).json({ error: "A JPEG camera frame is required" });
    }

    try {
      let camera: Camera | undefined;
      if (pool) {
        const result = await pool.query(
          "SELECT id, location, stream_url, status, created_at FROM cameras WHERE id = $1",
          [cameraId]
        );
        camera = result.rows[0];
      } else {
        camera = cameras.find((item) => item.id === cameraId);
      }

      if (!camera) {
        return res.status(404).json({ error: `Camera ${cameraId} was not found` });
      }
      if (camera.status !== "active" || !camera.stream_url.startsWith("laptop://")) {
        return res.status(409).json({ error: "This camera is not configured for an active browser feed" });
      }

      const aiResponse = await fetch(`${AI_STREAM_URL}/frame?camera_id=${cameraId}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${WEBHOOK_SECRET}`,
          "Content-Type": "image/jpeg",
        },
        body: frame,
        signal: AbortSignal.timeout(3000),
      });
      const responseBody = await aiResponse.json().catch(() => null);

      if (!aiResponse.ok) {
        console.error(`[AI Stream Error] Frame forwarding failed with status ${aiResponse.status}`);
        return res.status(503).json({
          error: responseBody?.error || "The AI engine could not process the camera frame",
        });
      }

      return res.status(202).json({ accepted: true });
    } catch (error) {
      console.error("[AI Stream Error] Could not forward camera frame to the AI engine", error);
      return res.status(503).json({ error: "The AI engine is unavailable; camera broadcast will retry" });
    }
  }
);

app.post("/api/cameras", requireAuth, requirePermission('cameras'), async (req, res) => {
  const { location, stream_url, status } = req.body;
  if (!location || !stream_url) {
    return res.status(400).json({ error: "Location and stream_url are required" });
  }

  try {
    const newCamera: Camera = pool
      ? (await pool.query(
          `INSERT INTO cameras (location, stream_url, status)
           VALUES ($1, $2, $3)
           RETURNING id, location, stream_url, status, created_at`,
          [location, stream_url, status || "active"]
        )).rows[0]
      : {
          id: cameras.length + 1,
          location,
          stream_url,
          status: status || "active",
          created_at: new Date().toISOString(),
        };

    cameras.push(newCamera);
    await addAuditLog(req.user.id, req.user.username, "CAMERA_ADD", `Registered new RTSP Camera #${newCamera.id} (${location})`);
    broadcastWebSocketMessage("CAMERA_ADDED", newCamera);

    res.status(201).json(newCamera);
  } catch (error) {
    console.error("[Database Error] Camera insert failed", error);
    res.status(500).json({ error: "Failed to save camera to the configured database" });
  }
});

app.patch("/api/cameras/:id", requireAuth, requirePermission('cameras'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { location, stream_url, status } = req.body;
  try {
    let camera: Camera | undefined;
    if (pool) {
      const result = await pool.query(
        `UPDATE cameras
         SET location = COALESCE($1, location),
             stream_url = COALESCE($2, stream_url),
             status = COALESCE($3, status)
         WHERE id = $4
         RETURNING id, location, stream_url, status, created_at`,
        [location || null, stream_url || null, status || null, id]
      );
      camera = result.rows[0];
    } else {
      camera = cameras.find(c => c.id === id);
      if (camera) {
        if (location) camera.location = location;
        if (stream_url) camera.stream_url = stream_url;
        if (status) camera.status = status;
      }
    }
    if (!camera) return res.status(404).json({ error: "Camera not found" });

    const memoryCamera = cameras.find(c => c.id === id);
    if (memoryCamera) Object.assign(memoryCamera, camera);
    await addAuditLog(req.user.id, req.user.username, "CAMERA_UPDATE", `Updated status/config for Camera #${id} (${camera.location})`);
    broadcastWebSocketMessage("CAMERA_UPDATED", camera);

    res.json(camera);
  } catch (error) {
    console.error("[Database Error] Camera update failed", error);
    res.status(500).json({ error: "Failed to update camera in the configured database" });
  }
});

// 3. Incidents Handling
app.get("/api/incidents", requireAuth, requirePermission('incidents'), async (req, res) => {
  const { severity, response_status, camera_id, search } = req.query;
  if (pool) {
    try {
      const params: unknown[] = [];
      const filters: string[] = [];
      if (severity) {
        params.push(severity);
        filters.push(`i.severity = $${params.length}`);
      }
      if (response_status) {
        params.push(response_status);
        filters.push(`i.response_status = $${params.length}`);
      }
      if (camera_id) {
        params.push(parseInt(camera_id as string, 10));
        filters.push(`i.camera_id = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        filters.push(`(i.incident_type ILIKE $${params.length} OR c.location ILIKE $${params.length})`);
      }
      const result = await pool.query(
        `SELECT i.id, i.incident_type, i.timestamp, i.severity, i.camera_id,
                c.location AS camera_location, i.response_status,
                i.acknowledged_by, i.acknowledged_at,
                latest_dispatch.responder_type AS dispatch_responder_type,
                latest_dispatch.status AS dispatch_status,
                (SELECT row_to_json(d) FROM detections d
                 WHERE d.incident_id = i.id ORDER BY d.created_at DESC LIMIT 1) AS detection
         FROM incidents i
         LEFT JOIN cameras c ON c.id = i.camera_id
         LEFT JOIN LATERAL (
           SELECT d.responder_type, d.status
           FROM dispatch_requests d
           WHERE d.incident_id = i.id
           ORDER BY d.created_at DESC, d.id DESC
           LIMIT 1
         ) latest_dispatch ON TRUE
         ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
         ORDER BY i.timestamp DESC`,
        params
      );
      return res.json(result.rows);
    } catch (error) {
      console.error("[Database Error] Incident query failed", error);
      return res.status(500).json({ error: "Failed to read incidents from the configured database" });
    }
  }

  let filtered = [...incidents];

  if (severity) {
    filtered = filtered.filter(i => i.severity === severity);
  }
  if (response_status) {
    filtered = filtered.filter(i => i.response_status === response_status);
  }
  if (camera_id) {
    filtered = filtered.filter(i => i.camera_id === parseInt(camera_id as string, 10));
  }
  if (search) {
    const q = (search as string).toLowerCase();
    filtered = filtered.filter(i =>
      i.incident_type.toLowerCase().includes(q) ||
      (i.camera_location && i.camera_location.toLowerCase().includes(q))
    );
  }

  // Attach matching detection to each incident
  const enriched = filtered.map(inc => {
    const det = detections.find(d => d.incident_id === inc.id);
    const latestDispatch = dispatchRequests.find(request => request.incident_id === inc.id);
    return {
      ...inc,
      detection: det || null,
      dispatch_responder_type: latestDispatch?.responder_type ?? null,
      dispatch_status: latestDispatch?.status ?? null,
    };
  });

  res.json(enriched);
});

// 3.1 Incident History Queries
app.get("/api/incidents/history", requireAuth, requirePermission('incidents'), async (req, res) => {
  try {
    const { start_date, end_date, severity, response_status, camera_id, limit = 100 } = req.query;
    let query = `
      SELECT i.id, i.incident_type, i.timestamp, i.severity, i.camera_id, i.response_status,
             i.acknowledged_by, i.acknowledged_at, 
             d.confidence_score, d.model_name, d.evidence_image_path,
             COUNT(a.id) as alert_count
      FROM incidents i
      LEFT JOIN detections d ON i.id = d.incident_id
      LEFT JOIN alerts a ON i.id = a.incident_id
      WHERE 1=1
    `;
    const params: any[] = [];
    let paramCount = 1;

    // Date range filter
    if (start_date) {
      query += ` AND i.timestamp >= $${paramCount++}`;
      params.push(new Date(start_date as string).toISOString());
    }
    if (end_date) {
      query += ` AND i.timestamp <= $${paramCount++}`;
      params.push(new Date(end_date as string).toISOString());
    }

    // Severity filter
    if (severity) {
      query += ` AND i.severity = $${paramCount++}`;
      params.push(severity);
    }

    // Response status filter
    if (response_status) {
      query += ` AND i.response_status = $${paramCount++}`;
      params.push(response_status);
    }

    // Camera filter
    if (camera_id) {
      query += ` AND i.camera_id = $${paramCount++}`;
      params.push(parseInt(camera_id as string, 10));
    }

    query += ` GROUP BY i.id, d.id ORDER BY i.timestamp DESC LIMIT $${paramCount++}`;
    params.push(parseInt(limit as string, 10) || 100);

    if (pool) {
      const result = await pool.query(query, params);
      return res.json(result.rows);
    } else {
      // Fallback to in-memory
      let filtered = [...incidents];
      if (start_date) {
        const startTime = new Date(start_date as string).getTime();
        filtered = filtered.filter(i => new Date(i.timestamp).getTime() >= startTime);
      }
      if (end_date) {
        const endTime = new Date(end_date as string).getTime();
        filtered = filtered.filter(i => new Date(i.timestamp).getTime() <= endTime);
      }
      if (severity) filtered = filtered.filter(i => i.severity === severity);
      if (response_status) filtered = filtered.filter(i => i.response_status === response_status);
      if (camera_id) filtered = filtered.filter(i => i.camera_id === parseInt(camera_id as string, 10));

      const enriched = filtered.slice(0, parseInt(limit as string, 10) || 100).map(inc => {
        const det = detections.find(d => d.incident_id === inc.id);
        return { ...inc, detection: det || null };
      });
      res.json(enriched);
    }
  } catch (error: any) {
    console.error("[History Query Error]", error);
    res.status(500).json({ error: "Failed to fetch incident history", details: error.message });
  }
});

// 3.2 Incident History Statistics
app.get("/api/incidents/history/stats", requireAuth, requirePermission('incidents'), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;

    if (pool) {
      let query = `
        SELECT 
          COUNT(*) as total_incidents,
          COUNT(CASE WHEN severity = 'CRITICAL' THEN 1 END) as critical_count,
          COUNT(CASE WHEN severity = 'HIGH' THEN 1 END) as high_count,
          COUNT(CASE WHEN severity = 'MEDIUM' THEN 1 END) as medium_count,
          COUNT(CASE WHEN severity = 'LOW' THEN 1 END) as low_count,
          COUNT(CASE WHEN response_status = 'resolved' THEN 1 END) as resolved_count,
          COUNT(CASE WHEN response_status = 'false_alarm' THEN 1 END) as false_alarm_count,
          AVG(EXTRACT(EPOCH FROM (acknowledged_at - timestamp))) as avg_acknowledge_time_seconds
        FROM incidents
        WHERE 1=1
      `;
      const params: any[] = [];
      let paramCount = 1;

      if (start_date) {
        query += ` AND timestamp >= $${paramCount++}`;
        params.push(new Date(start_date as string).toISOString());
      }
      if (end_date) {
        query += ` AND timestamp <= $${paramCount++}`;
        params.push(new Date(end_date as string).toISOString());
      }

      const result = await pool.query(query, params);
      return res.json(result.rows[0]);
    } else {
      // In-memory stats
      let filtered = [...incidents];
      if (start_date) {
        const startTime = new Date(start_date as string).getTime();
        filtered = filtered.filter(i => new Date(i.timestamp).getTime() >= startTime);
      }
      if (end_date) {
        const endTime = new Date(end_date as string).getTime();
        filtered = filtered.filter(i => new Date(i.timestamp).getTime() <= endTime);
      }

      const stats = {
        total_incidents: filtered.length,
        critical_count: filtered.filter(i => i.severity === 'CRITICAL').length,
        high_count: filtered.filter(i => i.severity === 'HIGH').length,
        medium_count: filtered.filter(i => i.severity === 'MEDIUM').length,
        low_count: filtered.filter(i => i.severity === 'LOW').length,
        resolved_count: filtered.filter(i => i.response_status === 'resolved').length,
        false_alarm_count: filtered.filter(i => i.response_status === 'false_alarm').length,
      };
      res.json(stats);
    }
  } catch (error: any) {
    console.error("[Stats Query Error]", error);
    res.status(500).json({ error: "Failed to fetch incident statistics", details: error.message });
  }
});

// 3.3 Full Incident Details
app.get("/api/incidents/:id/full-details", requireAuth, requirePermission('incidents'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);

    if (pool) {
      const query = `
        SELECT 
          i.id, i.incident_type, i.timestamp, i.severity, i.camera_id, i.response_status,
          i.acknowledged_by, i.acknowledged_at,
          d.id as detection_id, d.model_name, d.confidence_score, d.metadata, d.evidence_image_path,
          array_agg(
            json_build_object(
              'id', a.id,
              'notification_channel', a.notification_channel,
              'status', a.status,
              'delivery_time', a.delivery_time,
              'provider_message_sid', a.provider_message_sid,
              'error_message', a.error_message
            )
          ) as alerts
        FROM incidents i
        LEFT JOIN detections d ON i.id = d.incident_id
        LEFT JOIN alerts a ON i.id = a.incident_id
        WHERE i.id = $1
        GROUP BY i.id, d.id
      `;
      const result = await pool.query(query, [id]);
      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Incident not found" });
      }
      return res.json(result.rows[0]);
    } else {
      // In-memory lookup
      const incident = incidents.find(i => i.id === id);
      if (!incident) {
        return res.status(404).json({ error: "Incident not found" });
      }

      const detection = detections.find(d => d.incident_id === id);
      const incidentAlerts = alerts.filter(a => a.incident_id === id);

      res.json({
        ...incident,
        detection: detection || null,
        alerts: incidentAlerts,
      });
    }
  } catch (error: any) {
    console.error("[Full Details Query Error]", error);
    res.status(500).json({ error: "Failed to fetch incident details", details: error.message });
  }
});

app.get("/api/incidents/:id/timeline", requireAuth, requirePermission('incidents'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid incident ID" });

  try {
    let incident: Incident | undefined;
    let events: AuditLog[] = [];
    if (pool) {
      const incidentResult = await pool.query(
        `SELECT i.id, i.incident_type, i.timestamp, i.camera_id, c.location AS camera_location
         FROM incidents i
         LEFT JOIN cameras c ON c.id = i.camera_id
         WHERE i.id = $1`,
        [id]
      );
      if (!incidentResult.rows[0]) return res.status(404).json({ error: "Incident not found" });
      incident = incidentResult.rows[0];
      const eventResult = await pool.query(
        `SELECT a.id, a.user_id, a.incident_id, u.username, a.action, a.details, a.timestamp
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.incident_id = $1
         ORDER BY a.timestamp ASC, a.id ASC`,
        [id]
      );
      events = eventResult.rows;
    } else {
      incident = incidents.find(item => item.id === id);
      if (!incident) return res.status(404).json({ error: "Incident not found" });
      events = auditLogs.filter(event => event.incident_id === id);
    }

    if (!events.some(event => event.action === "INCIDENT_CREATED")) {
      events.unshift({
        id: 0,
        user_id: null,
        incident_id: id,
        username: "System Engine",
        action: "INCIDENT_LOGGED",
        details: `${incident.incident_type} detected on ${incident.camera_location || `Camera #${incident.camera_id}`} and logged by the monitoring system.`,
        timestamp: incident.timestamp,
      });
    } else {
      events = events.map(event => ({
        ...event,
        username: event.username || "System Engine",
      }));
    }
    res.json(events);
  } catch (error) {
    console.error("[Database Error] Incident timeline query failed", error);
    res.status(500).json({ error: "Failed to load incident timeline" });
  }
});

app.patch("/api/incidents/:id/acknowledge", requireAuth, requirePermission('acknowledge'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid incident ID" });
  const officerName = req.user.username;
  try {
    let incident = incidents.find(i => i.id === id);
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          `UPDATE incidents AS i
           SET response_status = 'acknowledged', acknowledged_by = $1, acknowledged_at = CURRENT_TIMESTAMP
           FROM cameras AS c
           WHERE i.id = $2 AND c.id = i.camera_id AND i.response_status = 'unacknowledged'
           RETURNING i.id, i.incident_type, i.timestamp, i.severity, i.camera_id,
                     c.location AS camera_location, i.response_status, i.acknowledged_by, i.acknowledged_at`,
          [officerName, id]
        );
        if (!result.rows[0]) {
          const existing = await client.query("SELECT response_status FROM incidents WHERE id = $1", [id]);
          await client.query("ROLLBACK");
          if (!existing.rows[0]) return res.status(404).json({ error: "Incident not found" });
          return res.status(409).json({ error: "Only an unacknowledged incident can be acknowledged" });
        }
        incident = { ...incident, ...result.rows[0] };
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details)
           VALUES ($1, $2, 'INCIDENT_ACKNOWLEDGE', $3)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [req.user.id, id, `Security Officer ${officerName} acknowledged Incident #${id} (${incident.incident_type})`]
        );
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: officerName });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      if (!incident) return res.status(404).json({ error: "Incident not found" });
      if (incident.response_status !== "unacknowledged") {
        return res.status(409).json({ error: "Only an unacknowledged incident can be acknowledged" });
      }
      incident.response_status = "acknowledged";
      incident.acknowledged_by = officerName;
      incident.acknowledged_at = new Date().toISOString();
      await addAuditLog(req.user.id, officerName, "INCIDENT_ACKNOWLEDGE", `Security Officer ${officerName} acknowledged Incident #${id} (${incident.incident_type})`, id);
    }

    broadcastWebSocketMessage("INCIDENT_UPDATED", incident);

    res.json(incident);
  } catch (error) {
    console.error("[Database Error] Incident acknowledgement failed", error);
    res.status(500).json({ error: "Failed to acknowledge incident in the configured database" });
  }
});

app.patch("/api/incidents/:id/resolve", requireAuth, requirePermission('resolve'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid incident ID" });
  const { resolution_note, is_false_alarm } = req.body;
  const officerName = req.user.username;
  const responseStatus = is_false_alarm ? "false_alarm" : "resolved";
  try {
    let incident = incidents.find(i => i.id === id);
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          `UPDATE incidents AS i
           SET response_status = $1
           FROM cameras AS c
           WHERE i.id = $2 AND c.id = i.camera_id
           RETURNING i.id, i.incident_type, i.timestamp, i.severity, i.camera_id,
                     c.location AS camera_location, i.response_status, i.acknowledged_by, i.acknowledged_at`,
          [responseStatus, id]
        );
        if (!result.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Incident not found" });
        }
        incident = { ...incident, ...result.rows[0] };
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details)
           VALUES ($1, $2, $3, $4)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [
            req.user.id,
            id,
            is_false_alarm ? "INCIDENT_FALSE_ALARM" : "INCIDENT_RESOLVED",
            `Incident #${id} resolved by Admin ${officerName} as ${incident.response_status}. Note: ${resolution_note || "Resolved by administrator"}`,
          ]
        );
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: officerName });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      if (!incident) return res.status(404).json({ error: "Incident not found" });
      incident.response_status = responseStatus;
      await addAuditLog(
        req.user.id,
        officerName,
        is_false_alarm ? "INCIDENT_FALSE_ALARM" : "INCIDENT_RESOLVED",
        `Incident #${id} resolved by Admin ${officerName} as ${incident.response_status}. Note: ${resolution_note || "Resolved by administrator"}`,
        id,
      );
    }

    broadcastWebSocketMessage("INCIDENT_UPDATED", incident);

    res.json(incident);
  } catch (error) {
    console.error("[Database Error] Incident resolution failed", error);
    res.status(500).json({ error: "Failed to resolve incident in the configured database" });
  }
});

// A security officer or dispatcher can flag an acknowledged incident as a false alert
// without assigning Police or Ambulance. Audited and broadcast like every other decision.
app.patch("/api/incidents/:id/false-alarm", requireAuth, requirePermission('flag_false_alarm'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const { resolution_note } = req.body;
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid incident ID" });

  try {
    let incident;
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = await client.query(
          `SELECT i.id, i.incident_type, i.response_status, i.acknowledged_by, i.acknowledged_at,
                  c.location AS camera_location
           FROM incidents i LEFT JOIN cameras c ON c.id = i.camera_id WHERE i.id = $1`,
          [id]
        );
        if (!existing.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Incident not found" });
        }
        incident = existing.rows[0];
        if (incident.response_status === "resolved" || incident.response_status === "false_alarm") {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "A closed incident cannot be flagged as a false alert" });
        }
        const updated = await client.query(
          `UPDATE incidents SET response_status = 'false_alarm' WHERE id = $1
           RETURNING id, incident_type, response_status, acknowledged_by, acknowledged_at`,
          [id]
        );
        incident = { ...incident, ...updated.rows[0] };
        const actor = req.user.username;
        const detail = `Security operator ${actor} flagged Incident #${id} (${incident.incident_type}) as a false alert. No Police or Ambulance responder was assigned.${resolution_note ? ` Note: ${resolution_note}` : ""}`;
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details) VALUES ($1, $2, 'INCIDENT_FALSE_ALARM', $3)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [req.user.id, id, detail]
        );
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: actor });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      incident = incidents.find((i) => i.id === id);
      if (!incident) return res.status(404).json({ error: "Incident not found" });
      if (incident.response_status === "resolved" || incident.response_status === "false_alarm") {
        return res.status(409).json({ error: "A closed incident cannot be flagged as a false alert" });
      }
      incident.response_status = "false_alarm";
      await addAuditLog(req.user.id, req.user.username, "INCIDENT_FALSE_ALARM", `Security operator ${req.user.username} flagged Incident #${id} (${incident.incident_type}) as a false alert. No Police or Ambulance responder was assigned.${resolution_note ? ` Note: ${resolution_note}` : ""}`, id);
    }

    broadcastWebSocketMessage("INCIDENT_UPDATED", incident);
    res.json({ incident, message: "Incident flagged as a false alert. No police or ambulance responder was assigned." });
  } catch (error) {
    console.error("[Database Error] False-alarm flagging failed", error);
    res.status(500).json({ error: "Failed to flag incident as a false alert" });
  }
});

// Only an administrator can refer an incident back to the dispatcher, and only while the
// task has not been handed to a responder yet (no responder dispatched / en route / completed).
app.patch("/api/incidents/:id/refer-back", requireAuth, requirePermission('refer_back'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const { note } = req.body;
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid incident ID" });

  try {
    let incident;
    let cancelledRequestId: number | null = null;
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = await client.query(
          `SELECT i.id, i.incident_type, i.response_status, i.acknowledged_by, i.acknowledged_at,
                  c.location AS camera_location
           FROM incidents i LEFT JOIN cameras c ON c.id = i.camera_id WHERE i.id = $1`,
          [id]
        );
        if (!existing.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Incident not found" });
        }
        incident = existing.rows[0];
        if (incident.response_status !== "acknowledged") {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "Only an acknowledged incident that has not been handed to a responder can be referred back" });
        }
        const openRequest = await client.query(
          `SELECT id FROM dispatch_requests
           WHERE incident_id = $1 AND status NOT IN ('completed', 'cancelled')
           LIMIT 1`,
          [id]
        );
        if (openRequest.rows[0]) {
          await client.query(
            `UPDATE dispatch_requests SET status = 'cancelled', handled_by = $2, updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND status NOT IN ('completed', 'cancelled')`,
            [openRequest.rows[0].id, req.user.id]
          );
          cancelledRequestId = openRequest.rows[0].id;
        }
        const updated = await client.query(
          `UPDATE incidents SET response_status = 'acknowledged' WHERE id = $1
           RETURNING id, incident_type, response_status, acknowledged_by, acknowledged_at`,
          [id]
        );
        incident = { ...incident, ...updated.rows[0] };
        const actor = req.user.username;
        const detail = `Administrator ${actor} referred Incident #${id} (${incident.incident_type}) back to the dispatcher; task not yet handled.${note ? ` Note: ${note}` : ""}${cancelledRequestId ? ` Outstanding dispatch request #${cancelledRequestId} cancelled.` : ""}`;
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details) VALUES ($1, $2, 'INCIDENT_REFERRED_BACK', $3)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [req.user.id, id, detail]
        );
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: actor });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      incident = incidents.find((i) => i.id === id);
      if (!incident) return res.status(404).json({ error: "Incident not found" });
      if (incident.response_status !== "acknowledged") {
        return res.status(409).json({ error: "Only an acknowledged incident that has not been handed to a responder can be referred back" });
      }
      const open = dispatchRequests.find((r) => r.incident_id === id && !["completed", "cancelled"].includes(r.status));
      if (open) {
        open.status = "cancelled";
        open.handled_by = req.user.id;
        open.updated_at = new Date().toISOString();
        cancelledRequestId = open.id;
      }
      incident.response_status = "acknowledged";
      await addAuditLog(req.user.id, req.user.username, "INCIDENT_REFERRED_BACK", `Administrator ${req.user.username} referred Incident #${id} (${incident.incident_type}) back to the dispatcher; task not yet handled.${note ? ` Note: ${note}` : ""}${cancelledRequestId ? ` Outstanding dispatch request #${cancelledRequestId} cancelled.` : ""}`, id);
    }

    broadcastWebSocketMessage("INCIDENT_UPDATED", incident);
    if (cancelledRequestId) {
      broadcastWebSocketMessage("DISPATCH_UPDATED", { id: cancelledRequestId, status: "cancelled" });
    }
    res.json({ incident, message: "Incident referred back to the dispatcher queue for reassignment." });
  } catch (error) {
    console.error("[Database Error] Incident referral failed", error);
    res.status(500).json({ error: "Failed to refer incident back to the dispatcher" });
  }
});

app.get("/api/dispatch", requireAuth, requirePermission('dispatch_view'), async (_req, res) => {
  try {
    if (!pool) return res.json(dispatchRequests);
    const result = await pool.query(
      `SELECT d.id, d.incident_id, i.incident_type, c.location AS camera_location,
              d.responder_type, d.status, d.requested_by, requester.username AS requester_username,
              d.handled_by, handler.username AS handler_username, d.notes, d.created_at, d.updated_at
       FROM dispatch_requests d
       LEFT JOIN incidents i ON i.id = d.incident_id
       LEFT JOIN cameras c ON c.id = i.camera_id
       JOIN users requester ON requester.id = d.requested_by
       LEFT JOIN users handler ON handler.id = d.handled_by
       ORDER BY d.created_at DESC
       LIMIT 200`
    );
    res.json(result.rows);
  } catch (error) {
    console.error("[Database Error] Dispatch queue query failed", error);
    res.status(500).json({ error: "Failed to load dispatch requests" });
  }
});

app.post("/api/dispatch", requireAuth, requirePermission('dispatch_request'), async (req, res) => {
  const { incident_id: incidentId, responder_type: responderType, notes } = req.body;
  if (incidentId !== undefined && (!Number.isInteger(incidentId) || incidentId < 1)) {
    return res.status(400).json({ error: "incident_id must be a positive integer" });
  }
  if (responderType !== "Police" && responderType !== "Ambulance") {
    return res.status(400).json({ error: "responder_type must be Police or Ambulance" });
  }
  if (notes !== undefined && (typeof notes !== "string" || notes.length > 1000)) {
    return res.status(400).json({ error: "notes must be text no longer than 1,000 characters" });
  }

  try {
    const incident = incidentId === undefined
      ? undefined
      : pool
        ? (await pool.query(
            `SELECT i.id, i.incident_type, i.response_status, c.location AS camera_location
             FROM incidents i JOIN cameras c ON c.id = i.camera_id WHERE i.id = $1`,
            [incidentId]
          )).rows[0]
        : incidents.find((item) => item.id === incidentId);
    if (incidentId !== undefined && !incident) return res.status(404).json({ error: "Incident not found" });
    if (incident && (incident.response_status === "resolved" || incident.response_status === "false_alarm")) {
      return res.status(409).json({ error: "A responder cannot be requested for a closed incident" });
    }
    if (incident && !["acknowledged", "pending"].includes(incident.response_status)) {
      return res.status(409).json({ error: "A Security Officer must acknowledge the incident before requesting a responder" });
    }

    if (incidentId !== undefined) {
      const activeRequest = pool
        ? (await pool.query(
            `SELECT id FROM dispatch_requests
             WHERE incident_id = $1 AND status NOT IN ('completed', 'cancelled')
             LIMIT 1`,
            [incidentId]
          )).rows[0]
        : dispatchRequests.find(request =>
            request.incident_id === incidentId && !["completed", "cancelled"].includes(request.status)
          );
      if (activeRequest) {
        return res.status(409).json({ error: "An active responder request already exists for this incident" });
      }
    }

    const detail = incident
      ? `${req.user.username} requested ${responderType} for Incident #${incidentId} (${incident.incident_type}).`
      : `${req.user.username} requested a sector-wide ${responderType} response.`;
    let request: DispatchRequest;

    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const inserted = await client.query(
          `INSERT INTO dispatch_requests (incident_id, responder_type, requested_by, notes)
           VALUES ($1, $2, $3, $4)
           RETURNING id, incident_id, responder_type, status, requested_by, handled_by, notes, created_at, updated_at`,
          [incidentId ?? null, responderType, req.user.id, notes?.trim() || null]
        );
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details) VALUES ($1, $2, 'DISPATCH_REQUESTED', $3)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [req.user.id, incidentId ?? null, detail]
        );
        const row = inserted.rows[0];
        request = {
          ...row,
          incident_type: incident?.incident_type ?? null,
          camera_location: incident?.camera_location ?? null,
          requester_username: req.user.username,
          handler_username: null,
        };
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: req.user.username });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      request = {
        id: dispatchRequests.reduce((max, item) => Math.max(max, item.id), 0) + 1,
        incident_id: incidentId ?? null,
        incident_type: incident?.incident_type ?? null,
        camera_location: incident?.camera_location ?? null,
        responder_type: responderType,
        status: "requested",
        requested_by: req.user.id,
        requester_username: req.user.username,
        handled_by: null,
        handler_username: null,
        notes: notes?.trim() || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      dispatchRequests.unshift(request);
      await addAuditLog(req.user.id, req.user.username, "DISPATCH_REQUESTED", detail, incidentId);
    }

    broadcastWebSocketMessage("DISPATCH_REQUESTED", request, [1, 2, 3]);
    res.status(201).json({
      request,
      message: `${responderType} request sent to the dispatcher queue. An external agency integration is not configured.`,
    });
  } catch (error) {
    console.error("[Database Error] Dispatch request could not be persisted", error);
    res.status(500).json({ error: "Failed to save dispatch request" });
  }
});

app.patch("/api/dispatch/:id", requireAuth, requirePermission('dispatch_manage'), async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const nextStatus = req.body.status as DispatchStatus;
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid dispatch request ID" });
  if (!Object.hasOwn(DISPATCH_STATUS_TRANSITIONS, nextStatus)) {
    return res.status(400).json({ error: "Invalid dispatch status" });
  }

  try {
    let request: DispatchRequest | undefined;
    let updatedIncident: Incident | undefined;
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const allowedPreviousStatuses = Object.entries(DISPATCH_STATUS_TRANSITIONS)
          .filter(([, allowedStatuses]) => allowedStatuses.includes(nextStatus))
          .map(([status]) => status);
        const updated = await client.query(
          `UPDATE dispatch_requests SET status = $1, handled_by = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 AND status = ANY($4::varchar[])
           RETURNING id, incident_id, responder_type, status, requested_by, handled_by, notes, created_at, updated_at`,
          [nextStatus, req.user.id, id, allowedPreviousStatuses]
        );
        if (!updated.rows[0]) {
          const exists = await client.query("SELECT status FROM dispatch_requests WHERE id = $1", [id]);
          await client.query("ROLLBACK");
          if (!exists.rows[0]) return res.status(404).json({ error: "Dispatch request not found" });
          return res.status(409).json({ error: "This dispatch status transition is not allowed" });
        }
        const row = updated.rows[0];
        const related = await client.query(
          `SELECT i.incident_type, c.location AS camera_location, requester.username AS requester_username
           FROM dispatch_requests d
           LEFT JOIN incidents i ON i.id = d.incident_id
           LEFT JOIN cameras c ON c.id = i.camera_id
           JOIN users requester ON requester.id = d.requested_by
           WHERE d.id = $1`,
          [id]
        );
        const handler = await client.query("SELECT username FROM users WHERE id = $1", [req.user.id]);
        request = {
          ...row,
          ...related.rows[0],
          handler_username: handler.rows[0]?.username ?? null,
        };
        if (nextStatus === "dispatched" && row.incident_id !== null) {
          const incidentResult = await client.query(
            `UPDATE incidents AS i
             SET response_status = 'pending'
             FROM cameras AS c
             WHERE i.id = $1 AND c.id = i.camera_id
               AND i.response_status NOT IN ('resolved', 'false_alarm')
             RETURNING i.id, i.incident_type, i.timestamp, i.severity, i.camera_id,
                       c.location AS camera_location, i.response_status, i.acknowledged_by, i.acknowledged_at`,
            [row.incident_id]
          );
          if (!incidentResult.rows[0]) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "Cannot dispatch a responder for a closed or unavailable incident" });
          }
          updatedIncident = incidentResult.rows[0];
        }
        const auditAction = nextStatus === "dispatched" ? "RESPONDER_DISPATCHED" : "DISPATCH_STATUS_UPDATED";
        const auditDetails = nextStatus === "dispatched"
          ? `${req.user.username} marked ${row.responder_type} as dispatched${row.incident_id ? ` for Incident #${row.incident_id}` : " for the sector-wide request"}.`
          : `${req.user.username} changed dispatch request #${id} to ${nextStatus}.`;
        const audit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details)
           VALUES ($1, $2, $3, $4)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [req.user.id, row.incident_id, auditAction, auditDetails]
        );
        await client.query("COMMIT");
        auditLogs.unshift({ ...audit.rows[0], username: req.user.username });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      const current = dispatchRequests.find((item) => item.id === id);
      if (!current) return res.status(404).json({ error: "Dispatch request not found" });
      if (!isDispatchTransitionAllowed(current.status, nextStatus)) {
        return res.status(409).json({ error: "This dispatch status transition is not allowed" });
      }
      if (nextStatus === "dispatched" && current.incident_id !== null) {
        const incident = incidents.find(item => item.id === current.incident_id);
        if (!incident || incident.response_status === "resolved" || incident.response_status === "false_alarm") {
          return res.status(409).json({ error: "Cannot dispatch a responder for a closed or unavailable incident" });
        }
        incident.response_status = "pending";
        incident.dispatch_responder_type = current.responder_type;
        incident.dispatch_status = "dispatched";
        updatedIncident = incident;
      }
      current.status = nextStatus;
      current.handled_by = req.user.id;
      current.handler_username = req.user.username;
      current.updated_at = new Date().toISOString();
      request = current;
      const auditAction = nextStatus === "dispatched" ? "RESPONDER_DISPATCHED" : "DISPATCH_STATUS_UPDATED";
      const auditDetails = nextStatus === "dispatched"
        ? `${req.user.username} marked ${current.responder_type} as dispatched${current.incident_id ? ` for Incident #${current.incident_id}` : " for the sector-wide request"}.`
        : `${req.user.username} changed dispatch request #${id} to ${nextStatus}.`;
      await addAuditLog(req.user.id, req.user.username, auditAction, auditDetails, current.incident_id);
    }

    broadcastWebSocketMessage("DISPATCH_UPDATED", request, [1, 2, 3]);
    if (updatedIncident) broadcastWebSocketMessage("INCIDENT_UPDATED", updatedIncident, [1, 2, 3]);
    res.json(request);
  } catch (error) {
    console.error("[Database Error] Dispatch request update failed", error);
    res.status(500).json({ error: "Failed to update dispatch request" });
  }
});

// 4. Webhook Ingestion (From monitoring services or test simulator)
app.post("/api/alerts/twilio/status", async (req, res) => {
  if (!TWILIO_AUTH_TOKEN || !TWILIO_STATUS_CALLBACK_URL) {
    return res.status(503).json({ error: "Twilio status callbacks are not configured" });
  }

  const signature = req.header("x-twilio-signature") || "";
  if (!twilio.validateRequest(TWILIO_AUTH_TOKEN, signature, TWILIO_STATUS_CALLBACK_URL, req.body)) {
    return res.status(403).json({ error: "Invalid Twilio callback signature" });
  }

  const messageSid = req.body.MessageSid || req.body.SmsSid;
  const messageStatus = req.body.MessageStatus || req.body.SmsStatus;
  if (typeof messageSid !== "string" || typeof messageStatus !== "string") {
    return res.status(400).json({ error: "Missing Twilio message SID or status" });
  }

  const status = mapTwilioStatus(messageStatus);
  const errorMessage = status === "failed" && req.body.ErrorCode
    ? `Twilio delivery failed (${String(req.body.ErrorCode)})`
    : null;

  try {
    if (pool) {
      const result = await pool.query(
        `UPDATE alerts SET status = $1, error_message = $2
         WHERE provider_message_sid = $3 RETURNING id`,
        [status, errorMessage, messageSid]
      );
      if (result.rowCount === 0) return res.status(404).json({ error: "Alert for Twilio message was not found" });
    } else {
      const alert = alerts.find(item => item.provider_message_sid === messageSid);
      if (!alert) return res.status(404).json({ error: "Alert for Twilio message was not found" });
      alert.status = status;
      alert.error_message = errorMessage || undefined;
    }

    return res.status(204).end();
  } catch (error) {
    console.error("[Alert Error] Failed to save Twilio delivery status", error);
    return res.status(500).json({ error: "Failed to update alert delivery status" });
  }
});

app.post("/api/detections/webhook", requireWebhookAuth, async (req, res) => {
  try {
    const { camera_id, incident_type, severity, model_name, confidence_score, metadata, evidence_image } = req.body;

    if (typeof incident_type !== "string" || !incident_type.trim() || typeof confidence_score !== "number" ||
      !Number.isFinite(confidence_score) || confidence_score < 0 || confidence_score > 1) {
      return res.status(400).json({ error: "Missing required fields: incident_type and confidence_score" });
    }
    if (severity !== undefined && !["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(severity)) {
      return res.status(400).json({ error: "severity must be CRITICAL, HIGH, MEDIUM, or LOW" });
    }
    if (camera_id !== undefined && (!Number.isInteger(camera_id) || camera_id < 1)) {
      return res.status(400).json({ error: "camera_id must be a positive integer" });
    }
    if (model_name !== undefined && (typeof model_name !== "string" || !model_name.trim())) {
      return res.status(400).json({ error: "model_name must be non-empty text" });
    }
    if (metadata !== undefined && (metadata === null || typeof metadata !== "object" || Array.isArray(metadata))) {
      return res.status(400).json({ error: "metadata must be a JSON object" });
    }
    if (evidence_image !== undefined && evidence_image !== null && typeof evidence_image !== "string") {
      return res.status(400).json({ error: "evidence_image must be a string or null" });
    }
    if (typeof evidence_image === "string" && Buffer.byteLength(evidence_image, "utf8") > MAX_WEBHOOK_EVIDENCE_BYTES) {
      return res.status(413).json({ error: "Evidence image exceeds the 20 MB limit" });
    }

    const camId = camera_id ?? 1;
    let cam = cameras.find(c => c.id === camId) || cameras[0];
    if (pool) {
      const cameraResult = await pool.query(
        "SELECT id, location, stream_url, status, created_at FROM cameras WHERE id = $1",
        [camId]
      );
      if (!cameraResult.rows[0]) {
        return res.status(400).json({ error: `Camera ${camId} does not exist in the configured database` });
      }
      cam = cameraResult.rows[0];
    }
    if (!cam) return res.status(400).json({ error: "No camera is available for this detection" });

    // Determine severity
    const determinedSeverity = severity || (confidence_score > 0.88 ? "CRITICAL" : "HIGH");
    const now = new Date().toISOString();
    const outboundAlerts = prepareOutboundAlerts();

    let newIncidentId: number;
    let detectionId: number;
    let incidentCreatedAudit: AuditLog | undefined;

    // 1. Persist the incident and its related records together when PostgreSQL is enabled.
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const incidentResult = await client.query(
          `INSERT INTO incidents (incident_type, timestamp, severity, camera_id, response_status)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [incident_type || "Threat Detected", now, determinedSeverity, cam.id, "unacknowledged"]
        );
        newIncidentId = incidentResult.rows[0].id;

        // Insert detection record
        const detectionResult = await client.query(
          `INSERT INTO detections (incident_id, model_name, confidence_score, metadata, evidence_image_path, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [newIncidentId, model_name || "VisionEngine", confidence_score, JSON.stringify(metadata || {}), evidence_image || null, now]
        );
        detectionId = detectionResult.rows[0].id;

        const creationAudit = await client.query(
          `INSERT INTO audit_logs (user_id, incident_id, action, details, timestamp)
           VALUES (NULL, $1, 'INCIDENT_CREATED', $2, $3)
           RETURNING id, user_id, incident_id, action, details, timestamp`,
          [newIncidentId, `Incident #${newIncidentId} created from ${incident_type || "Threat Detected"} on Camera #${cam.id}.`, now]
        );
        incidentCreatedAudit = { ...creationAudit.rows[0], username: "SYSTEM_ENGINE" };

        for (const alert of outboundAlerts) {
          const alertResult = await client.query(
            `INSERT INTO alerts (incident_id, notification_channel, delivery_time, status, error_message)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [newIncidentId, alert.notification_channel, now, alert.status, alert.error_message || null]
          );
          alert.id = alertResult.rows[0].id;
          alert.incident_id = newIncidentId;
        }

        await client.query("COMMIT");
        console.log(`[DB Write] Incident #${newIncidentId} persisted to PostgreSQL`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else {
      // Fallback: in-memory only
      newIncidentId = 100 + incidents.length + 1;
      detectionId = detections.length + 1;
      outboundAlerts.forEach((alert, index) => {
        alert.id = alerts.length + index + 1;
        alert.incident_id = newIncidentId;
      });
    }

    // 2. Create Incident in Memory (for fast access)
    const newIncident: Incident = {
      id: newIncidentId,
      incident_type: incident_type || "Threat Detected",
      timestamp: now,
      severity: determinedSeverity,
      camera_id: cam.id,
      camera_location: cam.location,
      response_status: "unacknowledged",
    };
    incidents.unshift(newIncident);

    // 3. Create Detection Record in Memory
    const newDetection: Detection = {
      id: detectionId,
      incident_id: newIncidentId,
      model_name: model_name || "VisionEngine",
      confidence_score,
      metadata: metadata || {},
      evidence_image_path: evidence_image || null,
      created_at: now,
    };
    detections.unshift(newDetection);

    // 4. Send configured alerts and persist their actual delivery state.
    for (const alert of outboundAlerts) {
      await sendOutboundAlert(alert, newIncident, cam);
      if (pool) {
        try {
          await pool.query(
            `UPDATE alerts SET status = $1, provider_message_sid = $2, error_message = $3
             WHERE id = $4`,
            [alert.status, alert.provider_message_sid || null, alert.error_message || null, alert.id]
          );
        } catch (error) {
          console.error(`[Alert Error] Could not persist ${alert.notification_channel} delivery status for incident #${newIncidentId}`, error);
        }
      }
    }
    alerts.unshift(...outboundAlerts);

    // 5. Audit Log
    if (incidentCreatedAudit) {
      auditLogs.unshift(incidentCreatedAudit);
    } else {
      await addAuditLog(
        null,
        "SYSTEM_ENGINE",
        "INCIDENT_CREATED",
        `Incident #${newIncidentId} created from ${incident_type || "Threat Detected"} on Camera #${cam.id}.`,
        newIncidentId,
      );
    }
    await addAuditLog(
      null,
      "SYSTEM_ENGINE",
      "DETECTION_TRIGGERED",
      `Camera #${cam.id} detected ${incident_type} (${(confidence_score * 100).toFixed(1)}% conf)`,
      newIncidentId,
    );

    // 6. Broadcast to all Connected WebSockets
    const payload = {
      incident: newIncident,
      detection: newDetection,
      alerts: outboundAlerts,
    };
    broadcastWebSocketMessage("NEW_THREAT_DETECTION", payload, [1, 2, 3]);

    console.log(`[Threat Event] Ingested ${incident_type} for Camera #${cam.id} -> Incident #${newIncidentId}`);
    res.status(201).json({
      success: true,
      incident_id: newIncidentId,
      detection_id: detectionId,
      alerts: outboundAlerts.map(({ id, notification_channel, status, error_message }) => ({
        id,
        notification_channel,
        status,
        error_message,
      })),
    });
  } catch (error: any) {
    console.error("[Webhook Error]", error);
    res.status(500).json({ error: "Detection processing failed", message: error.message || "Unable to process the incoming detection payload." });
  }
});

// 5. Dashboard Summary Metrics
app.get("/api/dashboard/summary", requireAuth, requirePermission('dashboard'), async (req, res) => {
  if (pool) {
    try {
      const [counts, severityRows, typeRows, recentRows] = await Promise.all([
        pool.query(`
          SELECT
            (SELECT COUNT(*)::int FROM incidents) AS total_incidents,
            (SELECT COUNT(*)::int FROM incidents WHERE response_status = 'unacknowledged') AS unacknowledged_incidents,
            (SELECT COUNT(*)::int FROM alerts WHERE status IN ('sent', 'queued')) AS active_alerts,
            (SELECT COUNT(*)::int FROM cameras WHERE status = 'active') AS active_cameras_count,
            (SELECT COUNT(*)::int FROM cameras) AS total_cameras_count
        `),
        pool.query("SELECT severity, COUNT(*)::int AS count FROM incidents GROUP BY severity"),
        pool.query("SELECT incident_type, COUNT(*)::int AS count FROM incidents GROUP BY incident_type"),
        pool.query(`
          SELECT i.id, i.incident_type, i.timestamp, i.severity, i.camera_id,
                 c.location AS camera_location, i.response_status,
                 i.acknowledged_by, i.acknowledged_at,
                 (SELECT row_to_json(d) FROM detections d
                  WHERE d.incident_id = i.id ORDER BY d.created_at DESC LIMIT 1) AS detection
          FROM incidents i
          LEFT JOIN cameras c ON c.id = i.camera_id
          ORDER BY i.timestamp DESC
          LIMIT 5
        `),
      ]);
      const metrics = counts.rows[0];
      const incidents_by_severity = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
      for (const row of severityRows.rows) {
        incidents_by_severity[row.severity as keyof typeof incidents_by_severity] = row.count;
      }
      const incidents_by_type = Object.fromEntries(
        typeRows.rows.map(row => [row.incident_type, row.count])
      );
      return res.json({
        ...metrics,
        system_health_pct: Math.round((metrics.active_cameras_count / Math.max(metrics.total_cameras_count, 1)) * 100),
        avg_response_time_minutes: 2.4,
        incidents_by_severity,
        incidents_by_type,
        recent_incidents: recentRows.rows,
      });
    } catch (error) {
      console.error("[Database Error] Dashboard query failed", error);
      return res.status(500).json({ error: "Failed to read dashboard data from the configured database" });
    }
  }

  const total_incidents = incidents.length;
  const unacknowledged_incidents = incidents.filter(i => i.response_status === "unacknowledged").length;
  const active_alerts = alerts.filter(a => a.status === "sent" || a.status === "queued").length;
  const active_cameras_count = cameras.filter(c => c.status === "active").length;
  const total_cameras_count = cameras.length;
  
  const system_health_pct = Math.round((active_cameras_count / Math.max(total_cameras_count, 1)) * 100);

  // Severity Distribution
  const incidents_by_severity = {
    CRITICAL: incidents.filter(i => i.severity === "CRITICAL").length,
    HIGH: incidents.filter(i => i.severity === "HIGH").length,
    MEDIUM: incidents.filter(i => i.severity === "MEDIUM").length,
    LOW: incidents.filter(i => i.severity === "LOW").length,
  };

  // Type Distribution
  const incidents_by_type: Record<string, number> = {};
  incidents.forEach(i => {
    incidents_by_type[i.incident_type] = (incidents_by_type[i.incident_type] || 0) + 1;
  });

  res.json({
    total_incidents,
    unacknowledged_incidents,
    active_alerts,
    active_cameras_count,
    total_cameras_count,
    system_health_pct,
    avg_response_time_minutes: 2.4,
    incidents_by_severity,
    incidents_by_type,
    recent_incidents: incidents.slice(0, 5).map(i => ({
      ...i,
      detection: detections.find(d => d.incident_id === i.id) || null,
    })),
  });
});

// 6. Audit Logs
app.get("/api/audit-logs", requireAuth, requirePermission('audit_logs'), async (req, res) => {
  if (!pool) return res.json(auditLogs);
  try {
    const result = await pool.query(
      `SELECT a.id, a.user_id, a.incident_id, u.username, a.action, a.details, a.timestamp
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.timestamp DESC
       LIMIT 500`
    );
    res.json(result.rows);
  } catch (error) {
    console.error("[Database Error] Audit log query failed", error);
    res.status(500).json({ error: "Failed to read audit logs from the configured database" });
  }
});

// 7. Review analysis API endpoint for uploaded footage or frame content
app.post("/api/ai/analyze-frame", requireAuth, requirePermission('ai_lab'), async (req, res) => {
  const { image, video, prompt } = req.body;
  if (Boolean(image) === Boolean(video) || (image && typeof image !== "string") || (video && typeof video !== "string")) {
    return res.status(400).json({ error: "Provide exactly one supported image or video file." });
  }

  const media = image || video;
  const dataUrlMatch = /^data:(image\/(?:jpeg|png|webp)|video\/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/]*={0,2})$/.exec(media);
  if (!dataUrlMatch) {
    return res.status(400).json({ error: "The uploaded file must be a supported JPEG, PNG, WebP, MP4, WebM, or MOV data URL." });
  }
  if (image && !dataUrlMatch[1].startsWith("image/")) {
    return res.status(400).json({ error: "Image upload content does not match an image file." });
  }
  if (video && !dataUrlMatch[1].startsWith("video/")) {
    return res.status(400).json({ error: "Video upload content does not match a video file." });
  }
  const mediaBytes = Buffer.from(dataUrlMatch[2], "base64");
  if (mediaBytes.byteLength > MAX_REVIEW_UPLOAD_BYTES) {
    return res.status(413).json({ error: "Choose a file smaller than 14 MB for inline AI analysis." });
  }
  if (typeof prompt === "string" && prompt.length > 1000) {
    return res.status(400).json({ error: "The additional review prompt must be 1,000 characters or fewer." });
  }
  if (prompt !== undefined && typeof prompt !== "string") {
    return res.status(400).json({ error: "The additional review prompt must be text." });
  }

  if (!GENAI_SERVICE_TOKEN || /^(MY_|YOUR_|CHANGE_ME|CHANGEME|<.*>|replace_with)/i.test(GENAI_SERVICE_TOKEN.trim())) {
    return res.status(503).json({ error: "The internal GenAI service is not configured. Set GENAI_SERVICE_TOKEN in .env and restart the services." });
  }

  try {
    const serviceResponse = await fetch(`${GENAI_SERVICE_URL}/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GENAI_SERVICE_TOKEN}`,
      },
      body: JSON.stringify({
        mime_type: dataUrlMatch[1],
        media_base64: dataUrlMatch[2],
        prompt: prompt?.trim() || "",
      }),
      signal: AbortSignal.timeout(120000),
    });

    const serviceResult = await serviceResponse.json().catch(() => ({}));
    if (!serviceResponse.ok) {
      return res.status(serviceResponse.status === 503 ? 503 : 502).json({
        error: serviceResult.error || "The GenAI service could not analyze the uploaded media.",
      });
    }

    const result = serviceResult;
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("The GenAI service returned a non-object analysis result.");
    }
    const validSeverity = ["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(result.severity);
    const validIncident = result.incident_type === null || ["Weapon Detected", "Fall/Collapse"].includes(result.incident_type);
    if (
      typeof result.threat_detected !== "boolean" ||
      !validIncident ||
      typeof result.confidence_score !== "number" ||
      result.confidence_score < 0 ||
      result.confidence_score > 1 ||
      !validSeverity ||
      typeof result.analysis_summary !== "string" ||
      !Array.isArray(result.bounding_boxes) ||
      !Array.isArray(result.recommended_actions)
    ) {
      throw new Error("The GenAI service returned an invalid analysis result.");
    }
    return res.json(result);
  } catch (error) {
    console.error("[AI Review Error] Security review processing failed", error);
    return res.status(502).json({ error: "AI review failed. Check that the Python GenAI service is running and Gemini API access is configured." });
  }
});

// =============================================================================
// FRONTEND SERVING & VITE INTEGRATION
// =============================================================================

async function startServer() {
  const databaseReady = await ensureDatabaseReady();
  if (databaseReady) {
    console.log("[Database] PostgreSQL connection established and schema is ready.");
  } else {
    console.warn("[Database] No database configured; running with in-memory data only.");
  }

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`=============================================================`);
    console.log(` Threat Detection Express & WebSocket Server Live on Port ${PORT}`);
    console.log(` Webhook Listener: http://0.0.0.0:${PORT}/api/detections/webhook`);
    console.log(` WebSocket Stream: ws://0.0.0.0:${PORT}`);
    console.log(`=============================================================`);
  });
}

startServer().catch(error => {
  console.error("[Startup Error] Server failed to start", error);
  process.exitCode = 1;
});
