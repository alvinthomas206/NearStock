import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { win32 } from 'node:path';
import { shortMapsLink, validPoint, type MapPoint, type VerifiedMapPin } from './maps';

export class MapsLinkError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

const googleHosts = new Set(['www.google.com', 'google.com', 'maps.google.com', 'www.google.co.in', 'maps.google.co.in']);
const redirectCodes = new Set([301, 302, 303, 307, 308]);
const coordinate = /^(?:loc:)?(-?\d+(?:\.\d+)?)[, ]+(-?\d+(?:\.\d+)?)$/;
const placePoint = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/;
const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return ''; } };

function parsePoint(latText?: string, lngText?: string): MapPoint | null {
  if (!latText || !lngText) return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  return validPoint(lat, lng) ? { lat, lng } : null;
}

function pair(text: string | null): MapPoint | null {
  const match = coordinate.exec(text?.trim() ?? '');
  return match ? parsePoint(match[1], match[2]) : null;
}

export function pinFromGoogleMapsUrl(url: URL): (MapPoint & { label: string }) | null {
  if (!googleHosts.has(url.hostname) || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const path = decode(url.pathname);
  if (!/^\/maps(?:\/|$)/.test(path) && !(url.hostname.startsWith('maps.') && path === '/')) return null;
  if (/^\/maps\/dir(?:\/|$)/.test(path)) return null;
  const name = /^\/maps\/(?:place|search)\/([^/]+)/.exec(path)?.[1] ?? '';
  const pathPin = placePoint.exec(path);
  const data = url.searchParams.get('data') ?? '';
  const embedded = pathPin ?? placePoint.exec(data);
  const point = (embedded ? parsePoint(embedded[1], embedded[2]) : null) ??
    pair(url.searchParams.get('query')) ?? pair(url.searchParams.get('q')) ?? pair(name);
  if (!point) return null;
  const label = name && !pair(name) ? name.replace(/\+/g, ' ').trim().slice(0, 160) : 'Shared pin';
  return { ...point, label };
}

const run = promisify(execFile);

async function getRedirect(url: URL, signal: AbortSignal, request?: typeof fetch) {
  if (!request && process.platform === 'win32') {
    const { stdout } = await run(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe'), ['--silent', '--show-error', '--max-time', '6',
      '--proto', '=https', '--dump-header', '-', '--output', 'NUL', '--', url.href],
      { windowsHide: true, signal, maxBuffer: 32 * 1024 });
    const status = Number(/^HTTP\/\S+\s+(\d{3})/im.exec(stdout)?.[1]);
    const location = /^location:\s*([^\r\n]+)/im.exec(stdout)?.[1]?.trim();
    return { status, location };
  }
  const response = await (request ?? fetch)(url, { redirect: 'manual', cache: 'no-store', signal });
  const location = response.headers.get('location');
  await response.body?.cancel();
  return { status: response.status, location };
}

export async function resolveGoogleMapsLink(raw: string, request?: typeof fetch): Promise<VerifiedMapPin> {
  const googleMapsLink = shortMapsLink(raw);
  if (!googleMapsLink) throw new MapsLinkError('Paste a Google Maps Share link beginning with https://maps.app.goo.gl/.', 400);
  let url = new URL(googleMapsLink);
  const signal = AbortSignal.timeout(8000);
  for (let step = 0; step < 4; step++) {
    let result: Awaited<ReturnType<typeof getRedirect>>;
    try {
      result = await getRedirect(url, signal, request);
    } catch {
      throw new MapsLinkError('Google Maps could not be reached. Try verifying the link again.', 502);
    }
    if (!redirectCodes.has(result.status) || !result.location) break;
    let destination: URL;
    try { destination = new URL(result.location, url); } catch { break; }
    const pin = pinFromGoogleMapsUrl(destination);
    if (pin) return { ...pin, googleMapsLink };
    const next = shortMapsLink(destination.href);
    if (!next || next === url.href) break;
    url = new URL(next);
  }
  throw new MapsLinkError('This link does not point to a single map pin. Open the store or dropped pin in Google Maps, then select Share and Copy link.');
}
