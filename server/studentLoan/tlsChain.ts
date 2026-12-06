import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';

/**
 * Some servers (account.student-finance.service.gov.uk, for one) send their own certificate without the
 * intermediate that links it to a trusted root. Browsers fill the gap by downloading the intermediate from the
 * "CA Issuers" address in the certificate (AIA fetching); Node doesn't, and fails with
 * UNABLE_TO_VERIFY_LEAF_SIGNATURE. This does what browsers do.
 *
 * It stays safe because the intermediate is only added alongside Node's own roots: OpenSSL still has to build a
 * chain from it up to a trusted root (partial chains aren't accepted), so a bogus download can't vouch for
 * anything. We also check it's a CA that really issued the server's certificate before adding it.
 */

// Added in Node 22.15/23.5; the installed @types/node predates them.
const tlsCa = tls as typeof tls & {
  getCACertificates(type: 'default'): string[];
  setDefaultCACertificates(certs: string[]): void;
};

const TIMEOUT_MS = 10_000;
const MAX_CERT_BYTES = 64 * 1024;
/** Fingerprints of intermediates already added, so each is added once. */
const added = new Set<string>();

/** The "CA Issuers" address from a certificate's Authority Information Access, if it's plain http(s). */
export function issuerUrl(infoAccess: string | undefined): string | null {
  const match = infoAccess?.match(/CA Issuers - URI:(https?:\/\/\S+)/);
  return match ? match[1] : null;
}

/** Whether `issuer` is a currently valid CA certificate that signed `leaf`. */
export function isIssuerOf(leaf: X509Certificate, issuer: X509Certificate, now = new Date()): boolean {
  return (
    issuer.ca &&
    leaf.checkIssued(issuer) &&
    leaf.verify(issuer.publicKey) &&
    new Date(issuer.validFrom) <= now &&
    now <= new Date(issuer.validTo)
  );
}

/** Reads the server's certificate without trusting it; nothing is sent over the connection. */
function readServerCertificate(host: string): Promise<X509Certificate> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
      const cert = socket.getPeerX509Certificate();
      socket.end();
      if (cert) resolve(cert);
      else reject(new Error('no certificate'));
    });
    socket.on('timeout', () => socket.destroy(new Error('timed out')));
    socket.on('error', reject);
  });
}

/**
 * Downloads and trusts the missing intermediate for `host`. Returns true if one was added (or already had been),
 * so the request is worth retrying; false if there's nothing safe to add.
 */
export async function completeCertificateChain(host: string): Promise<boolean> {
  try {
    const leaf = await readServerCertificate(host);
    const url = issuerUrl(leaf.infoAccess);
    if (!url) return false;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return false;
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_CERT_BYTES) return false;
    const issuer = new X509Certificate(body);
    if (!isIssuerOf(leaf, issuer)) return false;
    if (!added.has(issuer.fingerprint256)) {
      added.add(issuer.fingerprint256);
      tlsCa.setDefaultCACertificates([...tlsCa.getCACertificates('default'), issuer.toString()]);
    }
    return true;
  } catch {
    return false;
  }
}
