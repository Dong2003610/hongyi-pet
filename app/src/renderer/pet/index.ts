import spec from '../../../pet-spec.json';
import type { PetSkinId, PetSpec, Settings, StateActivity } from '../../shared/contracts';
import { exceedsDragThreshold } from '../../main/drag';
import { ALPHA_MASK_SIZE, buildAlphaMaskFromRgba, isOpaqueAtNormalized } from './hit-test';
import { spawnPetParticles } from './fx';
import { PetStateMachine, type StateFrame } from './state-machine';
import { petPose, usesBreathing } from './pose-motion';
import './index.css';

const petSpec = spec as PetSpec;

const sprite = document.getElementById('pet-sprite') as HTMLImageElement;
const motionLayer = document.getElementById('pet-motion') as HTMLDivElement;
const container = document.getElementById('pet-container') as HTMLDivElement;
const feedbackBubble = document.getElementById('feedback-bubble') as HTMLDivElement;
const fxLayer = document.getElementById('pet-fx-layer') as HTMLDivElement | null;
const quickActionsEl = document.getElementById('quick-actions') as HTMLDivElement | null;

// Chromium 会默认把 img 当作可拖拽内容；桌宠只允许窗口拖拽。
container.addEventListener('dragstart', (event) => event.preventDefault());

// Webpack 在构建时递归收集当前 spec 对应的素材，不硬编码角色或动作名。
const assetMap = new Map<string, string>();
const assetFrames = new Map<string, string[]>();
const frameMasks = new Map<string, Uint8Array>();
const customAssetMap = new Map<string, string>();
const customMasks = new Map<string, Uint8Array>();
let customFallbackUrl: string | undefined;
let customFallbackMask: Uint8Array | undefined;
const assetContext = require.context('../../assets/pet', true, /\.png$/i);
for (const key of assetContext.keys()) {
  assetMap.set(key.replace(/^\.\//, ''), assetContext(key));
}
const expectedAssetNames = [...new Set([
  petSpec.character.coreAsset,
  ...petSpec.states.flatMap((state) => state.frames),
])];

// 构建状态帧映射
for (const state of petSpec.states) {
  assetFrames.set(state.id, state.frames);
}

const stateMachine = new PetStateMachine(petSpec.states, performance.now());
container.dataset.state = stateMachine.currentStateId();
let currentFrameName = petSpec.states.find((s) => s.id === 'idle')?.frames[0] ?? '';
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let blinkTimer: ReturnType<typeof setTimeout> | null = null;
let animationFrame: number | null = null;
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
let acceptInteractionReply = false;
let forceClickThrough = false;
let smartClickThrough = true;
let quickActionsEnabled = true;
let currentSkinId: PetSkinId = 'classic';
let currentPetScale = petSpec.experience.petSizing.defaultScale;
let ignoreMouseState = false;
let hitTestPending = false;
let lastPointerClient = { x: 0, y: 0 };
let quickShowTimer: ReturnType<typeof setTimeout> | undefined;
let quickHideTimer: ReturnType<typeof setTimeout> | undefined;
let sleepFxTimer: ReturnType<typeof setInterval> | undefined;
let wheelThrottleAt = 0;
let clickTimestamps: number[] = [];

const SCALE_STEPS = [0.5, 0.6, 0.8, 1, 1.2, 1.5] as const;

function applyIgnoreMouse(ignore: boolean): void {
  if (ignore === ignoreMouseState) return;
  ignoreMouseState = ignore;
  void window.petAPI?.window?.setIgnoreMouse?.(ignore).catch(() => {});
}

function hideQuickActionsImmediately(): void {
  if (quickShowTimer) clearTimeout(quickShowTimer);
  if (quickHideTimer) clearTimeout(quickHideTimer);
  quickShowTimer = undefined;
  quickHideTimer = undefined;
  quickActionsEl?.classList.remove('show');
}

function scheduleQuickActionsShow(): void {
  if (!quickActionsEl || !quickActionsEnabled || forceClickThrough || isDragging) return;
  if (quickHideTimer) { clearTimeout(quickHideTimer); quickHideTimer = undefined; }
  if (quickActionsEl.classList.contains('show') || quickShowTimer) return;
  quickShowTimer = setTimeout(() => {
    quickShowTimer = undefined;
    if (!forceClickThrough && !isDragging && quickActionsEnabled && !feedbackBubble.classList.contains('show')) {
      quickActionsEl.classList.add('show');
    }
  }, 220);
}

function scheduleQuickActionsHide(): void {
  if (quickShowTimer) { clearTimeout(quickShowTimer); quickShowTimer = undefined; }
  if (!quickActionsEl?.classList.contains('show')) return;
  if (quickHideTimer) return;
  quickHideTimer = setTimeout(() => {
    quickHideTimer = undefined;
    quickActionsEl?.classList.remove('show');
  }, 380);
}

async function decodeImageMask(url: string): Promise<Uint8Array | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = ALPHA_MASK_SIZE;
      canvas.height = ALPHA_MASK_SIZE;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { resolve(undefined); return; }
      ctx.clearRect(0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE);
      ctx.drawImage(img, 0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE);
      const pixels = ctx.getImageData(0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE).data;
      resolve(buildAlphaMaskFromRgba(pixels, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE));
    };
    img.onerror = () => resolve(undefined);
    img.src = url;
  });
}

