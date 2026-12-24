/** Retain the endpoint origin/path for diagnostics, but never report its query. */
export function reportUrl(value) {
  const url = new URL(value);
  url.search = '';
  url.hash = '';
  return url.href;
}
