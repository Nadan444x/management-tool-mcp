/**
 * Thin HTTP client for the management-tool API.
 *
 * All methods automatically attach the bearer token from MGMT_API_TOKEN.
 * Errors throw — the MCP server's tool wrappers catch and translate to MCP-friendly error responses.
 */

const apiUrl    = process.env.MGMT_API_URL   ?? 'http://localhost:3000'
const apiToken  = process.env.MGMT_API_TOKEN ?? ''

if (!apiToken) {
  // Don't throw here — let the first tool call fail with a clear message,
  // so the user can still see the MCP server start up.
  console.error('[management-tool-mcp] WARN: MGMT_API_TOKEN is not set. Tool calls will fail until configured.')
}

interface FetchOptions {
  method?: string
  body?: unknown
  query?: Record<string, string | undefined>
}

export class ApiError extends Error {
  constructor(public status: number, public body: unknown, message: string) {
    super(message)
  }
}

export async function api<T = unknown>(path: string, opts: FetchOptions = {}): Promise<T> {
  if (!apiToken) {
    throw new Error('MGMT_API_TOKEN env var is required. Generate one at /settings → API tokens.')
  }

  const url = new URL(path.startsWith('/') ? path : `/${path}`, apiUrl)
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v != null && v !== '') url.searchParams.set(k, v)
    }
  }

  const res = await fetch(url.toString(), {
    method:  opts.method ?? 'GET',
    headers: {
      'Authorization': `Bearer ${apiToken}`,
      'Content-Type':  'application/json',
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })

  // 204 No Content
  if (res.status === 204) return undefined as T

  const text = await res.text()
  let parsed: unknown
  try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = text }

  if (!res.ok) {
    const msg = (parsed && typeof parsed === 'object' && parsed !== null && 'message' in parsed
      ? String((parsed as { message: unknown }).message)
      : `HTTP ${res.status}`)
    throw new ApiError(res.status, parsed, msg)
  }

  return parsed as T
}
