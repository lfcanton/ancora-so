export function cn(...parts: unknown[]): string {
  return parts.filter(Boolean).join(' ');
}

export function clsx(...parts: unknown[]): string {
  return parts.filter(Boolean).join(' ');
}
