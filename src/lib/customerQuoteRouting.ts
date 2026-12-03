export function customerQuotePath(pathname: string): string | null {
  const match = pathname.match(/^(.*)\/api\/freight\/quote(?:\/([A-Za-z0-9_-]+))?$/i);
  if (!match) return null;
  return `${match[1]}/api/customer/freight/quote${match[2] ? `/${match[2]}` : ''}`;
}
