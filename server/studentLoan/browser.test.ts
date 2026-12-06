import { describe, expect, it } from 'vitest';
import { Browser, CookieJar, MAX_REDIRECTS } from './browser';
import { issuerUrl } from './tlsChain';

describe('CookieJar', () => {
  it('sends host cookies to their host and domain cookies to subdomains', () => {
    const jar = new CookieJar();
    jar.store('https://logon.example.com/a', ['A=1; Path=/', 'B=2; Domain=.example.com; Path=/']);
    expect(jar.header('https://logon.example.com/')).toBe('A=1; B=2');
    expect(jar.header('https://www.example.com/')).toBe('B=2');
    expect(jar.header('https://other.test/')).toBe('');
  });

  it('ignores a Domain the host can’t set', () => {
    const jar = new CookieJar();
    jar.store('https://a.example.com/', ['C=3; Domain=evil.test']);
    expect(jar.header('https://a.example.com/')).toBe('C=3');
    expect(jar.header('https://evil.test/')).toBe('');
  });

  it('replaces and expires cookies', () => {
    const jar = new CookieJar();
    jar.store('https://a.test/', ['A=1', 'B=2']);
    jar.store('https://a.test/', ['A=2']);
    expect(jar.header('https://a.test/')).toBe('B=2; A=2');
    jar.store('https://a.test/', ['A=; Max-Age=0', 'B=2; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
    expect(jar.header('https://a.test/')).toBe('');
  });

  it('keeps one name on different paths apart, most specific first', () => {
    const jar = new CookieJar();
    jar.store('https://a.test/ors/start', ['S=old; Path=/ors']);
    jar.store('https://a.test/ors/x', ['S=new; Path=/ors/account-overview', 'S=; Max-Age=0; Path=/']);
    expect(jar.header('https://a.test/ors/account-overview/secured/summary')).toBe('S=new; S=old');
    expect(jar.header('https://a.test/ors/cdn/x.js')).toBe('S=old');
    expect(jar.header('https://a.test/orsextra')).toBe('');
    // Expiring the /ors cookie leaves the /ors/account-overview one.
    jar.store('https://a.test/ors/x', ['S=; Max-Age=0; Path=/ors']);
    expect(jar.header('https://a.test/ors/account-overview/secured/summary')).toBe('S=new');
  });

  it('defaults the path to the directory of the page that set it', () => {
    const jar = new CookieJar();
    jar.store('https://a.test/welcome/secured/login', ['T=1']);
    expect(jar.header('https://a.test/welcome/secured/other')).toBe('T=1');
    expect(jar.header('https://a.test/welcome/')).toBe('');
  });
});

describe('Browser', () => {
  const ok = (html = '<p>ok</p>') => new Response(html, { status: 200 });
  const redirectTo = (location: string) => new Response(null, { status: 302, headers: { Location: location } });

  it('follows up to 20 redirects, then stops', async () => {
    const chain = (hops: number) =>
      (async (url: string) => {
        const n = Number(new URL(url).searchParams.get('n') ?? 0);
        return n < hops ? redirectTo(`/?n=${n + 1}`) : ok();
      }) as typeof fetch;
    const page = await new Browser({ fetchImpl: chain(MAX_REDIRECTS) }).get('https://a.test/');
    expect(page.url).toBe(`https://a.test/?n=${MAX_REDIRECTS}`);
    const looping = new Browser({ fetchImpl: chain(Infinity) });
    await expect(looping.get('https://a.test/')).rejects.toMatchObject({ kind: 'unrecognised', detail: 'more than 20 redirects' });
    expect(looping.trace).toHaveLength(MAX_REDIRECTS + 1);
    expect(looping.trace[1]).toBe('GET a.test/?n -> 302');
  });

  it('turns a POST into a GET on a 302, and repeats it on a 307', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      seen.push(`${init.method} ${path} ${init.body ?? ''}`.trim());
      if (path === '/form') return redirectTo('/again');
      if (path === '/again' && init.method === 'POST') return new Response(null, { status: 307, headers: { Location: '/done' } });
      return ok();
    }) as typeof fetch;
    const browser = new Browser({ fetchImpl });
    await browser.submit({ action: 'https://a.test/again', hidden: { a: '1' } }, { b: '2' });
    await browser.submit({ action: 'https://a.test/form', hidden: {} }, { c: '3' });
    expect(seen).toEqual(['POST /again a=1&b=2', 'POST /done a=1&b=2', 'POST /form c=3', 'GET /again']);
  });

  it('reports HTTP errors and unreachable sites with the reason', async () => {
    const down = new Browser({ fetchImpl: (async () => new Response('', { status: 503 })) as typeof fetch });
    await expect(down.get('https://a.test/x?token=1')).rejects.toMatchObject({ kind: 'unavailable', detail: 'GET a.test/x?token: HTTP 503' });

    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND a.test'), { code: 'ENOTFOUND' }) });
    }) as typeof fetch;
    const browser = new Browser({ fetchImpl });
    await expect(browser.get('https://a.test/')).rejects.toMatchObject({
      kind: 'network',
      message: expect.stringContaining('(ENOTFOUND)'),
      detail: 'GET a.test/: ENOTFOUND getaddrinfo ENOTFOUND a.test',
    });
  });

  describe('a server that leaves out its intermediate certificate', () => {
    const leafError = () =>
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }),
      });
    const setup = (fixable: boolean) => {
      let fixed = false;
      const hosts: string[] = [];
      const fetchImpl = (async () => {
        if (!fixed) throw leafError();
        return ok();
      }) as typeof fetch;
      const completeChain = async (host: string) => {
        hosts.push(host);
        fixed = fixable;
        return fixable;
      };
      return { browser: new Browser({ fetchImpl, completeChain }), hosts };
    };

    it('completes the chain once and tries again', async () => {
      const { browser, hosts } = setup(true);
      await browser.get('https://a.test/');
      expect(hosts).toEqual(['a.test']);
      expect(browser.trace).toEqual([
        'GET a.test/ -> failed: UNABLE_TO_VERIFY_LEAF_SIGNATURE unable to verify the first certificate',
        'completed the certificate chain for a.test',
        'GET a.test/ -> 200',
      ]);
    });

    it('gives up with the reason when it can’t', async () => {
      const { browser, hosts } = setup(false);
      await expect(browser.get('https://a.test/')).rejects.toMatchObject({
        kind: 'network',
        message: expect.stringContaining('(UNABLE_TO_VERIFY_LEAF_SIGNATURE)'),
      });
      expect(hosts).toEqual(['a.test']);
    });
  });
});

describe('issuerUrl', () => {
  it('reads the CA Issuers address', () => {
    expect(
      issuerUrl('OCSP - URI:http://ocsp.digicert.com\nCA Issuers - URI:http://cacerts.digicert.com/DigiCertGlobalG2TLSRSASHA2562020CA1-1.crt'),
    ).toBe('http://cacerts.digicert.com/DigiCertGlobalG2TLSRSASHA2562020CA1-1.crt');
    expect(issuerUrl('OCSP - URI:http://ocsp.example.com')).toBeNull();
    expect(issuerUrl('CA Issuers - URI:ldap://example.com/ca')).toBeNull();
    expect(issuerUrl(undefined)).toBeNull();
  });
});
