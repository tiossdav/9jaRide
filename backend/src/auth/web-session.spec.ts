import type { Request } from 'express';
import { SESSION_COOKIE, readSessionCookie } from './web-session';

const req = (cookie?: string) => ({ headers: cookie === undefined ? {} : { cookie } }) as unknown as Request;

describe('reading the website\'s sign-in cookie', () => {
  it('finds it among other cookies', () => {
    expect(readSessionCookie(req(`a=1; ${SESSION_COOKIE}=abc123; b=2`))).toBe('abc123');
    expect(readSessionCookie(req(`${SESSION_COOKIE}=only`))).toBe('only');
  });

  it('decodes what the browser encoded', () => {
    expect(readSessionCookie(req(`${SESSION_COOKIE}=a%2Bb%2Fc`))).toBe('a+b/c');
  });

  it('says nothing when there is none', () => {
    expect(readSessionCookie(req())).toBeUndefined();
    expect(readSessionCookie(req('a=1; b=2'))).toBeUndefined();
    expect(readSessionCookie(req(`x${SESSION_COOKIE}=nope`))).toBeUndefined();
  });

  it('treats a cookie that is not valid text as no cookie, instead of failing the request with a server error', () => {
    expect(readSessionCookie(req(`${SESSION_COOKIE}=%E0%A4%A`))).toBeUndefined();
    expect(readSessionCookie(req(`${SESSION_COOKIE}=%`))).toBeUndefined();
  });
});
