const configured = import.meta.env.VITE_API_ORIGIN;
export const apiOrigin = configured ? new URL(configured).origin : "";
if (configured && (!/^https:\/\//.test(configured) || configured !== apiOrigin))
  throw Error("VITE_API_ORIGIN must be an HTTPS origin.");
export function apiUrl(path: string) {
  if (!path.startsWith("/api/") || path.includes("\\"))
    throw Error("Invalid API path.");
  return apiOrigin + path;
}
export function apiFetch(path: string, init: RequestInit = {}) {
  return fetch(apiUrl(path), { ...init, credentials: "include" });
}