async function loadCustomSkinAssets(): Promise<void> {
  customAssetMap.clear();
  customMasks.clear();
  customFallbackUrl = undefined;
  customFallbackMask = undefined;
  const assets = await window.petAPI?.skins?.assets?.().catch(() => undefined);
  if (!assets || !assets.hasCustom) {
    renderFrame(stateMachine.tick(performance.now()));
    return;
  }
  customFallbackUrl = assets.fallbackDataUrl;
  if (customFallbackUrl) {
    customFallbackMask = await decodeImageMask(customFallbackUrl);
  }
  await Promise.all(Object.entries(assets.frames).map(async ([name, dataUrl]) => {
    customAssetMap.set(name, dataUrl);
    const mask = await decodeImageMask(dataUrl);
    if (mask) customMasks.set(name, mask);
  }));
  renderFrame(stateMachine.tick(performance.now()));
}

function updateSettingsFlags(s: Settings): void {
  forceClickThrough = Boolean(s.clickThrough);
  smartClickThrough = s.smartClickThrough !== false;
  quickActionsEnabled = s.quickActions !== false;
  currentPetScale = s.petScale ?? currentPetScale;
  if (forceClickThrough || !quickActionsEnabled) {
    hideQuickActionsImmediately();
  }
  if (!smartClickThrough && !forceClickThrough) {
    applyIgnoreMouse(false);
  }
  const nextSkin: PetSkinId = s.skinId === 'custom' ? 'custom' : 'classic';
  const skinChanged = nextSkin !== currentSkinId;
  currentSkinId = nextSkin;
  if (currentSkinId === 'custom') {
    if (skinChanged || (!customFallbackUrl && customAssetMap.size === 0)) {
      void loadCustomSkinAssets();
    }
  } else if (skinChanged) {
    renderFrame(stateMachine.tick(performance.now()));
  }
}

void window.petAPI?.settings?.get?.().then(updateSettingsFlags).catch(() => {});
window.petAPI?.events?.onSettingsUpdated?.(updateSettingsFlags);
window.petAPI?.events?.onSkinUpdated?.(() => {
  if (currentSkinId === 'custom') void loadCustomSkinAssets();
});

// 设置呼吸动画
const breathing = petSpec.motion.breathing;
if (breathing.enabled) {
  document.documentElement.style.setProperty('--breath-period', `${breathing.periodMs}ms`);
  document.documentElement.style.setProperty('--breath-scale-x', `${1 + breathing.scaleX}`);
  document.documentElement.style.setProperty('--breath-scale-y', `${1 + breathing.scaleY}`);
  sprite.classList.add('breathing');
}

// 显示反馈气泡
function showFeedback(text: string): void {
  hideQuickActionsImmediately();
  if (window.petAPI?.window.showFeedback) {
    feedbackBubble.classList.remove('show');
    void window.petAPI.window.showFeedback(text).catch(() => {});
    return;
  }
  if (feedbackTimer) clearTimeout(feedbackTimer);
  const characters = Array.from(text);
  const limit = window.innerWidth <= 115 ? 16 : window.innerWidth <= 150 ? 26 : window.innerWidth <= 190 ? 34 : 40;
  const visibleText = characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : text;
  feedbackBubble.textContent = visibleText;
  feedbackBubble.title = visibleText === text ? '' : text;
  feedbackBubble.setAttribute('aria-label', text);
  feedbackBubble.classList.add('show');
  // Longer AI replies need time to read. A previous bubble must not hide a new one.
  feedbackTimer = setTimeout(() => {
    feedbackBubble.classList.remove('show');
    feedbackTimer = undefined;
  }, Math.min(9000, Math.max(4000, characters.length * 150)));
}

