import { describeUrl, SlcError, unrecognised } from './errors';
import { Page, type Form } from './pages';
import { completeCertificateChain } from './tlsChain';

/**
 * Just enough of a web browser to get through the Student Finance sign-in: a cookie jar, redirects, form posts,
 * and filling in a missing intermediate certificate. Every request is recorded in `trace` for diagnosis.
 */

// ---- Cookies (RFC 6265) ----

interface Cookie {
  name: string;
  value: string;
  domain: string;
  /** Host-only cookies (no Domain attribute) go back only to the exact host that set them. */
  hostOnly: boolean;
  path: string;
}

/** The request path up to its last "/". */
function defaultPath(pathname: string): string {
  const last = pathname.lastIndexOf('/');
  return !pathname.startsWith('/') || last <= 0 ? '/' : pathname.slice(0, last);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  return requestPath.startsWith(cookiePath) && (cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/');
}

function domainMatches(host: string, c: Cookie): boolean {
  return c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`);
}

export class CookieJar {
  private cookies: Cookie[] = [];

  store(url: string, setCookies: string[]) {
    const { hostname: host, pathname } = new URL(url);
    for (const header of setCookies) {
      const [pair, ...attrs] = header.split(';');
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const cookie: Cookie = {
        name: pair.slice(0, eq).trim(),
        value: pair.slice(eq + 1).trim(),
        domain: host,
        hostOnly: true,
        path: defaultPath(pathname),
      };
      let expired = false;
      for (const attr of attrs) {
        const i = attr.indexOf('=');
        const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
        const value = i < 0 ? '' : attr.slice(i + 1).trim();
        if (key === 'domain' && value) {
          const d = value.replace(/^\./, '').toLowerCase();
          // A Domain that doesn't cover the host that set it is ignored.
          if (host === d || host.endsWith(`.${d}`)) Object.assign(cookie, { domain: d, hostOnly: false });
        } else if (key === 'path' && value.startsWith('/')) cookie.path = value;
        else if (key === 'max-age' && Number(value) <= 0) expired = true;
        else if (key === 'expires' && Date.parse(value) < Date.now()) expired = true;
      }
      // A cookie is identified by name, domain and path, so expiring one path's cookie leaves another's alone.
      this.cookies = this.cookies.filter((c) => !(c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path));
      if (!expired) this.cookies.push(cookie);
    }
  }

  header(url: string): string {
    const { hostname: host, pathname } = new URL(url);
    return this.cookies
      .filter((c) => domainMatches(host, c) && pathMatches(pathname, c.path))
      .sort((a, b) => b.path.length - a.path.length) // most specific path first, as browsers do
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }
}

// ---- The browser ----

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TIMEOUT_MS = 20_000;
/** As browsers allow. The balance site alone takes 11 after logging in. */
export const MAX_REDIRECTS = 20;

export interface BrowserOptions {
  fetchImpl?: typeof fetch;
  /** Fills in a server's missing intermediate certificate; tests replace it. */
  completeChain?: (host: string) => Promise<boolean>;
}

/** "ENOTFOUND getaddrinfo ENOTFOUND example.com", "UNABLE_TO_VERIFY_LEAF_SIGNATURE …", "timed out". */
function failureReason(err: unknown): { code: string; text: string } {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'TimeoutError') return { code: 'timeout', text: 'timed out' };
  const code = e?.cause?.code ?? '';
  return { code, text: [code, e?.cause?.message ?? e?.message].filter(Boolean).join(' ') || String(err) };
}

export class Browser {
  readonly trace: string[] = [];
  private readonly jar = new CookieJar();
  private readonly fetchImpl: typeof fetch;
  private readonly completeChain: (host: string) => Promise<boolean>;
  /** Hosts whose certificate chain we've tried to complete, so it's tried once each. */
  private readonly chainTried = new Set<string>();

  constructor({ fetchImpl = fetch, completeChain = completeCertificateChain }: BrowserOptions = {}) {
    this.fetchImpl = fetchImpl;
    this.completeChain = completeChain;
  }

  get(url: string): Promise<Page> {
    return this.navigate(url, 'GET');
  }

  submit(form: Form, fields: Record<string, string>): Promise<Page> {
    return this.navigate(form.action, 'POST', new URLSearchParams({ ...form.hidden, ...fields }).toString());
  }

  /** Requests `url` and follows redirects to a page. */
  private async navigate(url: string, method: 'GET' | 'POST', body?: string): Promise<Page> {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const res = await this.send(url, method, body);
      this.trace.push(`${method} ${describeUrl(url)} -> ${res.status}`);
      this.jar.store(url, res.headers.getSetCookie());
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        url = new URL(location, url).toString();
        // 307 and 308 repeat the request as it was; the others become a GET.
        if (res.status !== 307 && res.status !== 308) {
          method = 'GET';
          body = undefined;
        }
        continue;
      }
      if (!res.ok) {
        throw new SlcError(
          `Student Finance returned an error (HTTP ${res.status}). Try again later.`,
          'unavailable',
          `${method} ${describeUrl(url)}: HTTP ${res.status}`,
        );
      }
      return new Page(url, await res.text());
    }
    throw unrecognised(`more than ${MAX_REDIRECTS} redirects`);
  }

  /** One request. If the server's certificate chain is incomplete, completes it and tries once more. */
  private async send(url: string, method: string, body?: string): Promise<Response> {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' };
    const cookie = this.jar.header(url);
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    try {
      return await this.fetchImpl(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const reason = failureReason(err);
      this.trace.push(`${method} ${describeUrl(url)} -> failed: ${reason.text}`);
      const host = new URL(url).hostname;
      if (reason.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' && !this.chainTried.has(host)) {
        this.chainTried.add(host);
        if (await this.completeChain(host)) {
          this.trace.push(`completed the certificate chain for ${host}`);
          return this.send(url, method, body);
        }
      }
      throw new SlcError(
        `Couldn’t reach Student Finance (${reason.code || reason.text}). Check your internet connection and try again.`,
        'network',
        `${method} ${describeUrl(url)}: ${reason.text}`,
      );
    }
  }
}
