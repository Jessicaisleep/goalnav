import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function sha256File(file) {
  return sha256Text(readFileSync(file));
}
