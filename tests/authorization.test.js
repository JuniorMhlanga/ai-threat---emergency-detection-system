import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_PERMISSIONS, canAccess, canBroadcastCamera } from '../auth.js';

test('super admin has all permissions', () => {
  assert.ok(canAccess(1, 'dashboard'));
  assert.ok(canAccess(1, 'ai_lab'));
  assert.ok(canAccess(1, 'resolve'));
});

test('security officer can acknowledge and flag false alerts but cannot request dispatch, manage dispatch, or access audit logs', () => {
  assert.equal(canAccess(2, 'audit_logs'), false);
  assert.equal(canAccess(2, 'cameras'), true);
  assert.equal(canAccess(2, 'acknowledge'), true);
  assert.equal(canAccess(2, 'dispatch_request'), false);
  assert.equal(canAccess(2, 'dispatch_view'), true);
  assert.equal(canAccess(2, 'dispatch_manage'), false);
  assert.equal(canAccess(2, 'resolve'), false);
  assert.equal(canAccess(2, 'flag_false_alarm'), true);
  assert.equal(canAccess(2, 'refer_back'), false);
});

test('dispatcher can request and manage dispatch and flag false alerts but cannot acknowledge or resolve incidents', () => {
  assert.equal(canAccess(3, 'dispatch_view'), true);
  assert.equal(canAccess(3, 'dispatch_manage'), true);
  assert.equal(canAccess(3, 'dispatch_request'), true);
  assert.equal(canAccess(3, 'incidents'), true);
  assert.equal(canAccess(3, 'acknowledge'), false);
  assert.equal(canAccess(3, 'resolve'), false);
  assert.equal(canAccess(3, 'flag_false_alarm'), true);
  assert.equal(canAccess(3, 'refer_back'), false);
});

test('only admins and dispatchers can submit dispatch requests', () => {
  assert.equal(canAccess(1, 'dispatch_request'), true);
  assert.equal(canAccess(2, 'dispatch_request'), false);
  assert.equal(canAccess(3, 'dispatch_request'), true);
  assert.equal(canAccess(4, 'dispatch_request'), false);
});

test('security officer and dispatcher can flag incidents as false alarms', () => {
  assert.equal(canAccess(1, 'flag_false_alarm'), true);
  assert.equal(canAccess(2, 'flag_false_alarm'), true);
  assert.equal(canAccess(3, 'flag_false_alarm'), true);
  assert.equal(canAccess(4, 'flag_false_alarm'), false);
});

test('only administrators can refer incidents back to the dispatcher', () => {
  assert.equal(canAccess(1, 'refer_back'), true);
  assert.equal(canAccess(2, 'refer_back'), false);
  assert.equal(canAccess(3, 'refer_back'), false);
  assert.equal(canAccess(4, 'refer_back'), false);
});

test('only dispatchers and admins can manage dispatch request status', () => {
  assert.equal(canAccess(1, 'dispatch_manage'), true);
  assert.equal(canAccess(2, 'dispatch_manage'), false);
  assert.equal(canAccess(3, 'dispatch_manage'), true);
  assert.equal(canAccess(4, 'dispatch_manage'), false);
});

test('auditor can review incidents and logs but cannot perform response actions', () => {
  assert.ok(canAccess(4, 'audit_logs'));
  assert.ok(canAccess(4, 'incidents'));
  assert.equal(canAccess(4, 'ai_lab'), false);
  assert.equal(canAccess(4, 'acknowledge'), false);
  assert.equal(canAccess(4, 'dispatch_view'), false);
  assert.equal(canAccess(4, 'resolve'), false);
});

test('role permissions are defined for supported roles', () => {
  assert.deepEqual(ROLE_PERMISSIONS[1], [
    'dashboard',
    'cameras',
    'incidents',
    'ai_lab',
    'audit_logs',
    'dispatch_request',
    'dispatch_view',
    'dispatch_manage',
    'acknowledge',
    'resolve',
    'flag_false_alarm',
    'refer_back',
  ]);
});

test('only admin and officer_john can broadcast a browser camera', () => {
  assert.equal(canBroadcastCamera('admin'), true);
  assert.equal(canBroadcastCamera('officer_john'), true);
  assert.equal(canBroadcastCamera('ADMIN'), true);
  assert.equal(canBroadcastCamera('dispatcher_sara'), false);
  assert.equal(canBroadcastCamera('auditor_lee'), false);
});
