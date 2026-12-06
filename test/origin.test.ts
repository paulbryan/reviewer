import { describe, expect, it } from 'vitest';
import { originAllowed } from '../src/origin.js';

describe('originAllowed', () => {
  it('allows a missing origin and localhost', () => {
    expect(originAllowed(undefined, [])).toBe(true);
    expect(originAllowed('http://localhost:3000', [])).toBe(true);
    expect(originAllowed('http://127.0.0.1:3000', [])).toBe(true);
  });
  it('rejects other hosts unless configured', () => {
    expect(originAllowed('https://evil.example', [])).toBe(false);
    expect(originAllowed('https://reviewer.example.com', [])).toBe(false);
    expect(originAllowed('https://reviewer.example.com', ['reviewer.example.com'])).toBe(true);
    expect(originAllowed('https://reviewer.example.com:8443', ['reviewer.example.com'])).toBe(true);
  });
  it('does not match on a suffix or prefix', () => {
    expect(originAllowed('https://evilreviewer.example.com', ['reviewer.example.com'])).toBe(false);
    expect(originAllowed('https://reviewer.example.com.evil.io', ['reviewer.example.com'])).toBe(false);
  });
});
