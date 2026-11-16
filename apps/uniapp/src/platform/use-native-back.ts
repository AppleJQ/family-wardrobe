import { nextTick, onScopeDispose, ref, watch } from 'vue';

export function useNativeBack(active: () => boolean, back: () => unknown | Promise<unknown>) {
  const shown = ref(false);
  let released = false, closing = false, handling = false, nativeLeave = false, disposed = false;
  const waiting = new Set<() => void>();
  function close() {
    if (shown.value) closing = true;
    shown.value = false;
  }
  function sync() {
    if (disposed || released || !active()) close();
    else if (!closing && !handling) shown.value = true;
  }
  function settle() {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function beforeLeave() {
    nativeLeave = shown.value && active() && !released;
    close();
  }
  async function afterLeave() {
    if (handling) return;
    const shouldBack = nativeLeave;
    nativeLeave = false;
    closing = false;
    handling = true;
    try { if (shouldBack && !disposed) await back(); }
    finally {
      handling = false;
      settle();
      await nextTick();
      sync();
    }
  }
  function release(): Promise<void> {
    released = true;
    if (!shown.value && !closing) return Promise.resolve();
    const finished = new Promise<void>(resolve => waiting.add(resolve));
    close();
    return finished;
  }
  watch(active, sync, { immediate: true, flush: 'sync' });
  onScopeDispose(() => { disposed = true; settle(); });
  return { shown, beforeLeave, afterLeave, release };
}
