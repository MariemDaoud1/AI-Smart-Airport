// Mode direct : client WebSocket de la passerelle bridge/gateway.py.
// La passerelle lance les nœuds du dépôt, transmet les commandes et pousse chaque ligne de journal.
import { useCallback, useEffect, useRef, useState } from 'react';
import { parseLine, type LogEntry } from '../logic/logParser';

export type BridgeStatus = 'off' | 'connexion' | 'connecte' | 'erreur';
export type BridgeCommand =
  | { cmd: 'start'; policy: string; six: boolean }
  | { cmd: 'stop' }
  | { cmd: 'inject'; args: string[] };

export const BRIDGE_URL = (import.meta.env.VITE_BRIDGE_URL as string | undefined) ?? 'ws://127.0.0.1:8765';

export function useBridge(enabled: boolean) {
  const [status, setStatus] = useState<BridgeStatus>('off');
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [info, setInfo] = useState<string>('');
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!enabled) { setStatus('off'); return; }
    setStatus('connexion');
    const s = new WebSocket(BRIDGE_URL);
    ws.current = s;
    s.onopen = () => setStatus('connecte');
    s.onerror = () => setStatus('erreur');
    s.onclose = () => setStatus((st) => (st === 'connecte' ? 'off' : 'erreur'));
    s.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { type: string; line?: string; text?: string };
      if (msg.type === 'log' && msg.line) {
        const e = parseLine(msg.line);
        if (e) setEntries((xs) => [...xs, e]);
      } else if (msg.type === 'reset') setEntries([]);
      else if (msg.type === 'info' && msg.text) setInfo(msg.text);
    };
    return () => { s.close(); ws.current = null; };
  }, [enabled]);

  const send = useCallback((c: BridgeCommand) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(c));
  }, []);

  return { status, entries, info, send };
}
