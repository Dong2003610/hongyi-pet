export type PetFxKind = 'hearts' | 'snack' | 'sparkles' | 'sleep-z';

const FX_SYMBOLS: Record<PetFxKind, string[]> = {
  hearts: ['💗', '💕', '❤️'],
  snack: ['🍪', '🍓', '✨'],
  sparkles: ['✨', '🌟', '💫'],
  'sleep-z': ['Z', 'z'],
};

const MAX_ACTIVE_PARTICLES = 8;

export function spawnPetParticles(layer: HTMLElement | null, kind: PetFxKind, count = 3): void {
  if (!layer) return;
  const symbols = FX_SYMBOLS[kind];
  const existing = layer.querySelectorAll('.pet-particle');
  if (existing.length >= MAX_ACTIVE_PARTICLES) {
    const overflow = existing.length - MAX_ACTIVE_PARTICLES + count;
    for (let i = 0; i < overflow && i < existing.length; i += 1) {
      existing[i]?.remove();
    }
  }

  for (let i = 0; i < count; i += 1) {
    const el = document.createElement('span');
    el.className = kind === 'sleep-z' ? 'pet-particle sleep-z' : 'pet-particle';
    el.textContent = symbols[i % symbols.length] ?? '✨';
    const left = 26 + Math.random() * 48;
    const top = kind === 'sleep-z' ? 16 + Math.random() * 14 : 24 + Math.random() * 28;
    const driftX = (Math.random() - 0.5) * 28;
    el.style.left = `${left.toFixed(1)}%`;
    el.style.top = `${top.toFixed(1)}%`;
    el.style.setProperty('--fx-drift', `${driftX.toFixed(1)}px`);
    el.style.animationDelay = `${i * 95}ms`;
    const cleanup = () => el.remove();
    el.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, 1600);
    layer.append(el);
  }
}
