export interface ChatCallbacks {
  onSend(text: string): void;
  onClose(): void;
}

export class ChatUI {
  private readonly root: HTMLElement;
  private readonly log: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private open = false;

  constructor(container: HTMLElement, private readonly callbacks: ChatCallbacks) {
    const root = document.createElement('div');
    root.className = 'chat';
    root.innerHTML = /* html */ `
      <div class="chat-log" data-el="log"></div>
      <form class="chat-form" data-el="form">
        <input data-el="input" type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Nhập tin nhắn rồi Enter…" />
        <span class="chat-hint">Enter gửi · Esc đóng</span>
      </form>
    `;
    this.root = root;
    container.appendChild(root);
    const log = root.querySelector('[data-el="log"]');
    const form = root.querySelector('[data-el="form"]');
    const input = root.querySelector('[data-el="input"]');
    if (!(log instanceof HTMLElement) || !(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement)) {
      throw new Error('Không tạo được giao diện chat');
    }
    this.log = log;
    this.form = form;
    this.input = input;

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      this.input.value = '';
      if (text) this.callbacks.onSend(text);
      this.close();
    });

    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.input.value = '';
        this.close();
      }
    });
  }

  show(): void {
    this.open = true;
    this.form.classList.add('visible');
    this.input.focus();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.form.classList.remove('visible');
    this.input.blur();
    this.callbacks.onClose();
  }

  isOpen(): boolean {
    return this.open;
  }

  addMessage(name: string, text: string, self: boolean): void {
    const line = document.createElement('div');
    line.className = 'chat-line';
    if (self) line.classList.add('self');
    const nameEl = document.createElement('b');
    nameEl.textContent = `${name}:`;
    const textEl = document.createElement('span');
    textEl.textContent = text;
    line.append(nameEl, textEl);
    this.log.appendChild(line);
    while (this.log.childElementCount > 7) this.log.firstElementChild?.remove();
    window.setTimeout(() => line.classList.add('faded'), 14000);
  }

  addSystem(text: string): void {
    const line = document.createElement('div');
    line.className = 'chat-line system';
    line.textContent = text;
    this.log.appendChild(line);
    while (this.log.childElementCount > 7) this.log.firstElementChild?.remove();
    window.setTimeout(() => line.classList.add('faded'), 12000);
  }
}
