export function customerQuoteRequestKey(
  path: string,
  payload: Record<string, unknown> | null,
): string {
  return `${path}\n${JSON.stringify(payload)}`;
}

export function shareCustomerQuoteRequest<T>(
  requests: Map<string, Promise<T>>,
  key: string,
  request: () => Promise<T>,
): Promise<T> {
  const existing = requests.get(key);
  if (existing) return existing;

  const pending = request();
  requests.set(key, pending);
  return pending;
}
