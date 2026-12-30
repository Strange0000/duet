import { io } from 'socket.io-client';

import { SOCKET_URL } from './apiClient';

let socketInstance = null;
// 1.0.23: remember whether the app wants a live socket, so returning
// from lock/background/airplane-mode/battery-saver can revive it.
// Previously reconnection stopped after 12 attempts and never restarted,
// leaving a dead room after a long background/killed period.
let wantConnected = false;
let reviveInstalled = false;

function installRevive(socket) {
  if (reviveInstalled || typeof window === 'undefined') return;
  reviveInstalled = true;
  const revive = () => {
    if (wantConnected && !socket.connected && !socket.active) socket.connect();
  };
  window.addEventListener('online', revive);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) revive();
  });
}

export function getSocket() {
  if (!socketInstance) {
    socketInstance = io(SOCKET_URL, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      reconnection: true,
      // Never give up permanently; backoff caps the battery cost.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.4,
      timeout: 8000,
    });
    const originalConnect = socketInstance.connect.bind(socketInstance);
    const originalDisconnect = socketInstance.disconnect.bind(socketInstance);
    socketInstance.connect = (...args) => { wantConnected = true; return originalConnect(...args); };
    socketInstance.disconnect = (...args) => { wantConnected = false; return originalDisconnect(...args); };
    installRevive(socketInstance);
  }
  return socketInstance;
}

// Overlap the handshake with filling out the create/join form.
let claimWarmConnection;
export function warmRoomConnection() {
  const socket = getSocket();
  if (socket.active || socket.connected) return;
  const claim = () => {
    clearTimeout(timer);
    claimWarmConnection = undefined;
  };
  const release = () => {
    if (claimWarmConnection !== claim) return;
    claim();
    socket.disconnect();
  };
  const timer = setTimeout(release, 30000);
  claimWarmConnection = claim;
  socket.connect();
  return release;
}

export function emitAck(event, payload = {}, timeoutMs = 60000) {
  const socket = getSocket();
  if (event.startsWith('room:')) claimWarmConnection?.();
  if (!socket.connected) {
    socket.connect();
  }

  return socket.timeout(timeoutMs).emitWithAck(event, payload).catch(() => {
    throw new Error(`Request timed out (${event})`);
  });
}

export function generateCommandId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
