export interface IncidentReportRow {
  incidentId: number;
  incidentType: string;
  camera: string;
  severity: string;
  securityOwner: string;
  status: string;
  dispatchInitiator: string;
  timestamp: string;
}

export interface DispatchReportRow {
  initiator: string;
  detail: string;
  timestamp: string;
}

export interface ReportSummaryMetric {
  label: string;
  value: string | number;
  detail: string;
}

function csvCell(value: string | number) {
  const text = String(value);
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

function htmlText(value: string | number) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimestamp(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

export function createIncidentReportCsv(
  summary: ReportSummaryMetric[],
  incidents: IncidentReportRow[],
  dispatches: DispatchReportRow[],
  generatedAt: string,
) {
  const records: Array<Array<string | number>> = [
    ['Incident Security Report'],
    ['Generated', generatedAt],
    [],
    ['Summary'],
    ['Metric', 'Value', 'Details'],
    ...summary.map(({ label, value, detail }) => [label, value, detail]),
    [],
    ['Incident Records'],
    ['Incident ID', 'Incident Type', 'Camera / Zone', 'Severity', 'Security Owner', 'Status', 'Dispatch Started By', 'Timestamp'],
    ...incidents.map((incident) => [
      incident.incidentId,
      incident.incidentType,
      incident.camera,
      incident.severity,
      incident.securityOwner,
      incident.status,
      incident.dispatchInitiator,
      incident.timestamp,
    ]),
    [],
    ['Dispatch Initiation Log'],
    ['Initiator', 'Details', 'Timestamp'],
    ...dispatches.map((dispatch) => [dispatch.initiator, dispatch.detail, dispatch.timestamp]),
  ];

  return records.map((record) => record.map(csvCell).join(',')).join('\r\n');
}

export function createIncidentReportHtml(
  summary: ReportSummaryMetric[],
  incidents: IncidentReportRow[],
  dispatches: DispatchReportRow[],
  generatedAt: string,
) {
  const summaryRows = summary.map(({ label, value, detail }) => `
    <tr><th>${htmlText(label)}</th><td>${htmlText(value)}</td><td>${htmlText(detail)}</td></tr>
  `).join('');
  const incidentRows = incidents.map((incident) => `
    <tr>
      <td>#${htmlText(incident.incidentId)} ${htmlText(incident.incidentType)}</td>
      <td>${htmlText(incident.camera)}</td>
      <td>${htmlText(incident.severity)}</td>
      <td>${htmlText(incident.securityOwner)}</td>
      <td>${htmlText(incident.status)}</td>
      <td>${htmlText(incident.dispatchInitiator)}</td>
      <td>${htmlText(formatTimestamp(incident.timestamp))}</td>
    </tr>
  `).join('');
  const dispatchRows = dispatches.map((dispatch) => `
    <tr>
      <td>${htmlText(dispatch.initiator)}</td>
      <td>${htmlText(dispatch.detail)}</td>
      <td>${htmlText(formatTimestamp(dispatch.timestamp))}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Incident Security Report</title>
  <style>
    body { color: #172033; font: 12px Arial, sans-serif; margin: 32px; }
    h1 { font-size: 22px; margin: 0 0 6px; }
    h2 { font-size: 15px; margin: 24px 0 8px; }
    p { color: #526078; margin: 0; }
    table { border-collapse: collapse; margin-top: 8px; width: 100%; }
    th, td { border: 1px solid #cbd2dc; padding: 7px; text-align: left; vertical-align: top; }
    th { background: #eef1f5; }
    tr { break-inside: avoid; }
    @media print {
      body { margin: 12mm; }
      h2 { break-after: avoid; }
      thead { display: table-header-group; }
    }
  </style>
</head>
<body>
  <h1>Incident Security Report</h1>
  <p>Generated: ${htmlText(generatedAt)}</p>
  <h2>Summary</h2>
  <table><thead><tr><th>Metric</th><th>Value</th><th>Details</th></tr></thead><tbody>${summaryRows}</tbody></table>
  <h2>Incident Records (${incidents.length})</h2>
  <table>
    <thead><tr><th>Incident</th><th>Camera / Zone</th><th>Severity</th><th>Security</th><th>Status</th><th>Dispatch Started By</th><th>Timestamp</th></tr></thead>
    <tbody>${incidentRows || '<tr><td colspan="7">No incidents recorded.</td></tr>'}</tbody>
  </table>
  <h2>Dispatch Initiation Log (${dispatches.length})</h2>
  <table>
    <thead><tr><th>Initiator</th><th>Details</th><th>Timestamp</th></tr></thead>
    <tbody>${dispatchRows || '<tr><td colspan="3">No dispatch events recorded.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}