function syncSleepFx(stateId: string): void {
  if (stateId === 'sleep') {
    if (!sleepFxTimer) {
      sleepFxTimer = setInterval(() => {
        if (stateMachine.currentStateId() === 'sleep') spawnPetParticles(fxLayer, 'sleep-z', 1);
      }, 2800);
    }
  } else if (sleepFxTimer) {
    clearInterval(sleepFxTimer);
    sleepFxTimer = undefined;
  }
}

function renderFrame(snapshot: StateFrame): void {
  container.dataset.state = snapshot.stateId;
  currentFrameName = snapshot.frame;
  syncSleepFx(snapshot.stateId);
  sprite.classList.toggle('breathing', usesBreathing(snapshot.stateId, petSpec.states, breathing.enabled));
  const customUrl = currentSkinId === 'custom'
    ? (customAssetMap.get(snapshot.frame) ?? customFallbackUrl)
    : undefined;
  const frameUrl = customUrl ?? assetMap.get(snapshot.frame);
  if (frameUrl) sprite.src = frameUrl;
  const pose = petPose(snapshot.stateId, snapshot.frame);
  motionLayer.style.transform = `translateY(-${pose.liftPercent}%)`;
  // Normalise the cutout immediately when its frame changes. Tweening this
  // scale would briefly show the oversized final frame, then shrink idle.
  sprite.style.scale = String(pose.scale);
}

// 切换状态
function setState(stateId: string, durationMs?: number, force = false): void {
  if (!stateMachine.start(stateId, performance.now(), durationMs, force)) return;
  const snapshot = stateMachine.tick(performance.now());
  renderFrame(snapshot);
}

// 动画循环
function animate(timestamp: number): void {
  const snapshot = stateMachine.tick(timestamp);
  if (snapshot.stateChanged) {
    renderFrame(snapshot);
  }
  animationFrame = requestAnimationFrame(animate);
}

// 调度空闲事件（眨眼、随机动作）
function scheduleIdleEvents(): void {
  if (blinkTimer) clearTimeout(blinkTimer);
  if (idleTimer) clearTimeout(idleTimer);

  // 随机眨眼
  const blinkDelay = 2000 + Math.random() * 4000;
  blinkTimer = setTimeout(() => {
    if (stateMachine.currentStateId() === 'idle') {
      setState('blink');
    }
    scheduleIdleEvents();
  }, blinkDelay);

  // 随机空闲动作
  const idleMin = petSpec.motion.idleIntervalMs.min;
  const idleMax = petSpec.motion.idleIntervalMs.max;
  const idleDelay = idleMin + Math.random() * (idleMax - idleMin);
  idleTimer = setTimeout(() => {
    if (stateMachine.currentStateId() === 'idle' && !isDragging) {
      setState('peek', 900);
    }
    scheduleIdleEvents();
  }, idleDelay);
}

// 点击事件
container.addEventListener('click', () => {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  acceptInteractionReply = false;
  setState('happy');
  scheduleIdleEvents();
  const now = performance.now();
  clickTimestamps = clickTimestamps.filter((t) => now - t < 1200);
  clickTimestamps.push(now);
  if (clickTimestamps.length >= 3) {
    clickTimestamps = [];
    spawnPetParticles(fxLayer, 'hearts', 4);
    void window.petAPI?.interactions?.trigger?.('pet-head')?.catch(() => {});
  }
});

