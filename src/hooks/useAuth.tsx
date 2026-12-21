import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, setAuthToken, UNAUTHORIZED_EVENT } from '../api/client'
import { setUserPreferencesAuthKnown } from '../lib/user-preferences'
import { restoreNativeSession } from '../lib/native-session-vault'

export type AuthUser = {
  id: string
  email: string
  plan: 'free' | 'starter' | 'team'
  /** Platform-admin authority, resolved server-side (#586). Single source of
   * truth for gating the /admin route — must match the backend adminMiddleware. */
  isAdmin?: boolean
  townhallEnabled?: boolean
  /** False when STRIPE_PAYMENTS_ENABLED is off — hide billing UI (#1069). */
  billingEnabled?: boolean
  /** Present only while an admin is impersonating this account (Module 3). */
  impersonating?: { email: string; impersonator_id: string }
  /**
   * ADR-0074: temporary free-access window. When `active`, `plan` above is
   * already the granted tier — the UI reads this only to show the countdown
   * and hide upgrade CTAs, never to decide what is unlocked.
   */
  free_access?: FreeAccessStatus
  /** DD-10: false until the address is proven (magic link / Google). */
  email_verified?: boolean
}

export type FreeAccessStatus = {
  active: boolean
  /** ISO-8601 close time; null when inactive. */
  until: string | null
  granted_tier: 'free' | 'starter' | 'team' | null
}

type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: AuthUser }

