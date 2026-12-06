/** Hosts (no scheme or port) besides localhost that may open the websocket, from ALLOWED_ORIGIN_HOSTS (comma separated). */
const extraHosts = () => (process.env.ALLOWED_ORIGIN_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

/** Blocks cross-site websocket hijacking: no Origin (non-browser client), localhost, or a configured host. */
export function originAllowed(origin: string | undefined, extra: string[] = extraHosts()): boolean {
  if (!origin) return true;
  const host = origin.replace(/^https?:\/\//, '');
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return true;
  return extra.includes(host.replace(/:\d+$/, '').toLowerCase());
}
