import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { DEMO_PASSWORD_HASHES, isDemoPasswordHash } from '../demoCredentials.js';

test('recognizes bundled demo password hashes', async () => {
  assert.equal(await isDemoPasswordHash(DEMO_PASSWORD_HASHES[0]), true);
});

test('recognizes salted hashes of the bundled demo password', async () => {
  const saltedHash = await bcrypt.hash('admin123', 10);
  assert.equal(await isDemoPasswordHash(saltedHash), true);
});

test('does not classify unrelated passwords as demo credentials', async () => {
  const passwordHash = await bcrypt.hash('a-different-password', 10);
  assert.equal(await isDemoPasswordHash(passwordHash), false);
});
