// Drafts last for this tab only. Persist a mix only on an explicit save.
const drafts = new Map();
export const recent = owner => drafts.get(owner) || [];
export function remember(owner, take) {
  drafts.set(owner, [take, ...recent(owner)].slice(0,3));
}
export function discard(owner,id) {
  drafts.set(owner, recent(owner).filter(t => t.id !== id));
}
export function library(owner, action, take) {
  if (!owner) return Promise.reject(new Error('Sign in first'));
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('duet-takes-' + owner, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('takes', {keyPath:'id'});
    open.onerror = reject;
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('takes', action === 'list' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('takes');
      if (action === 'save') {
        const {excerpt, ...mix} = take;
        store.put(mix);
      }
      if (action === 'delete') store.delete(take.id);
      const request = store.getAll();
      tx.oncomplete = () => { db.close(); resolve(request.result.sort((a,b) => b.date - a.date)); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
