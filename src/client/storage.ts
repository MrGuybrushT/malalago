/**
 * The game had a working title before it had a name. Whatever it saved under the old one moves over, once:
 * nobody loses their money to a rebranding. Import this before touching localStorage.
 */
const OLD = 'lungolago.', NEW = 'malalago.';
try {
  for (const k of Object.keys(localStorage).filter((q) => q.startsWith(OLD))) {
    const to = NEW + k.slice(OLD.length);
    if (localStorage.getItem(to) === null) localStorage.setItem(to, localStorage.getItem(k)!);
    localStorage.removeItem(k); // only reached if the copy worked: "start over" must not bring this back
  }
} catch { /* private mode, or full: the old entries stay where they were */ }
export const storageKey = (name: string) => NEW + name;
