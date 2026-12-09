import { useCallback, useEffect, useRef, useState } from 'react'
import type { LeaderboardRow } from '@shared/types'
import { api, ApiError } from '../api'

export type BoardState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; rows: LeaderboardRow[] }

/** Public leaderboard. `reload(true)` refreshes in the background and keeps the current rows on failure. */
export function useLeaderboard() {
  const [state, setState] = useState<BoardState>({ kind: 'loading' })
  const seq = useRef(0)
  const reload = useCallback(async (background = false) => {
    const n = ++seq.current
    if (!background) setState({ kind: 'loading' })
    try {
      const res = await api.leaderboard()
      if (n === seq.current) setState({ kind: 'ok', rows: res.rows })
    } catch (err) {
      if (n === seq.current && !background) setState({ kind: 'error', message: (err as ApiError).message })
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])
  return { state, reload, rows: state.kind === 'ok' ? state.rows : undefined }
}
