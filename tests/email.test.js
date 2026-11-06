import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatIncidentTimestamp,
  getSmtpConfigurationError,
  isValidEmailAddress,
  readSmtpSettings,
  sendIncidentEmail,
} from '../email.ts';

test('reads SMTP settings and normalizes Gmail App Password formatting', () => {
  const settings = readSmtpSettings({
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_USER: 'sender@example.com',
    SMTP_PASSWORD: 'abcd efgh ijkl mnop',
    SMTP_FROM: 'sender@example.com',
    ALERT_EMAIL_RECIPIENTS: 'first@example.com, second@example.com ',
  });

  assert.equal(settings.password, 'abcdefghijklmnop');
  assert.deepEqual(settings.recipients, ['first@example.com', 'second@example.com']);
  assert.equal(getSmtpConfigurationError(settings), undefined);
});

test('reports invalid SMTP settings without exposing credentials', () => {
  const settings = readSmtpSettings({
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: 'not-a-port',
    SMTP_USER: 'sender@example.com',
    SMTP_PASSWORD: 'private-value',
    SMTP_FROM: 'sender@example.com',
  });

  const error = getSmtpConfigurationError(settings);
  assert.equal(error, 'SMTP_PORT must be a valid port number');
  assert.equal(error?.includes('private-value'), false);
});

test('validates email addresses', () => {
  assert.equal(isValidEmailAddress('recipient@example.com'), true);
  assert.equal(isValidEmailAddress('not-an-email'), false);
});

test('formats UTC incident timestamps in South African time with an explicit timezone', () => {
  assert.equal(
    formatIncidentTimestamp('2026-11-06T16:36:09.935Z'),
    '06 Nov 2026, 18:36:09 SAST',
  );
});

test('sends an incident email and requires SMTP acceptance of the recipient', async () => {
  let message;
  const transport = {
    sendMail: async value => {
      message = value;
      return { accepted: ['recipient@example.com'] };
    },
  };

  await sendIncidentEmail(
    transport,
    'sender@example.com',
    'recipient@example.com',
    { id: 42, incident_type: 'Weapon Detected', severity: 'CRITICAL', timestamp: '2026-11-06T08:00:00Z' },
    { location: 'Main Entrance' },
    'Africa/Johannesburg',
  );

  assert.equal(message.to, 'recipient@example.com');
  assert.match(message.subject, /CRITICAL/);
  assert.match(message.text, /Time: 06 Nov 2026, 10:00:00 SAST/);
  assert.match(message.text, /Incident ID: 42/);
});

test('fails when SMTP did not accept the configured recipient', async () => {
  const transport = { sendMail: async () => ({ accepted: [], rejected: ['recipient@example.com'] }) };

  await assert.rejects(
    sendIncidentEmail(
      transport,
      'sender@example.com',
      'recipient@example.com',
      { id: 42, incident_type: 'Weapon Detected', severity: 'CRITICAL', timestamp: '2026-11-06T08:00:00Z' },
      { location: 'Main Entrance' },
      'Africa/Johannesburg',
    ),
    /did not accept the configured recipient/,
  );
});
