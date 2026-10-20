export const ROLE_PERMISSIONS = {
  1: ['dashboard', 'cameras', 'incidents', 'ai_lab', 'audit_logs', 'dispatch', 'acknowledge', 'resolve'],
  2: ['dashboard', 'cameras', 'incidents', 'dispatch', 'acknowledge', 'resolve'],
  3: ['dashboard', 'incidents', 'dispatch'],
  4: ['dashboard', 'audit_logs'],
};

export const canAccess = (roleId, permission) => {
  const permissions = ROLE_PERMISSIONS[roleId] || [];
  return permissions.includes(permission);
};
