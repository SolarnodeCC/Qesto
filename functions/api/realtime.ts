/**
 * Live WebSocket protocol surface — re-exports typed messages/helpers and close codes.
 * Implementation types live in `./realtime-types` so this entry stays thin (#687).
 */

export * from './realtime-types'
export * from './realtime-messages'

export const CLOSE_NORMAL = 1000
export const CLOSE_POLICY_VIOLATION = 1008
export const CLOSE_SERVER_ERROR = 1011

// Subprotocol prefix for presenter auth: `qesto.bearer.<JWT>`.
export const PRESENTER_SUBPROTOCOL_PREFIX = 'qesto.bearer.'
