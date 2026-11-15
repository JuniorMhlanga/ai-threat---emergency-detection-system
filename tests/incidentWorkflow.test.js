import test from 'node:test';
import assert from 'node:assert/strict';
import { isDispatchTransitionAllowed } from '../incidentWorkflow.js';

test('dispatcher can record a successful dispatch after request or assignment', () => {
  assert.equal(isDispatchTransitionAllowed('requested', 'dispatched'), true);
  assert.equal(isDispatchTransitionAllowed('assigned', 'dispatched'), true);
});

test('dispatch lifecycle rejects invalid and terminal transitions', () => {
  assert.equal(isDispatchTransitionAllowed('requested', 'completed'), false);
  assert.equal(isDispatchTransitionAllowed('dispatched', 'requested'), false);
  assert.equal(isDispatchTransitionAllowed('completed', 'cancelled'), false);
  assert.equal(isDispatchTransitionAllowed('unknown', 'dispatched'), false);
});