if (quickActionsEl) {
  quickActionsEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  quickActionsEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-quick]');
    if (!btn) return;
    const action = btn.dataset.quick;
    if (action === 'pet-head' || action === 'feed-snack') {
      spawnPetParticles(fxLayer, action === 'pet-head' ? 'hearts' : 'snack', 3);
      void window.petAPI?.interactions?.trigger?.(action)?.catch(() => {});
    } else if (action === 'quick-chat') {
      hideQuickActionsImmediately();
      void window.petAPI?.window?.showQuickChat?.()?.catch(() => {});
    } else if (action === 'focus') {
      spawnPetParticles(fxLayer, 'sparkles', 3);
      void window.petAPI?.interactions?.quickFocus?.()
        .then((msg) => { if (msg) showFeedback(msg); })
        .catch(() => {});
    }
  });
  quickActionsEl.addEventListener('dblclick', (e) => e.stopPropagation());
  quickActionsEl.addEventListener('mouseenter', () => {
    if (quickHideTimer) { clearTimeout(quickHideTimer); quickHideTimer = undefined; }
  });
  quickActionsEl.addEventListener('mouseleave', () => scheduleQuickActionsHide());
}

container.addEventListener('wheel', (event) => {
  if (!event.ctrlKey) return;
  event.preventDefault();
  const now = performance.now();
  if (now - wheelThrottleAt < 200) return;
  wheelThrottleAt = now;
  const idx = SCALE_STEPS.findIndex((step) => Math.abs(step - currentPetScale) < 0.01);
  const currentIdx = idx >= 0 ? idx : 2;
  const nextIdx = event.deltaY < 0
    ? Math.min(SCALE_STEPS.length - 1, currentIdx + 1)
    : Math.max(0, currentIdx - 1);
  if (nextIdx === currentIdx) return;
  const nextScale = SCALE_STEPS[nextIdx]!;
  currentPetScale = nextScale;
  void window.petAPI?.settings?.update?.({ petScale: nextScale })?.catch(() => {});
  showFeedback(`缩放 ${Math.round(nextScale * 100)}%`);
}, { passive: false });

container.addEventListener('dblclick', (event) => {
  event.preventDefault();
  if (isDragging || suppressNextClick || performance.now() - lastDragAt < 450) return;
  void window.petAPI?.window.showQuickChat?.().catch(() => {});
});

// 拖拽
let isDragging = false;
let pointerStart = { x: 0, y: 0 };
let lastHorizontalScreenX = 0;
let dragWalkState: 'walk-left' | 'walk-right' | undefined;
let dragIdleTimer: ReturnType<typeof setTimeout> | undefined;
let activePointerId: number | undefined;
let dragUpdatePending = false;
let suppressNextClick = false;
let dragBegin: Promise<void> | undefined;
let lastDragAt = -Infinity;

function evaluateHitTest(clientX: number, clientY: number): boolean {
  if (quickActionsEl?.classList.contains('show')) {
    const qRect = quickActionsEl.getBoundingClientRect();
    if (
      clientX >= qRect.left - 6
      && clientX <= qRect.right + 6
      && clientY >= qRect.top - 6
      && clientY <= qRect.bottom + 6
    ) {
      return true;
    }
  }
  const spriteRect = sprite.getBoundingClientRect();
  const rect = spriteRect.width > 0 && spriteRect.height > 0 ? spriteRect : container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return true;
  const nx = (clientX - rect.left) / rect.width;
  const ny = (clientY - rect.top) / rect.height;
  const mask = currentSkinId === 'custom'
    ? (customMasks.get(currentFrameName) ?? customFallbackMask ?? frameMasks.get(currentFrameName))
    : frameMasks.get(currentFrameName);
  if (!mask) return true;
  return isOpaqueAtNormalized(mask, ALPHA_MASK_SIZE, nx, ny, 2, 16);
}

container.addEventListener('mousemove', (event) => {
  lastPointerClient = { x: event.clientX, y: event.clientY };
  if (forceClickThrough || isDragging || activePointerId !== undefined) return;
  const opaque = evaluateHitTest(event.clientX, event.clientY);
  if (opaque) scheduleQuickActionsShow();
  else scheduleQuickActionsHide();
  if (!smartClickThrough || hitTestPending) return;
  hitTestPending = true;
  requestAnimationFrame(() => {
    hitTestPending = false;
    if (forceClickThrough || !smartClickThrough || isDragging || activePointerId !== undefined) return;
    const hitOpaque = evaluateHitTest(lastPointerClient.x, lastPointerClient.y);
    applyIgnoreMouse(!hitOpaque);
    if (hitOpaque) scheduleQuickActionsShow();
    else scheduleQuickActionsHide();
  });
});

container.addEventListener('pointerleave', () => {
  scheduleQuickActionsHide();
  if (!isDragging && activePointerId === undefined && smartClickThrough && !forceClickThrough) {
    applyIgnoreMouse(false);
  }
});

