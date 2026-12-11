/**
 * All browser requests share this origin, including the auth fetch interceptor.
 * By default Vite proxies requests to Express so LAN clients use the same host
 * and protocol as the page. Deployments may explicitly set an API origin.
 */
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL?.trim() || window.location.origin
).replace(/\/+$/, "");
