import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_PERMISSIONS, canAccess } from '../auth.js';

test('super admin has all permissions', () => {
  assert.ok(canAccess(1, 'dashboard'));
  assert.ok(canAccess(1, 'ai_lab'));
  assert.ok(canAccess(1, 'resolve'));
});

test('security officer cannot access audit logs', () => {
  assert.equal(canAccess(2, 'audit_logs'), false);
  assert.equal(canAccess(2, 'cameras'), true);
});

test('auditor is read-only', () => {
  assert.ok(canAccess(4, 'audit_logs'));
  assert.equal(canAccess(4, 'ai_lab'), false);
  assert.equal(canAccess(4, 'resolve'), false);
});

test('role permissions are defined for supported roles', () => {
  assert.deepEqual(ROLE_PERMISSIONS[1], [
    'dashboard',
    'cameras',
    'incidents',
    'ai_lab',
    'audit_logs',
    'dispatch',
    'acknowledge',
    'resolve',
  ]);
});