container.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || activePointerId !== undefined) return;
  applyIgnoreMouse(false);
  activePointerId = event.pointerId;
  pointerStart = { x: event.clientX, y: event.clientY };
  lastHorizontalScreenX = event.screenX;
  dragWalkState = undefined;
  container.setPointerCapture(event.pointerId);
});

container.addEventListener('pointermove', (event) => {
  if (event.pointerId !== activePointerId) return;
  if (!isDragging && exceedsDragThreshold(pointerStart, { x: event.clientX, y: event.clientY })) {
    acceptInteractionReply = false;
    isDragging = true;
    hideQuickActionsImmediately();
    dragBegin = window.petAPI?.window.beginDrag() ?? Promise.resolve();
  }
  if (!isDragging) return;
  // The window moves during a drag, so clientX is relative to a moving origin.
  // Screen coordinates keep the facing direction stable for diagonal movement.
  const horizontalDelta = event.screenX - lastHorizontalScreenX;
  if (Math.abs(horizontalDelta) >= 2) {
    lastHorizontalScreenX = event.screenX;
    const nextWalkState = horizontalDelta < 0 ? 'walk-left' : 'walk-right';
    if (dragWalkState !== nextWalkState) {
      dragWalkState = nextWalkState;
      setState(nextWalkState, 60 * 60 * 1000, true);
    }
    if (dragIdleTimer) clearTimeout(dragIdleTimer);
    dragIdleTimer = setTimeout(() => {
      dragIdleTimer = undefined;
      if (isDragging && dragWalkState) {
        dragWalkState = undefined;
        setState('idle', undefined, true);
      }
    }, 250);
  }
  if (dragUpdatePending) return;
  dragUpdatePending = true;
  requestAnimationFrame(() => {
    void (dragBegin ?? Promise.resolve())
      .then(() => window.petAPI?.window.updateDrag())
      .catch(() => {})
      .finally(() => { dragUpdatePending = false; });
  });
});

function finishPointer(event: PointerEvent): void {
  if (event.pointerId !== activePointerId) return;
  if (container.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId);
  activePointerId = undefined;
  const dragged = isDragging;
  isDragging = false;
  dragUpdatePending = false;
  if (dragIdleTimer) clearTimeout(dragIdleTimer);
  dragIdleTimer = undefined;
  if (dragged) {
    lastDragAt = performance.now();
    suppressNextClick = true;
    if (dragWalkState) setState('idle', undefined, true);
    void (dragBegin ?? Promise.resolve())
      .then(() => window.petAPI?.window.endDrag())
      .catch(() => {});
  }
  dragWalkState = undefined;
  dragBegin = undefined;
}

container.addEventListener('pointerup', finishPointer);
container.addEventListener('pointercancel', finishPointer);

container.addEventListener('dragover', (event) => {
  event.preventDefault();
});

container.addEventListener('drop', (event) => {
  event.preventDefault();
  acceptInteractionReply = false;
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const paths: string[] = [];
  for (const file of Array.from(files)) {
    const filePath = window.petAPI?.files.getPathForFile(file);
    if (filePath) paths.push(filePath);
  }
  if (paths.length === 0) return;
  void window.petAPI?.files.put(paths).then((result) => {
    if (!result) return;
    if (result.copied.length) showFeedback(`收好了 ${result.copied.length} 个文件`);
    else showFeedback('没有收下文件');
  }).catch(() => {
    showFeedback('口袋没收下');
  });
});

