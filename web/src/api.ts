import type { CareAction, Emote, LeaderboardRow, PetView, PickupKind } from '@shared/types'

export interface User {
  username: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// Called when a logged-in call comes back 401 (session expired).
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  opts: { authed?: boolean } = {},
): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, "Can't reach the workshop. Check your connection.")
  }
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // Non-JSON body (proxy error page, empty response).
  }
  if (!res.ok) {
    if (res.status === 401 && opts.authed) onUnauthorized?.()
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : res.status >= 500
          ? 'The workshop server hit a snag. Try again.'
          : `Request failed (${res.status})`
    throw new ApiError(res.status, msg)
  }
  return data as T
}

export const api = {
  signup: (username: string, password: string) =>
    request<{ user: User }>('POST', '/api/auth/signup', { username, password }),
  login: (username: string, password: string) =>
    request<{ user: User }>('POST', '/api/auth/login', { username, password }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout'),
  me: () => request<{ user: User }>('GET', '/api/me'),
  pet: () => request<{ pet: PetView }>('GET', '/api/pet', undefined, { authed: true }),
  // One body type now (the R4X ball bot), so species is always 'sprocket'.
  hatch: (name: string) =>
    request<{ pet: PetView; emote: 'hatch' }>('POST', '/api/pet/hatch', { name, species: 'sprocket' }, { authed: true }),
  setAbout: (about: string) => request<{ pet: PetView }>('POST', '/api/pet/about', { about }, { authed: true }),
  care: (action: CareAction) =>
    request<{ pet: PetView; emote: Emote }>('POST', '/api/pet/care', { action }, { authed: true }),
  timeskip: (hours: number) =>
    request<{ pet: PetView }>('POST', '/api/pet/timeskip', { hours }, { authed: true }),
  scavenge: (kind: PickupKind) =>
    request<{ pet: PetView }>('POST', '/api/pet/scavenge', { kind }, { authed: true }),
  exert: (e: { distance: number; boost: number; jumps: number }) =>
    request<{ pet: PetView }>('POST', '/api/pet/exert', e, { authed: true }),
  chat: (message: string) =>
    request<{ reply: string; pet: PetView }>('POST', '/api/chat', { message }, { authed: true }),
  leaderboard: () => request<{ rows: LeaderboardRow[] }>('GET', '/api/leaderboard'),
}

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/

export function usernameError(u: string): string | null {
  if (u.length === 0) return 'Pick a username.'
  if (u.length < 3) return 'At least 3 characters.'
  if (u.length > 20) return '20 characters max.'
  if (!USERNAME_RE.test(u)) return 'Only a-z, 0-9 and _.'
  return null
}

export function passwordError(p: string): string | null {
  if (p.length === 0) return 'Enter a password.'
  if (p.length < 6) return 'At least 6 characters.'
  if (p.length > 72) return '72 characters max.'
  return null
}
