/**
 * Presenter "N participants connected" must count role:voter sockets only —
 * the host/presenter WebSocket must not inflate the badge (#1060).
 */
import { describe, expect, it, vi } from 'vitest'
import { broadcastParticipants } from '../../functions/api/lib/session-room-presenter-init'
import type { SessionRoomContext } from '../../functions/api/lib/session-room-context'
import { MockWebSocket } from '../helpers/do-mock'

describe('broadcastParticipants', () => {
  it('broadcasts the voter-only count (excludes presenter sockets)', async () => {
    const presenter = new MockWebSocket()
    const voterA = new MockWebSocket()
    const voterB = new MockWebSocket()
    const sent: string[] = []

    for (const ws of [presenter, voterA, voterB]) {
      ws.send = (data: string) => {
        sent.push(data)
      }
    }

    const self = {
      ctx: {
        getWebSockets(tag?: string) {
          if (tag === 'role:voter') return [voterA, voterB]
          if (tag === 'role:presenter') return [presenter]
          return [presenter, voterA, voterB]
        },
      },
    } as unknown as SessionRoomContext

    await broadcastParticipants(self)

    expect(sent.length).toBe(3)
    const payload = JSON.parse(sent[0]!) as { type: string; data: { count: number } }
    expect(payload.type).toBe('participants')
    expect(payload.data.count).toBe(2)
  })

  it('broadcasts 0 when only the presenter is connected', async () => {
    const presenter = new MockWebSocket()
    const counts: number[] = []
    presenter.send = (data: string) => {
      const payload = JSON.parse(data) as { data: { count: number } }
      counts.push(payload.data.count)
    }

    const self = {
      ctx: {
        getWebSockets(tag?: string) {
          if (tag === 'role:voter') return []
          return [presenter]
        },
      },
    } as unknown as SessionRoomContext

    await broadcastParticipants(self)
    expect(counts).toEqual([0])
  })
})
