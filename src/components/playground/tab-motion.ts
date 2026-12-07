const active = new WeakMap<HTMLElement, Animation>();

export async function transitionTab(
  region: HTMLElement | null,
  change: () => void,
  rendered: () => Promise<unknown>,
) {
  if (!region || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change();
    return;
  }
  const from = region.getBoundingClientRect().height;
  change();
  await rendered();
  active.get(region)?.cancel();
  if (!region.isConnected) return;
  const to = region.getBoundingClientRect().height;
  if (Math.abs(to - from) < 1) return;
  const animation = region.animate(
    [{ height: `${from}px`, overflow: 'clip' }, { height: `${to}px`, overflow: 'clip' }],
    { duration: 180, easing: 'cubic-bezier(.2, .75, .35, 1)' },
  );
  active.set(region, animation);
}
