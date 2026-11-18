import bcrypt from 'bcryptjs';

export const DEMO_PASSWORD_HASHES = [
  '$2b$10$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW',
  '$2a$10$PgCXvCdV43NnZHO6Q8Ho/.QUruJuZA5PoP2n3wl5GdMj5v4Ny78p.',
];

export async function isDemoPasswordHash(passwordHash) {
  return DEMO_PASSWORD_HASHES.includes(passwordHash) || bcrypt.compare('admin123', passwordHash);
}
