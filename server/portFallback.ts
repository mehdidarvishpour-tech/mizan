import type http from 'node:http';

export interface PortFallbackOptions {
  /** Maximum number of consecutive ports to try after preferredPort (default: 20). */
  maxRetries?: number;
  /** Optional callback fired when a port is already in use and the server moves to the next port. */
  onPortBusy?: (busyPort: number, nextPort: number) => void;
}

export interface PortFallbackResult {
  port: number;
  preferredPort: number;
  usedFallback: boolean;
  triedPorts: number[];
}

function normalizePreferredPort(rawPort: number): number {
  if (!Number.isFinite(rawPort) || rawPort <= 0 || rawPort > 65535) {
    return 3000;
  }
  return Math.floor(rawPort);
}

/**
 * Starts an HTTP(S) server on preferredPort and automatically falls back
 * to consecutive higher ports if EADDRINUSE or EACCES occurs.
 */
export function listenWithPortFallback(
  server: http.Server,
  preferredPort: number,
  host: string,
  options: PortFallbackOptions = {}
): Promise<PortFallbackResult> {
  const startPort = normalizePreferredPort(preferredPort);
  const maxRetries = Math.max(0, Math.min(100, Math.floor(options.maxRetries ?? 20)));
  const triedPorts: number[] = [];

  return new Promise<PortFallbackResult>((resolve, reject) => {
    const attemptListen = (candidatePort: number, attemptIndex: number) => {
      if (candidatePort > 65535) {
        reject(new Error(`No available port found starting from ${startPort}.`));
        return;
      }

      triedPorts.push(candidatePort);

      const handleError = (err: NodeJS.ErrnoException) => {
        server.removeListener('listening', handleListening);
        const isBusy = err.code === 'EADDRINUSE' || err.code === 'EACCES';
        if (isBusy && attemptIndex < maxRetries && candidatePort < 65535) {
          const nextPort = candidatePort + 1;
          options.onPortBusy?.(candidatePort, nextPort);
          attemptListen(nextPort, attemptIndex + 1);
          return;
        }
        reject(err);
      };

      const handleListening = () => {
        server.removeListener('error', handleError);
        const addr = server.address();
        const boundPort =
          addr && typeof addr === 'object' && typeof addr.port === 'number'
            ? addr.port
            : candidatePort;
        resolve({
          port: boundPort,
          preferredPort: startPort,
          usedFallback: boundPort !== startPort,
          triedPorts,
        });
      };

      server.once('error', handleError);
      server.once('listening', handleListening);
      server.listen(candidatePort, host);
    };

    attemptListen(startPort, 0);
  });
}
