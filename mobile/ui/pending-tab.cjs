// Same-tab recovery for synthetic and dedicated operator web hosts (flexible and the dated
// reference host). The temporary credential is re-entered on reload, never written to storage.
const {wholeSource,isOperatorPilot,validateOperatorConnection}=require('./whole-source.cjs');
const HOSTS = new Set(['unified_fixture', 'reference_model']);
// Each fixture issues its own credential shape. Never broaden the older hosts.
function matchesCredential(token,health) {
  const whole = wholeSource(health)!==null;
  const pattern = whole ? /^rihla-fixture-[a-f0-9]{64}$/ : /^rihla-fixture-[a-f0-9]{48}$/;
  return typeof token === 'string' && pattern.test(token);
}
function pendingTab(base, token, health) {
  if (health?.fixture !== true || !HOSTS.has(health.generationStrategy) ||
      !matchesCredential(token,health) || typeof window === 'undefined') return null;
  // An operator attempt is scoped to its host, credential and exact operator mode.
  try{validateOperatorConnection(base,token,health)}catch{return null}
  const context=isOperatorPilot(health)?[base,token,health.providerResponses]:[base,token];
  const encoder = new TextEncoder();
  const digest = label => globalThis.crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([label, ...context])));
  let generation = 0;
  let slot;
  async function keys() {
    const id = await digest('rihla.pending.slot.v1');
    slot = 'rihla.pending.' + Array.from(new Uint8Array(id), byte => byte.toString(16).padStart(2, '0')).join('');
    return globalThis.crypto.subtle.importKey('raw', await digest('rihla.pending.key.v1'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function save(text) {
    const current = ++generation;
    try {
      const key = await keys();
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const bytes = await globalThis.crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, encoder.encode(text));
      if (current !== generation) return false;
      window.sessionStorage.setItem(slot, JSON.stringify([...iv, ...new Uint8Array(bytes)]));
    } catch {
      // A quota failure must not resurrect a previous request on reload.
      if (current === generation) remove();
    }
    return current === generation;
  }
  async function read() {
    const current = generation;
    try {
      const key = await keys();
      const raw = window.sessionStorage.getItem(slot);
      if (!raw || current !== generation) return null;
      const data = JSON.parse(raw);
      if (!Array.isArray(data) || !data.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return null;
      const bytes = new Uint8Array(data);
      const cleartext = await globalThis.crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.slice(0, 12)}, key, bytes.slice(12));
      return current === generation ? new TextDecoder().decode(cleartext) : null;
    } catch { return null; }
  }
  function remove() {
    try { if (slot) window.sessionStorage.removeItem(slot); } catch { /* storage unavailable */ }
  }
  function clear() { generation++; remove(); }
  return {read, save, clear};
}

module.exports = {pendingTab};
