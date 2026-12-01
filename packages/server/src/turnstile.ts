// Server-side Cloudflare Turnstile check for the website's audit form.
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
import { randomUUID } from 'node:crypto';

export type TurnstileResult = { ok: boolean; codes: string[] };

export async function verifyTurnstile(
  token: string,
  opts: { secret: string; verifyUrl: string; remoteIp?: string | null; timeoutMs?: number },
): Promise<TurnstileResult> {
  // Tokens are at most 2048 characters; anything else is not worth a round trip.
  if (!token || token.length > 2048) return { ok: false, codes: ['invalid-input-response'] };
  const body = new URLSearchParams({ secret: opts.secret, response: token, idempotency_key: randomUUID() });
  if (opts.remoteIp) body.set('remoteip', opts.remoteIp);
  try {
    const res = await fetch(opts.verifyUrl, { method: 'POST', body, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    return { ok: data.success === true, codes: data['error-codes'] ?? [] };
  } catch {
    return { ok: false, codes: ['verify-unavailable'] };
  }
}
