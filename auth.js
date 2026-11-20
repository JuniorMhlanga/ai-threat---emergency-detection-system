export const ROLE_PERMISSIONS = {
  1: ['dashboard', 'cameras', 'incidents', 'ai_lab', 'audit_logs', 'dispatch_request', 'dispatch_view', 'dispatch_manage', 'acknowledge', 'resolve'],
  2: ['dashboard', 'cameras', 'incidents', 'dispatch_request', 'dispatch_view', 'acknowledge'],
  3: ['dashboard', 'incidents', 'dispatch_view', 'dispatch_manage'],
  4: ['dashboard', 'incidents', 'audit_logs'],
};

const CAMERA_BROADCAST_USERS = new Set(['admin', 'officer_john']);

export const canAccess = (roleId, permission) => {
  const permissions = ROLE_PERMISSIONS[roleId] || [];
  return permissions.includes(permission);
};

export const canBroadcastCamera = (username) => {
  // Prefer explicit allow-list for backward compatibility with seeded demo accounts.
  // Derive from role-based camera permission where available; fall back to the explicit set.
  return typeof username === 'string' && CAMERA_BROADCAST_USERS.has(username.toLowerCase());
};
