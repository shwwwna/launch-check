// Sends requests through an http:// proxy.
import { fetch, ProxyAgent } from 'undici';

export function proxiedSend(uri) {
  // Tunnel plain http too, so a refusal by the proxy is a network error and never looks like the site's own answer.
  const dispatcher = new ProxyAgent({ uri, proxyTunnel: true });
  return (url, init) => fetch(url, { ...init, dispatcher });
}
