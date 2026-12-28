# Load (k6) and stress (SessionRoom DO) patterns

Part of [the e2e-tester skill](../SKILL.md).

## k6 Load Patterns

### Smoke scenario structure

```javascript
import http from 'k6/http'
import { check, sleep } from 'k6'

const baseUrl = __ENV.BASE_URL || 'http://localhost:8787'

export const options = {
  vus: 10,
  duration: '30s',
  thresholds: {
    http_req_failed: ['rate<0.05'],   // <5% errors
    http_req_duration: ['p(95)<500'], // p95 <500ms
  },
}

export default function () {
  const res = http.get(`${baseUrl}/api/your-endpoint`)
  check(res, { 'status 200': (r) => r.status === 200 })
  sleep(1)
}
```

### Adding a new scenario

1. New file in `tests/load/` (e.g. `k6-voting.js`)
2. Define `options.thresholds` matching the SLA from the story AC
3. Document the scenario and thresholds in a file header comment
4. Run against staging before merging; record p95 in the PR description

---

## Stress Test Patterns (SessionRoom DO)

Use `MockDurableObjectState` and `MockWebSocket` from `tests/helpers/do-mock.ts`:

```typescript
import { describe, expect, it } from 'vitest'
import { SessionRoom } from '../../functions/api/SessionRoom'
import { MockDurableObjectState, MockWebSocket } from '../helpers/do-mock'

function makeEnv() {
  return {
    ENV: 'dev',
    PAGES_URL: 'http://local',
    API_URL: 'http://local',
    JWT_SECRET: 'test-secret',
  } as unknown as Env
}

describe('SessionRoom concurrent stress', () => {
  it('100 concurrent voters: all votes counted, no drops', async () => {
    const state = new MockDurableObjectState()
    const room = new SessionRoom(state as unknown as DurableObjectState, makeEnv())
    // init room, connect 100 mock WS clients, send votes, assert totals
  }, 30_000)

  it('6th connection from same IP is rejected with code 1008', async () => { ... }, 10_000)

  it('vote rate limiter: 11th vote in 1s window is rejected', async () => { ... }, 10_000)
})
```

### DO Stress Test Rules

- Always set an explicit timeout ≥ 10000ms
- Assert **both** that all votes are counted **and** no connection is silently dropped
- Cover per-IP connection cap (6th → code 1008)
- Cover vote rate limiting (token bucket: 10 req/s)
