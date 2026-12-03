export function getSocketUrl() {
  const configuredSocketUrl = import.meta.env.VITE_SOCKET_URL?.trim();
  if (configuredSocketUrl) return configuredSocketUrl;

  const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
  return configuredApiUrl
    ? new URL(configuredApiUrl, window.location.origin).origin
    : window.location.origin;
}
