export const isApiDataMode = import.meta.env.VITE_DATA_MODE === 'api' // Removed hardcoded `|| true`

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '')

export class ApiError extends Error {
  readonly status: number

  constructor(
    message: string,
    status: number,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export interface ApiRequestOptions extends RequestInit {
  /**
   * Retry transient failures (network errors, timeouts, 408/419/425/429
   * and 5xx) with backoff. Opt-in only: safe for session initialization,
   * login, logout and other idempotent calls. Never enable it for
   * creates/updates that could duplicate if the server processed the
   * request but the response was lost. Real auth failures (401/403/422)
   * are never retried.
   */
  retryTransient?: boolean
  /** Called before each retry wait, e.g. to show a "waking server" state. */
  onRetry?: (attempt: number) => void
  /** Total retry budget in ms (default 45s — covers a cold start + seed). */
  retryBudgetMs?: number
}

const RETRY_DELAYS_MS = [1000, 2000, 4000, 6000, 8000, 10000]
const RETRY_ATTEMPT_TIMEOUT_MS = 10000

function isTransientStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 419 || status === 425 || status === 429 || status >= 500
}

export function isTransientApiError(error: unknown): boolean {
  return error instanceof ApiError && isTransientStatus(error.status)
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  if (!timeoutMs || timeoutMs <= 0) return fetch(url, init)
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort()
  if (init.signal?.aborted) controller.abort()
  else init.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (timedOut) throw new ApiError('The server took too long to respond.', 0)
    throw error
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', onAbort)
  }
}

async function withTransientRetry<T>(
  operation: (remainingMs: number) => Promise<T>,
  options: ApiRequestOptions,
): Promise<T> {
  if (!options.retryTransient) return operation(Number.POSITIVE_INFINITY)
  const deadline = Date.now() + (options.retryBudgetMs ?? 45000)
  let attempt = 0
  for (;;) {
    try {
      return await operation(Math.max(0, deadline - Date.now()))
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      const transient = isTransientApiError(error) || error instanceof TypeError
      const remainingMs = deadline - Date.now()
      if (!transient || remainingMs <= 0) throw error
      const delay = Math.min(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)], remainingMs)
      attempt += 1
      options.onRetry?.(attempt)
      await sleep(delay, options.signal)
    }
  }
}

function attemptTimeout(remainingMs: number): number | undefined {
  if (!Number.isFinite(remainingMs)) return undefined
  return Math.min(RETRY_ATTEMPT_TIMEOUT_MS, Math.max(1000, remainingMs))
}

type ApiEnvelope<T> = { data: T }

function csrfToken(): string | undefined {
  const cookie = document.cookie.split('; ').find((value) => value.startsWith('XSRF-TOKEN='))
  return cookie ? decodeURIComponent(cookie.slice('XSRF-TOKEN='.length)) : undefined
}

async function initializeCsrf(timeoutMs?: number): Promise<void> {
  let response: Response
  try {
    response = await fetchWithTimeout(`${apiBaseUrl}/sanctum/csrf-cookie`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    }, timeoutMs)
  } catch (error) {
    if (error instanceof TypeError) {
      throw new ApiError('Could not initialize the secure session. Try again.', 0)
    }
    throw error
  }
  if (!response.ok) {
    throw new ApiError('Could not initialize the secure session. Try again.', response.status)
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  const body = payload as { message?: unknown; errors?: Record<string, unknown> }
  const firstError = body.errors ? Object.values(body.errors).flat().find((error) => typeof error === 'string') : undefined
  if (typeof firstError === 'string') return firstError
  return typeof body.message === 'string' ? body.message : fallback
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { retryTransient, onRetry, retryBudgetMs, ...requestOptions } = options
  const method = (requestOptions.method || 'GET').toUpperCase()

  return withTransientRetry(async (remainingMs) => {
    const headers = new Headers(requestOptions.headers)
    headers.set('Accept', 'application/json')
    const isFormData = typeof FormData !== 'undefined' && requestOptions.body instanceof FormData
    if (requestOptions.body !== undefined && !isFormData && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      await initializeCsrf(attemptTimeout(remainingMs))
      const token = csrfToken()
      if (token) headers.set('X-XSRF-TOKEN', token)
    }

    let response: Response
    try {
      response = await fetchWithTimeout(`${apiBaseUrl}${path}`, {
        ...requestOptions,
        method,
        headers,
        credentials: 'include',
      }, attemptTimeout(remainingMs))
    } catch (error) {
      // Network-level failure (server down / cold start / proxy 502 reset):
      // normalize so callers and the retry policy see one error shape.
      if (error instanceof TypeError) throw new ApiError('Could not reach the server.', 0)
      throw error
    }
    if (response.status === 204) return undefined as T

    const contentType = response.headers.get('Content-Type') || ''
    const payload: unknown = contentType.includes('application/json')
      ? await response.json()
      : await response.text()
    if (!response.ok) {
      throw new ApiError(errorMessage(payload, `The API request failed (${response.status}).`), response.status)
    }

    return payload as T
  }, { retryTransient, onRetry, retryBudgetMs, signal: requestOptions.signal })
}

export async function apiData<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  // apiRequest returns undefined for 204 No Content, which is what every
  // backend destroy endpoint returns. Reading .data off undefined threw,
  // so deletes succeeded on the server but callers never ran their
  // post-delete state updates (e.g. a deleted calendar event stayed listed
  // until reload). Tolerate the empty envelope here.
  const response = await apiRequest<ApiEnvelope<T> | undefined>(path, options)
  return (response?.data ?? undefined) as T
}

export async function apiUpload<T>(
  path: string,
  body: FormData,
  onProgress?: (percentage: number) => void,
): Promise<T> {
  await initializeCsrf()
  return new Promise<T>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', `${apiBaseUrl}${path}`)
    request.withCredentials = true
    request.setRequestHeader('Accept', 'application/json')
    const token = csrfToken()
    if (token) request.setRequestHeader('X-XSRF-TOKEN', token)
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100))
    }
    request.onerror = () => reject(new ApiError('The upload could not be completed.', 0))
    request.onload = () => {
      const contentType = request.getResponseHeader('Content-Type') || ''
      let payload: unknown = request.responseText
      if (contentType.includes('application/json')) {
        try {
          payload = JSON.parse(request.responseText) as unknown
        } catch {
          reject(new ApiError('The server returned an invalid response.', request.status))
          return
        }
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new ApiError(errorMessage(payload, `The API request failed (${request.status}).`), request.status))
        return
      }
      resolve(payload as T)
    }
    request.send(body)
  })
}

export async function apiFile(path: string): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    credentials: 'include',
    headers: { Accept: '*/*' },
  })
  if (!response.ok) {
    const contentType = response.headers.get('Content-Type') || ''
    const payload: unknown = contentType.includes('application/json')
      ? await response.json()
      : await response.text()
    throw new ApiError(errorMessage(payload, `The API request failed (${response.status}).`), response.status)
  }
  const disposition = response.headers.get('Content-Disposition') || ''
  const filename = disposition.match(/filename="([^"]+)"/i)?.[1] ?? 'document'
  return { blob: await response.blob(), filename }
}
