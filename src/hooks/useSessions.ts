import { useCallback, useEffect, useState } from 'react'
import type { PollOption, Question, SessionDetail, SessionSummary } from '@/types/session'
export type {
  PollOption,
  Question,
  SessionDetail,
  SessionSummary,
  SessionStatus,
} from '@/types/session'
import { api, type ApiError } from '../api/client'
import { useApiQuery } from './useApiQuery'

export type SessionsListState =
  | { status: 'loading' }
  | { status: 'ready'; sessions: SessionSummary[] }
  | { status: 'error'; error: ApiError }

export function useSessions() {
  const [state, setState] = useState<SessionsListState>({ status: 'loading' })

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setState({ status: 'loading' })
    // Cache-bust query so a post-DELETE refetch cannot replay a stale list (#1084).
    const res = await api<{ sessions: SessionSummary[] }>(`/api/sessions?_=${Date.now()}`)
    if (res.ok) {
      const sessions = Array.isArray(res.data?.sessions) ? res.data.sessions : []
      setState({ status: 'ready', sessions })
    } else if (!opts?.silent) {
      setState({ status: 'error', error: res.error })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh({ silent: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  /** Optimistically drop a session from the list (#1084). */
  const removeLocal = useCallback((sessionId: string) => {
    setState((prev) => {
      if (prev.status !== 'ready') return prev
      return { status: 'ready', sessions: prev.sessions.filter((s) => s.id !== sessionId) }
    })
  }, [])

  const create = useCallback(
    async (title: string) => {
      const idemKey = crypto.randomUUID()
      const activeTeamId = localStorage.getItem('activeTeamId') ?? undefined
      const res = await api<SessionDetail>('/api/sessions', {
        method: 'POST',
        body: { title, ...(activeTeamId ? { teamId: activeTeamId } : {}) },
        idempotencyKey: idemKey,
      })
      if (res.ok) await refresh()
      return res
    },
    [refresh],
  )

  return { state, refresh, create, removeLocal }
}

export function useSession(id: string | undefined) {
  const path =
    id === undefined ? undefined : `/api/sessions/${encodeURIComponent(id)}`

  const { data, error, loading, reload, setData } = useApiQuery<SessionDetail>(path)

  const patch = useCallback(
    async (payload: {
      title?: string
      question?: { kind: Question['kind']; prompt: string; options: PollOption[] }
    }) => {
      if (!id) return { ok: false as const, status: 0, error: { code: 'no_id', message: 'Missing session id' } }
      const res = await api<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      })
      if (res.ok) setData(res.data)
      return res
    },
    [id, setData],
  )

  return { data, error, loading, reload, patch }
}
