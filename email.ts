import nodemailer, { type Transporter } from "nodemailer";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  secureSettingValid: boolean;
  username: string;
  password: string;
  from: string;
  recipients: string[];
}

export interface IncidentEmail {
  id: number;
  incident_type: string;
  severity: string;
  timestamp: string;
}

export interface IncidentEmailCamera {
  location: string;
}

const EMAIL_ADDRESS_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DEFAULT_INCIDENT_TIME_ZONE = "Africa/Johannesburg";

export function formatIncidentTimestamp(timestamp: string, timeZone = DEFAULT_INCIDENT_TIME_ZONE) {
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(new Date(timestamp));
}

export function isValidEmailAddress(value: string) {
  return value.length <= 254 && EMAIL_ADDRESS_PATTERN.test(value);
}

export function readSmtpSettings(env: NodeJS.ProcessEnv): SmtpSettings {
  const host = env.SMTP_HOST?.trim() || "";
  const rawPort = env.SMTP_PORT?.trim() || "587";
  const secureValue = env.SMTP_SECURE?.trim().toLowerCase() || "false";
  const password = env.SMTP_PASSWORD || "";

  return {
    host,
    port: Number(rawPort),
    secure: secureValue === "true",
    secureSettingValid: secureValue === "true" || secureValue === "false",
    username: env.SMTP_USER?.trim() || "",
    password: host.toLowerCase() === "smtp.gmail.com" ? password.replace(/\s/g, "") : password,
    from: env.SMTP_FROM?.trim() || "",
    recipients: (env.ALERT_EMAIL_RECIPIENTS || "").split(",").map(value => value.trim()).filter(Boolean),
  };
}

export function getSmtpConfigurationError(settings: SmtpSettings) {
  if (!settings.host) return "SMTP_HOST is not configured";
  if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535) {
    return "SMTP_PORT must be a valid port number";
  }
  if (!settings.secureSettingValid) return "SMTP_SECURE must be true or false";
  if (!settings.username || !settings.password) return "SMTP_USER and SMTP_PASSWORD must be configured";
  if (!isValidEmailAddress(settings.from)) return "SMTP_FROM must be a valid email address";
  return undefined;
}

export function createSmtpTransport(settings: SmtpSettings): Transporter {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: !settings.secure,
    auth: {
      user: settings.username,
      pass: settings.password,
    },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
  });
}

export async function sendIncidentEmail(
  transport: Transporter,
  from: string,
  recipient: string,
  incident: IncidentEmail,
  camera: IncidentEmailCamera,
  timeZone = process.env.INCIDENT_TIME_ZONE || DEFAULT_INCIDENT_TIME_ZONE,
) {
  const result = await transport.sendMail({
    from,
    to: recipient,
    subject: `[${incident.severity}] Security alert: ${incident.incident_type}`,
    text: [
      "A security event was detected.",
      "",
      `Incident: ${incident.incident_type}`,
      `Severity: ${incident.severity}`,
      `Camera: ${camera.location}`,
      `Time: ${formatIncidentTimestamp(incident.timestamp, timeZone)}`,
      `Incident ID: ${incident.id}`,
      "",
      "Review the security dashboard and follow response procedures.",
    ].join("\n"),
  });

  const accepted = result.accepted.some(address => address.toLowerCase() === recipient.toLowerCase());
  if (!accepted) {
    throw new Error("SMTP server did not accept the configured recipient");
  }
}