function playBeep(kind: string): void {
  const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  const freq = kind === 'eat' ? 523 : kind === 'pet' ? 880 : 698;
  osc.frequency.value = freq;
  osc.type = kind === 'notify' ? 'triangle' : 'sine';
  gain.gain.setValueAtTime(0.08, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
  osc.start();
  osc.stop(ctx.currentTime + 0.2);
  osc.onended = () => void ctx.close();
}

const soundMap = new Map<string, string>();
try {
  const soundContext = require.context('../../assets/sounds', true, /\.wav$/i);
  for (const key of soundContext.keys()) {
    soundMap.set(key.replace(/^\.\//, '').replace(/\.wav$/i, ''), soundContext(key));
  }
} catch { /* 音效文件缺失时回退到蜂鸣声 */ }

function playSoundEffect(kind: string): void {
  const url = soundMap.get(kind);
  if (!url) { playBeep(kind); return; }
  try {
    const audio = new Audio(url);
    audio.volume = 0.7;
    void audio.play().catch(() => playBeep(kind));
  } catch { playBeep(kind); }
}

window.petAPI?.events.onPlaySound((kind: string) => {
  playSoundEffect(kind);
});

container.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.petAPI?.window.showContextMenu().catch(() => {});
});

// 监听状态活动
window.petAPI?.events.onStateActivity((activity: StateActivity) => {
  if (activity.kind === 'interaction-reply' && !acceptInteractionReply) return;
  if (activity.kind === 'interaction') acceptInteractionReply = true;
  else if (activity.stateId && activity.kind !== 'move') acceptInteractionReply = false;
  if (activity.stateId && !isDragging) {
    // Main owns autonomous movement: its start/stop must also own the pose,
    // including when an earlier high-priority activity is still playing.
    const force = activity.kind === 'interaction' || activity.kind === 'notify' || activity.kind === 'move';
    setState(activity.stateId, activity.durationMs, force);
    scheduleIdleEvents();
    if (activity.stateId === 'pet') spawnPetParticles(fxLayer, 'hearts', 3);
    else if (activity.stateId === 'eat') spawnPetParticles(fxLayer, 'snack', 3);
    else if (activity.stateId === 'happy' || activity.stateId === 'notify') spawnPetParticles(fxLayer, 'sparkles', 2);
  }
  if (activity.feedback) {
    showFeedback(activity.feedback);
  }
});

// 初始化
async function init(): Promise<void> {
  try {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = ALPHA_MASK_SIZE;
    maskCanvas.height = ALPHA_MASK_SIZE;
    const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });

    // 所有运行素材必须真实解码成功后才能报告 ready。
    const loadedAssets = await Promise.all(expectedAssetNames.map((name) => new Promise<HTMLImageElement>((resolve, reject) => {
      const url = assetMap.get(name);
      if (!url) {
        reject(new Error(`Missing runtime asset: ${name}`));
        return;
      }
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth <= 0 || image.naturalHeight <= 0) reject(new Error(`Runtime asset has invalid dimensions: ${name}`));
        else {
          if (maskCtx) {
            maskCtx.clearRect(0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE);
            maskCtx.drawImage(image, 0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE);
            const pixels = maskCtx.getImageData(0, 0, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE).data;
            frameMasks.set(name, buildAlphaMaskFromRgba(pixels, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE, ALPHA_MASK_SIZE));
          }
          resolve(image);
        }
      };
      image.onerror = () => reject(new Error(`Runtime asset failed to decode: ${name}`));
      image.src = url;
    })));
    const reference = loadedAssets[0];
    if (!reference) throw new Error('No runtime assets were loaded');
    const invalidSize = loadedAssets.find((image) => image.naturalWidth !== reference.naturalWidth || image.naturalHeight !== reference.naturalHeight);
    if (invalidSize) throw new Error('Runtime assets do not share one decoded frame size');

    // 素材确认可用后再启动 idle 和动画循环。
    setState('idle');
    scheduleIdleEvents();
    animationFrame = requestAnimationFrame(animate);

    // 报告就绪
    await window.petAPI?.runtime.ready({
      status: 'ready',
      stateId: 'idle',
      frame: petSpec.states.find((s) => s.id === 'idle')?.frames[0] ?? '',
      assetCount: loadedAssets.length,
      expectedAssetCount: expectedAssetNames.length,
      naturalWidth: reference.naturalWidth,
      naturalHeight: reference.naturalHeight,
      petVisible: true,
      ipcReady: true,
    });
  } catch (error) {
    window.petAPI?.runtime.fail({
      message: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
  }
}

init();

window.addEventListener('beforeunload', () => {
  if (dragIdleTimer) clearTimeout(dragIdleTimer);
  if (feedbackTimer) clearTimeout(feedbackTimer);
  if (idleTimer) clearTimeout(idleTimer);
  if (blinkTimer) clearTimeout(blinkTimer);
  if (quickShowTimer) clearTimeout(quickShowTimer);
  if (quickHideTimer) clearTimeout(quickHideTimer);
  if (sleepFxTimer) clearInterval(sleepFxTimer);
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
});
