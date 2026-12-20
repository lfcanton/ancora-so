const listeners = new Set<() => void>();

let target: HTMLElement | null = null;

export function setPeekTarget(node: HTMLElement | null): void {
  if (target === node) return;
  target = node;
  for (const listener of listeners) listener();
}

export function getPeekTarget(): HTMLElement | null {
  return target;
}

export function subscribePeekTarget(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
