import { globalShortcut } from 'electron';

export interface HotkeyCallbacks {
  onTempDisableClickThrough: () => void;
  onToggleClickThrough: () => void;
  onTogglePetVisible: () => void;
  onToggleQuickChat: () => void;
  onToggleDashboard: () => void;
  onRegisterFailed?: (accelerator: string) => void;
}

export class HotkeyManager {
  constructor(private readonly callbacks: HotkeyCallbacks) {}

  private safeRegister(accelerator: string, handler: () => void): void {
    try {
      const ok = globalShortcut.register(accelerator, handler);
      if (!ok) this.callbacks.onRegisterFailed?.(accelerator);
    } catch {
      this.callbacks.onRegisterFailed?.(accelerator);
    }
  }

  sync(options: { clickThrough: boolean; globalHotkeys: boolean }): void {
    globalShortcut.unregisterAll();
    if (options.clickThrough) {
      this.safeRegister('Alt+Z', () => this.callbacks.onTempDisableClickThrough());
    } else if (options.globalHotkeys) {
      this.safeRegister('Alt+Z', () => this.callbacks.onToggleClickThrough());
    }

    if (options.globalHotkeys) {
      this.safeRegister('Alt+Shift+H', () => this.callbacks.onTogglePetVisible());
      this.safeRegister('Alt+Shift+C', () => this.callbacks.onToggleQuickChat());
      this.safeRegister('Alt+Shift+D', () => this.callbacks.onToggleDashboard());
    }
  }

  unregisterAll(): void {
    globalShortcut.unregisterAll();
  }
}
