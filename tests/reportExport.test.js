import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIncidentReportCsv,
  createIncidentReportHtml,
} from '../src/reportExport.ts';

const summary = [{ label: 'Open cases', value: 2, detail: 'Awaiting triage' }];
const incidents = [{
  incidentId: 7,
  incidentType: 'Weapon, "possible"',
  camera: 'North entrance',
  severity: 'CRITICAL',
  securityOwner: 'Unassigned',
  status: 'unacknowledged',
  dispatchInitiator: 'No dispatch recorded',
  timestamp: '2026-11-07T08:00:00.000Z',
}];
const dispatches = [{
  initiator: 'operator',
  detail: 'Dispatch simulation',
  timestamp: '2026-11-07T08:01:00.000Z',
}];

test('creates a CSV report with escaped values and summary sections', () => {
  const csv = createIncidentReportCsv(summary, incidents, dispatches, 'Nov 7, 2026');

  assert.match(csv, /"Incident Security Report"/);
  assert.match(csv, /"Summary"/);
  assert.match(csv, /"Incident Records"/);
  assert.match(csv, /"Dispatch Initiation Log"/);
  assert.match(csv, /"Weapon, ""possible"""/);
  assert.match(csv, /"Open cases","2","Awaiting triage"/);
});

test('protects spreadsheet cells from formula injection', () => {
  const csv = createIncidentReportCsv([], [{
    ...incidents[0],
    incidentType: '=HYPERLINK("https://example.invalid")',
  }], [], 'now');

  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.invalid""\)"/);
});

test('creates a printable report and escapes untrusted HTML content', () => {
  const html = createIncidentReportHtml(
    summary,
    [{ ...incidents[0], incidentType: '<img src=x onerror=alert(1)>' }],
    dispatches,
    'Nov 7, 2026',
  );

  assert.match(html, /Incident Security Report/);
  assert.match(html, /Summary/);
  assert.match(html, /Dispatch Initiation Log/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
});

test('includes explicit empty-state rows in the printable report', () => {
  const html = createIncidentReportHtml([], [], [], 'now');

  assert.match(html, /No incidents recorded\./);
  assert.match(html, /No dispatch events recorded\./);
});
