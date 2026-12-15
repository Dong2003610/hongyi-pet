import { screen, type BrowserWindow, type Rectangle } from 'electron';
import { draggedBounds, type Point, type Rect } from './drag';
import { clampPetBounds, snapPetBounds } from './pet-placement';
import type { StateActivity } from '../shared/contracts';

export interface WindowControllerDeps {
  getPetWindow: () => BrowserWindow | undefined;
  getDashboardWindow: () => BrowserWindow | undefined;
  sendActivity: (activity: StateActivity) => void;
  getEdgeSnapStateId: () => string | undefined;
  onPetPositionCommitted: (pos: { x: number; y: number }) => void;
}

export class PetWindowController {
  private dragSession: { bounds: Rect; cursor: Point } | undefined;
  private resizeSession: { bounds: Rect; cursor: Point } | undefined;
  private walkTimer: ReturnType<typeof setTimeout> | undefined;
  private walkTick: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: WindowControllerDeps) {}

  isDragging(): boolean {
    return Boolean(this.dragSession);
  }

  isWalking(): boolean {
    return this.walkTick !== undefined;
  }

  workArea(): Rectangle {
    const win = this.deps.getPetWindow();
    if (!win || win.isDestroyed()) return screen.getPrimaryDisplay().workArea;
    return screen.getDisplayMatching(win.getBounds()).workArea;
  }

  clampPetToWorkArea(): void {
    const win = this.deps.getPetWindow();
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    win.setBounds(clampPetBounds(bounds, area), false);
  }

  positionAbovePet(targetWindow: BrowserWindow): void {
    const petWindow = this.deps.getPetWindow();
    if (!petWindow || petWindow.isDestroyed()) return;
    const petBounds = petWindow.getBounds();
    const target = targetWindow.getBounds();
    const workArea = screen.getDisplayMatching(petBounds).workArea;
    const x = Math.min(
      workArea.x + workArea.width - target.width,
      Math.max(workArea.x, petBounds.x + Math.round((petBounds.width - target.width) / 2)),
    );
    const preferredY = petBounds.y - target.height - 12;
    const y = preferredY >= workArea.y
      ? preferredY
      : Math.min(workArea.y + workArea.height - target.height, petBounds.y + petBounds.height + 12);
    targetWindow.setPosition(x, y, false);
  }

  stopWalk(): void {
    const moving = this.walkTick !== undefined;
    if (this.walkTick) clearInterval(this.walkTick);
    this.walkTick = undefined;
    if (moving) this.deps.sendActivity({ kind: 'move', stateId: 'idle' });
  }

  walkPet(direction: 1 | -1, durationMs: number): void {
    const petWindow = this.deps.getPetWindow();
    if (!petWindow || petWindow.isDestroyed()) return;
    this.stopWalk();
    const stateId = direction < 0 ? 'walk-left' : 'walk-right';
    this.deps.sendActivity({ kind: 'move', stateId, durationMs });
    const step = direction * 4;
    // Lock initial Y so 125%/150% DPI rounding never drifts upward during repeated ticks.
    const startY = petWindow.getBounds().y;
    const started = Date.now();
    this.walkTick = setInterval(() => {
      const current = this.deps.getPetWindow();
      if (!current || current.isDestroyed() || this.dragSession) {
        this.stopWalk();
        return;
      }
      const bounds = current.getBounds();
      const area = this.workArea();
      const next = clampPetBounds({ ...bounds, x: bounds.x + step, y: startY }, area);
      current.setBounds(next, false);
      if (next.x === bounds.x || Date.now() - started >= durationMs) this.stopWalk();
    }, 40);
  }

  scheduleAutonomousWalk(shouldWalk: () => boolean, enabled: boolean): void {
    if (this.walkTimer) clearTimeout(this.walkTimer);
    if (!enabled) return;
    this.walkTimer = setTimeout(() => {
      if (shouldWalk()) {
        const win = this.deps.getPetWindow();
        if (win && !win.isDestroyed()) {
          const bounds = win.getBounds();
          const area = this.workArea();
          let dir: 1 | -1 = Math.random() < 0.5 ? -1 : 1;
          if (bounds.x <= area.x + 4) dir = 1;
          if (bounds.x + bounds.width >= area.x + area.width - 4) dir = -1;
          this.walkPet(dir, 1200 + Math.floor(Math.random() * 1000));
        }
      }
      this.scheduleAutonomousWalk(shouldWalk, enabled);
    }, 18000 + Math.floor(Math.random() * 22000));
  }

  beginDrag(role: 'pet' | 'dashboard', dragEnabled: boolean): void {
    const target = role === 'pet' ? this.deps.getPetWindow() : this.deps.getDashboardWindow();
    if (!target) return;
    if (role === 'pet' && !dragEnabled) return;
    if (role === 'pet') this.stopWalk();
    this.dragSession = { bounds: target.getBounds(), cursor: screen.getCursorScreenPoint() };
  }

  updateDrag(role: 'pet' | 'dashboard'): void {
    const target = role === 'pet' ? this.deps.getPetWindow() : this.deps.getDashboardWindow();
    if (!target || !this.dragSession) return;
    target.setBounds(draggedBounds(this.dragSession.bounds, this.dragSession.cursor, screen.getCursorScreenPoint()), false);
  }

  endDrag(role: 'pet' | 'dashboard', edgeSnap: boolean): void {
    const target = role === 'pet' ? this.deps.getPetWindow() : this.deps.getDashboardWindow();
    if (!target || !this.dragSession) return;
    this.dragSession = undefined;
    if (role === 'pet') {
      const point = screen.getCursorScreenPoint();
      const workArea = screen.getDisplayNearestPoint(point).workArea;
      const snapped = edgeSnap ? snapPetBounds(target.getBounds(), workArea) : clampPetBounds(target.getBounds(), workArea);
      target.setBounds(snapped, true);
      this.deps.onPetPositionCommitted({ x: snapped.x, y: snapped.y });
      if (edgeSnap) {
        this.deps.sendActivity({ kind: 'edge-snap', stateId: this.deps.getEdgeSnapStateId(), durationMs: 900 });
      }
    }
  }

  beginResize(): void {
    const dashboardWindow = this.deps.getDashboardWindow();
    if (!dashboardWindow) return;
    this.resizeSession = { bounds: dashboardWindow.getBounds(), cursor: screen.getCursorScreenPoint() };
  }

  updateResize(): void {
    const dashboardWindow = this.deps.getDashboardWindow();
    if (!dashboardWindow || !this.resizeSession) return;
    const current = screen.getCursorScreenPoint();
    const width = this.resizeSession.bounds.width + (current.x - this.resizeSession.cursor.x);
    const height = this.resizeSession.bounds.height + (current.y - this.resizeSession.cursor.y);
    dashboardWindow.setSize(Math.round(Math.max(320, width)), Math.round(Math.max(400, height)), false);
  }

  endResize(): void {
    this.resizeSession = undefined;
  }

  dispose(): void {
    if (this.walkTimer) clearTimeout(this.walkTimer);
    this.walkTimer = undefined;
    this.stopWalk();
  }
}
