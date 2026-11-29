/**
 * True when a page was asked for by an address other than the one it lives on, so the request should be
 * redirected for good: `/accounts/<id>` or a slug from before a rename → `/accounts/<slug>`, and
 * `/accounts/<class>` → `/assets/<class>`. A trailing slash is not a different address.
 */
export function movedTo(canonical: string, asked: string): boolean {
  const plain = (path: string) => decodeURIComponent(path).replace(/\/+$/, '')
  return plain(canonical) !== plain(asked)
}
