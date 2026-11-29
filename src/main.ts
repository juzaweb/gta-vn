import './styles.css';
import { GameAudio } from './game/audio';
import { Game } from './game/game';
import { NetClient } from './net/client';
import { MenuUI } from './ui/menu';

const TOKEN_KEY = 'gta-vn.token';
const NAME_KEY = 'gta-vn.name';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function readToken(): string {
  const existing = localStorage.getItem(TOKEN_KEY);
  if (existing && TOKEN_PATTERN.test(existing)) return existing;
  const token = crypto.randomUUID().replace(/-/g, '');
  localStorage.setItem(TOKEN_KEY, token);
  return token;
}

const container = document.getElementById('app');
if (!container) throw new Error('Thiếu phần tử #app');
document.getElementById('boot-screen')?.remove();

const audio = new GameAudio();
let game: Game | null = null;
let menu: MenuUI | null = null;
let connectTimer = 0;

const net = new NetClient({
  onWelcome: (welcome) => {
    window.clearTimeout(connectTimer);
    menu?.hide();
    game?.handleWelcome(welcome);
  },
  onSnapshot: (snapshot) => game?.handleSnapshot(snapshot),
  onChat: (chat) => game?.handleChat(chat),
  onGangState: (state) => game?.handleGangState(state),
  onSafehouseState: (state) => game?.handleSafehouseState(state),
  onProgression: (message) => game?.handleProgression(message),
  onTaxiState: (message) => game?.handleTaxiState(message),
  onError: (error) => {
    game?.handleServerError(error);
    if (error.code === 'server-full') {
      menu?.show();
      menu?.setStatus('Thành phố đã đầy. Thử lại sau ít phút.', 'bad');
    }
  },
  onStatus: (status) => {
    game?.handleStatus(status);
    if (status === 'reconnecting' && menu && !menu.isVisible()) {
      menu.setStatus('Mất kết nối, đang thử lại…', 'warn');
    }
  },
});

menu = new MenuUI(container, localStorage.getItem(NAME_KEY) ?? '', (name) => {
  localStorage.setItem(NAME_KEY, name);
  menu?.setStatus('Đang kết nối tới thành phố…', 'warn');
  audio.ensure();
  net.connect(readToken(), name);
  window.clearTimeout(connectTimer);
  connectTimer = window.setTimeout(() => {
    if (net.status !== 'online') {
      menu?.setBusy(false);
      menu?.setStatus('Không kết nối được tới server. Kiểm tra server rồi thử lại.', 'bad');
    }
  }, 9000);
});

game = new Game(container, net, audio);

declare global {
  interface Window {
    __GTA__?: { game: Game; net: NetClient };
  }
}

if (import.meta.env.DEV) {
  window.__GTA__ = { game, net };
}

window.addEventListener('beforeunload', () => {
  net.disconnect();
});