type AuthApi = AuthState & {
  requestMagicLink: (email: string) => Promise<'sent' | 'invalid' | 'error'>
  loginWithPassword: (email: string, password: string) => Promise<'ok' | 'invalid_credentials' | 'error' | { mfaToken: string }>
  /** DD-04: second sign-in step when two-factor authentication is on. */
  verifyMfa: (mfaToken: string, factor: { code: string } | { recoveryCode: string }) => Promise<'ok' | 'invalid' | 'expired' | 'error'>
  signupWithPassword: (email: string, password: string, name?: string) => Promise<'ok' | 'email_taken' | 'password_breached' | 'error'>
  requestPasswordReset: (email: string) => Promise<'sent' | 'invalid' | 'error'>
  confirmPasswordReset: (token: string, password: string) => Promise<'ok' | 'invalid_token' | 'invalid' | 'password_breached' | 'error' | { mfaToken: string }>
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthApi | null>(null)

/** Routes that require a signed-in user (login redirect on expired session). */
const AUTHENTICATED_AREAS = /^\/(dashboard|settings|admin|teams|sessions|studio|launchpad|marketing)(\/|$)/

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  const refresh = useCallback(async () => {
    const result = await api<AuthUser>('/api/auth/me')
    if (result.ok) {
      setUserPreferencesAuthKnown(true)
      setState({ status: 'authenticated', user: result.data })
    } else {
      // Drop the token only when the server says it is no longer valid. A
      // network or server error must not discard it: in the iOS shell that
      // would also wipe the Keychain copy and sign the user out on an offline
      // launch (ADR-0042, "Persistent native auth").
      if (result.status === 401) setAuthToken(null)
      setUserPreferencesAuthKnown(false)
      setState({ status: 'anonymous' })
    }
  }, [])

  useEffect(() => {
    // iOS shell only (no-op in browsers): restore and rotate the Keychain-held
    // session before the first /api/auth/me.
    void restoreNativeSession()
      .catch(() => undefined)
      .then(refresh)
  }, [refresh])

  // A 401 on an app API call means the session expired or was revoked. Re-check
  // /api/auth/me; if it is really gone and the user is inside the signed-in app,
  // send them to login (with a return path) instead of leaving every page to
  // show its own error. Public pages (join, display, marketing) are untouched.
  useEffect(() => {
    let checking = false
    const onUnauthorized = () => {
      if (checking) return
      checking = true
      void api<AuthUser>('/api/auth/me').then((me) => {
        checking = false
        if (me.ok) return
        // Same rule as refresh(): only a 401 invalidates the token (and, in the
        // iOS shell, its Keychain copy). Offline right after a 401 keeps it.
        if (me.status === 401) setAuthToken(null)
        setUserPreferencesAuthKnown(false)
        setState({ status: 'anonymous' })
        const { pathname, search } = window.location
        if (AUTHENTICATED_AREAS.test(pathname)) {
          window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`)
        }
      })
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  const requestMagicLink = useCallback(async (email: string): Promise<'sent' | 'invalid' | 'error'> => {
    const result = await api('/api/auth/request', { method: 'POST', body: { email } })
    if (result.ok) return 'sent'
    if (result.status === 400) return 'invalid'
    return 'error'
  }, [])

  const loginWithPassword = useCallback(
    async (email: string, password: string): Promise<'ok' | 'invalid_credentials' | 'error' | { mfaToken: string }> => {
      const result = await api<{ id: string; email: string; token: string } | { mfa_required: true; mfa_token: string }>(
        '/api/auth/password/login',
        { method: 'POST', body: { email, password } },
      )
      if (result.ok) {
        if ('mfa_required' in result.data) return { mfaToken: result.data.mfa_token }
        setAuthToken(result.data.token)
        await refresh()
        return 'ok'
      }
      if (result.status === 401) return 'invalid_credentials'
      return 'error'
    },
    [refresh],
  )

  const verifyMfa = useCallback(
    async (
      mfaToken: string,
      factor: { code: string } | { recoveryCode: string },
    ): Promise<'ok' | 'invalid' | 'expired' | 'error'> => {
      const body = 'code' in factor ? { mfa_token: mfaToken, code: factor.code } : { mfa_token: mfaToken, recovery_code: factor.recoveryCode }
      const result = await api<{ token: string }>('/api/auth/mfa/verify', { method: 'POST', body })
      if (result.ok) {
        setAuthToken(result.data.token)
        await refresh()
        return 'ok'
      }
      if (result.error.code === 'mfa_token_invalid') return 'expired'
      if (result.status === 401 || result.status === 400) return 'invalid'
      return 'error'
    },
    [refresh],
  )

  const signupWithPassword = useCallback(
    async (email: string, password: string, name?: string): Promise<'ok' | 'email_taken' | 'password_breached' | 'error'> => {
      const result = await api<{ id: string; email: string; token: string }>('/api/auth/password/signup', { method: 'POST', body: { email, password, name } })
      if (result.ok) {
        setAuthToken(result.data.token)
        await refresh()
        return 'ok'
      }
      if (result.status === 409) return 'email_taken'
      if (!result.ok && result.error?.code === 'password_breached') return 'password_breached'
      return 'error'
    },
    [refresh],
  )

  const requestPasswordReset = useCallback(async (email: string): Promise<'sent' | 'invalid' | 'error'> => {
    const result = await api('/api/auth/password/reset-request', { method: 'POST', body: { email } })
    if (result.ok) return 'sent'
    if (result.status === 400) return 'invalid'
    return 'error'
  }, [])

  const confirmPasswordReset = useCallback(
    async (token: string, password: string): Promise<'ok' | 'invalid_token' | 'invalid' | 'password_breached' | 'error' | { mfaToken: string }> => {
      const result = await api<{ reset: boolean; token: string } | { reset: boolean; mfa_required: true; mfa_token: string }>('/api/auth/password/reset-confirm', { method: 'POST', body: { token, password } })
      if (result.ok) {
        if ('mfa_required' in result.data) return { mfaToken: result.data.mfa_token }
        setAuthToken(result.data.token)
        await refresh()
        return 'ok'
      }
      if (result.status === 400) {
        if (!result.ok && result.error?.code === 'invalid_token') return 'invalid_token'
        if (!result.ok && result.error?.code === 'password_breached') return 'password_breached'
        return 'invalid'
      }
      return 'error'
    },
    [refresh],
  )

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' })
    setAuthToken(null)
    setUserPreferencesAuthKnown(false)
    setState({ status: 'anonymous' })
  }, [])

  const value = useMemo<AuthApi>(
    () => ({
      ...state,
      requestMagicLink,
      loginWithPassword,
      verifyMfa,
      signupWithPassword,
      requestPasswordReset,
      confirmPasswordReset,
      refresh,
      logout,
    }),
    [state, requestMagicLink, loginWithPassword, verifyMfa, signupWithPassword, requestPasswordReset, confirmPasswordReset, refresh, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
