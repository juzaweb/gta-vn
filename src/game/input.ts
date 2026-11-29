export interface InputCallbacks {
  onChat(): void;
  onLockChange(locked: boolean): void;
  onGang(): void;
  onProgression(): void;
  onMap(): void;
}

export class InputManager {
  pointerLocked = false;
  firing = false;

  private readonly keys = new Set<string>();
  private jumpQueued = false;
  private vehicleQueued = false;
  private reloadQueued = false;
  private interactQueued = false;
  private lightsQueued = false;
  private radioQueued = false;
  private grenadeQueued = false;
  private weaponQueued: number | null = null;
  private clickQueued = false;
  private mouseDx = 0;
  private mouseDy = 0;
  private enabled = true;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: InputCallbacks,
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('click', this.onCanvasClick);
  }

  private isTyping(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
    );
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed) return;
    if (this.isTyping()) return;

    if (event.code === 'Tab') {
      event.preventDefault();
    }
    if (!this.enabled) return;

    if (event.code === 'Enter') {
      event.preventDefault();
      this.callbacks.onChat();
      return;
    }
    if (!this.pointerLocked) return;

    if (event.code === 'Space') event.preventDefault();
    this.keys.add(event.code);

    if (event.code === 'KeyB' && !event.repeat) this.callbacks.onGang();
    if (event.code === 'KeyP' && !event.repeat) this.callbacks.onProgression();
    if (event.code === 'KeyM' && !event.repeat) this.callbacks.onMap();
    if (event.code === 'Space' && !event.repeat) this.jumpQueued = true;
    if (event.code === 'KeyF' && !event.repeat) this.vehicleQueued = true;
    if (event.code === 'KeyR' && !event.repeat) this.reloadQueued = true;
    if (event.code === 'KeyE' && !event.repeat) this.interactQueued = true;
    if (event.code === 'KeyL' && !event.repeat) this.lightsQueued = true;
    if (event.code === 'KeyN' && !event.repeat) this.radioQueued = true;
    if (event.code === 'KeyG' && !event.repeat) this.grenadeQueued = true;
    if (event.code === 'Digit1') this.weaponQueued = 0;
    if (event.code === 'Digit2') this.weaponQueued = 1;
    if (event.code === 'Digit3') this.weaponQueued = 2;
    if (event.code === 'Digit4') this.weaponQueued = 3;
    if (event.code === 'Digit5') this.weaponQueued = 4;
    if (event.code === 'Digit6') this.weaponQueued = 5;
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.firing = false;
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (!this.pointerLocked) {
      this.keys.clear();
      this.firing = false;
      this.mouseDx = 0;
      this.mouseDy = 0;
    }
    this.callbacks.onLockChange(this.pointerLocked);
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.pointerLocked) return;
    this.mouseDx += event.movementX;
    this.mouseDy += event.movementY;
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || !this.pointerLocked || !this.enabled) return;
    this.firing = true;
    this.clickQueued = true;
  };

  private onMouseUp = (event: MouseEvent): void => {
    if (event.button === 0) this.firing = false;
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private onCanvasClick = (): void => {
    if (this.pointerLocked) return;
    try {
      const result = this.canvas.requestPointerLock();
      if (result instanceof Promise) void result.catch(() => undefined);
    } catch {
      /* pointer lock unavailable */
    }
  };

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.firing = false;
      this.jumpQueued = false;
      this.vehicleQueued = false;
      this.reloadQueued = false;
      this.interactQueued = false;
      this.lightsQueued = false;
      this.radioQueued = false;
      this.grenadeQueued = false;
      this.weaponQueued = null;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  canControl(): boolean {
    return this.enabled && this.pointerLocked;
  }

  isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** Sprint on foot, nitro while driving: both live on the Shift key. */
  isBoostDown(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** Shift/Space climbs a helicopter, Ctrl/C descends it. */
  heliLift(): number {
    const up =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space');
    const down =
      this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyC');
    return (up ? 1 : 0) - (down ? 1 : 0);
  }

  takeLook(): { dx: number; dy: number } {
    const dx = this.mouseDx;
    const dy = this.mouseDy;
    this.mouseDx = 0;
    this.mouseDy = 0;
    return { dx, dy };
  }

  consumeJump(): boolean {
    const value = this.jumpQueued;
    this.jumpQueued = false;
    return value;
  }

  consumeVehicle(): boolean {
    const value = this.vehicleQueued;
    this.vehicleQueued = false;
    return value;
  }

  consumeReload(): boolean {
    const value = this.reloadQueued;
    this.reloadQueued = false;
    return value;
  }

  consumeInteract(): boolean {
    const value = this.interactQueued;
    this.interactQueued = false;
    return value;
  }

  consumeLights(): boolean {
    const value = this.lightsQueued;
    this.lightsQueued = false;
    return value;
  }

  consumeRadio(): boolean {
    const value = this.radioQueued;
    this.radioQueued = false;
    return value;
  }

  consumeGrenadeThrow(): boolean {
    const value = this.grenadeQueued;
    this.grenadeQueued = false;
    return value;
  }

  takeWeapon(): number | null {
    const value = this.weaponQueued;
    this.weaponQueued = null;
    return value;
  }

  consumeClick(): boolean {
    const value = this.clickQueued;
    this.clickQueued = false;
    return value;
  }

  requestLock(): void {
    this.onCanvasClick();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('click', this.onCanvasClick);
  }
}
