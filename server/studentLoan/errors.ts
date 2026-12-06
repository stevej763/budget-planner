export type SlcErrorKind =
  /** Student Finance rejected the username or password. */
  | 'credentials'
  /** Student Finance rejected the secret answer. */
  | 'secret-answer'
  /** A page the client doesn't expect: an extra security step, a lockout, a site change or a redirect loop. */
  | 'unrecognised'
  /** Logged in, but the balance page couldn't be read. */
  | 'parse'
  /** The request didn't get a response: DNS, TLS, timeout. */
  | 'network'
  /** Student Finance answered with an HTTP error. */
  | 'unavailable';

/**
 * A failure talking to Student Finance. Everything on it is safe to show and to log: the message is for the user,
 * `detail` and `trace` are for diagnosis, and none of them ever contain login details or one-time tokens.
 */
export class SlcError extends Error {
  /** Every request made, as "METHOD host/path?param-names -> status". Filled in by the client. */
  trace: string[] = [];

  constructor(
    message: string,
    readonly kind: SlcErrorKind,
    /** Why, for logs, e.g. "GET logon.slc.co.uk/welcome/secured/login: ENOTFOUND". */
    readonly detail?: string,
  ) {
    super(message);
  }
}

export const unrecognised = (detail: string) =>
  new SlcError(
    'Student Finance showed a page this app doesn’t recognise, such as an extra security check. Log in on the Student Finance website to check your account.',
    'unrecognised',
    detail,
  );

/**
 * A URL as it's safe to log: host, path and query parameter *names*. Query values carry one-time tokens and
 * `;jsessionid=` path parameters carry sessions, so both are dropped. Names are kept so redirects that differ
 * only in their query can be told apart.
 */
export function describeUrl(url: string): string {
  const u = new URL(url);
  const names = [...new Set(u.searchParams.keys())];
  return `${u.host}${u.pathname.replace(/;.*$/, '')}${names.length ? `?${names.join('&')}` : ''}`;
}
