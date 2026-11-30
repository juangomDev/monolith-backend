import { customAlphabet } from 'nanoid';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const generator = customAlphabet(BASE58_ALPHABET, 10);

export function generateShortCode(): string {
  return generator();
}
