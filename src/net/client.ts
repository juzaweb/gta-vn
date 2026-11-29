import type { TuningItem } from '../../shared/config';
import type {
  CasinoAction,
  CasinoMessage,
  ChatMessage,
  ClientMessage,
  ErrorMessage,
  GangAction,
  GangStateMessage,
  InputMessage,
  ProgressionMessage,
  SafehouseAction,
  SafehouseStateMessage,
  ServerMessage,
  ShopItem,
  SnapshotMessage,
  TaxiStateMessage,
  WelcomeMessage,
} from '../../shared/protocol';

export type NetStatus = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface CasinoRequest {
  amount?: number;
  stake?: number;
  color?: 'red' | 'black';
}

export interface GangRequest {
  action: GangAction;
  tag?: string;
  name?: string;
  color?: number;
  target?: number;
}

export interface NetHandlers {
  onWelcome(welcome: WelcomeMessage): void;
  onSnapshot(snapshot: SnapshotMessage): void;
  onChat(chat: ChatMessage): void;
  onError(error: ErrorMessage): void;
  onStatus(status: NetStatus): void;
  onGangState(state: GangStateMessage): void;
  onSafehouseState(state: SafehouseStateMessage): void;
  onProgression(message: ProgressionMessage): void;
  onTaxiState(message: TaxiStateMessage): void;
}

const PING_INTERVAL = 3000;

export class NetClient {
  latency = 0;
  status: NetStatus = 'idle';

  private socket: WebSocket | null = null;
  private token = '';
  private name = '';
  private retry = 0;
  private closedByUser = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pingSentAt = 0;

  constructor(private readonly handlers: NetHandlers) {}

  connect(token: string, name: string): void {
    this.token = token;
    this.name = name;
    this.closedByUser = false;
    this.retry = 0;
    this.open();
  }

  private setStatus(status: NetStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }

  private open(): void {
    this.setStatus(this.retry === 0 ? 'connecting' : 'reconnecting');
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${location.host}/ws`);
    this.socket = socket;

    socket.onopen = () => {
      try {
        socket.send(JSON.stringify({ t: 'join', token: this.token, name: this.name }));
      } catch {
        /* connection dropped */
      }
      this.retry = 0;
      this.startPing();
    };

    socket.onmessage = (event: MessageEvent<string>) => {
      this.handleMessage(event.data);
    };

    socket.onclose = () => {
      this.stopPing();
      if (this.socket === socket) this.socket = null;
      if (this.closedByUser) {
        this.setStatus('offline');
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      /* close handler takes over */
    };
  }

  private handleMessage(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    switch (message.t) {
      case 'welcome':
        this.setStatus('online');
        this.handlers.onWelcome(message);
        break;
      case 'snap':
        this.handlers.onSnapshot(message);
        break;
      case 'chat':
        this.handlers.onChat(message);
        break;
      case 'error':
        this.handlers.onError(message);
        if (message.code === 'server-full') this.closedByUser = true;
        break;
      case 'gang_state':
        this.handlers.onGangState(message);
        break;
      case 'safehouse_state':
        this.handlers.onSafehouseState(message);
        break;
      case 'progression':
        this.handlers.onProgression(message);
        break;
      case 'taxi_state':
        this.handlers.onTaxiState(message);
        break;
      case 'pong': {
        const rtt = Math.max(0, performance.now() - message.ts);
        this.latency = this.latency === 0 ? rtt : this.latency * 0.8 + rtt * 0.2;
        break;
      }
      default:
        break;
    }
  }

  private scheduleReconnect(): void {
    this.setStatus('reconnecting');
    this.retry = Math.min(this.retry + 1, 6);
    const delay = Math.min(10000, 500 * 2 ** (this.retry - 1)) + Math.random() * 300;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) this.open();
    }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      this.pingSentAt = performance.now();
      this.send({ t: 'ping', ts: this.pingSentAt });
    }, PING_INTERVAL);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(message: ClientMessage): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      /* socket is closing */
    }
  }

  sendInput(input: InputMessage): void {
    this.send(input);
  }

  sendShoot(yaw: number, pitch: number): void {
    this.send({ t: 'shoot', seq: 1, yaw, pitch });
  }

  sendVehicle(action: 'enter' | 'exit'): void {
    this.send({ t: 'vehicle', action });
  }

  sendChat(text: string): void {
    this.send({ t: 'chat', text });
  }

  sendReload(): void {
    this.send({ t: 'reload' });
  }

  sendInteract(): void {
    this.send({ t: 'interact' });
  }

  sendShop(item: ShopItem): void {
    this.send({ t: 'shop', item });
  }

  sendTune(upgrade: TuningItem, neon?: number): void {
    this.send(neon === undefined ? { t: 'tune', upgrade } : { t: 'tune', upgrade, neon });
  }

  sendGang(request: GangRequest): void {
    this.send({ t: 'gang', ...request });
  }

  sendSafehouse(action: SafehouseAction, poi: number): void {
    this.send({ t: 'safehouse', action, poi });
  }

  sendCasino(action: CasinoAction, request: CasinoRequest = {}): void {
    const message: CasinoMessage = { t: 'casino', action };
    if (request.amount !== undefined) message.amount = request.amount;
    if (request.stake !== undefined) message.stake = request.stake;
    if (request.color !== undefined) message.color = request.color;
    this.send(message);
  }

  sendClaimObjectives(): void {
    this.send({ t: 'objectives', action: 'claim' });
  }

  sendTaxi(hub: number): void {
    this.send({ t: 'taxi', hub });
  }

  disconnect(): void {
    this.closedByUser = true;
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close(1000, 'client-disconnect');
    this.socket = null;
    this.setStatus('offline');
  }

  get lastPingAt(): number {
    return this.pingSentAt;
  }
}
