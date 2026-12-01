/**
 * Puertos y direcciones de escucha del servidor MCP, configurables por variables de entorno.
 *
 * Los valores por defecto son los de siempre (31414 control, 31416 señalización WebRTC en 0.0.0.0),
 * así que no cambia nada si no se definen las variables.
 */

function parsePort(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const port = Number.parseInt(value, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} debe ser un puerto entre 1024 y 65535 (recibido: ${value})`);
  }
  return port;
}

/** Canal de control entre el wrapper stdio y el backend (siempre en loopback). */
export const CONTROL_HOST = '127.0.0.1';
export const CONTROL_PORT = parsePort(
  process.env.FOUNDRY_MCP_CONTROL_PORT,
  31414,
  'FOUNDRY_MCP_CONTROL_PORT'
);

/** Servidor HTTP de señalización WebRTC. */
export const WEBRTC_PORT = parsePort(process.env.FOUNDRY_WEBRTC_PORT, 31416, 'FOUNDRY_WEBRTC_PORT');
export const WEBRTC_BIND_HOST = process.env.FOUNDRY_WEBRTC_BIND_HOST || '0.0.0.0';

/**
 * Dirección donde escucha el servidor WebSocket al que se conecta el módulo de Foundry.
 * Sin definir, escucha en todas las interfaces (comportamiento anterior).
 */
export const WEBSOCKET_BIND_HOST = process.env.FOUNDRY_BIND_HOST || undefined;
