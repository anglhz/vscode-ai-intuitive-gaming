(() => {
  const hero = document.querySelector('.hero');
  const image = hero?.querySelector('.hero-image');
  const toggle = hero?.querySelector('.hero-motion-toggle');
  if (!hero || !image || !toggle) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  let paused = false;
  let visible = false;
  let frame = 0;
  let previousTime = 0;
  let elapsed = 0;
  let targetX = 0;
  let targetY = 0;
  let x = 0;
  let y = 0;

  function canAnimate() {
    return visible && !document.hidden && !paused && !reducedMotion.matches;
  }
  function neutral() {
    x = y = targetX = targetY = 0;
    image.style.removeProperty('transform');
  }
  function animate(time) {
    frame = 0;
    if (!canAnimate()) return;
    const delta = previousTime ? Math.min(time - previousTime, 50) : 16;
    previousTime = time;
    elapsed += delta;
    const ease = 1 - Math.exp(-delta / 180);
    x += (targetX - x) * ease;
    y += (targetY - y) * ease;
    const phase = elapsed / 1000;
    const driftX = Math.sin(phase * 0.25);
    const driftY = Math.cos(phase * 0.19);
    const strength = finePointer.matches ? 1 : 0.55;
    const moveX = (x * 14 + driftX * 7) * strength;
    const moveY = (y * 10 + driftY * 5) * strength;
    const rotateX = (-y * 1.8 + driftY * 0.45) * strength;
    const rotateY = (x * 2.3 + driftX * 0.65) * strength;
    const zoom = 1.09 + Math.sin(phase * 0.15) * 0.008;
    image.style.transform = `perspective(1200px) translate3d(${moveX.toFixed(2)}px, ${moveY.toFixed(2)}px, 0) rotateX(${rotateX.toFixed(3)}deg) rotateY(${rotateY.toFixed(3)}deg) scale(${zoom.toFixed(4)})`;
    frame = requestAnimationFrame(animate);
  }
  function sync() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    previousTime = 0;
    toggle.hidden = reducedMotion.matches;
    toggle.textContent = paused ? 'Resume motion' : 'Pause motion';
    toggle.setAttribute('aria-pressed', String(paused));
    hero.classList.toggle('motion-running', canAnimate());
    if (reducedMotion.matches) neutral();
    if (canAnimate()) frame = requestAnimationFrame(animate);
  }
  hero.addEventListener('pointermove', event => {
    if (!finePointer.matches || event.pointerType === 'touch' || !canAnimate()) return;
    const bounds = hero.getBoundingClientRect();
    targetX = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / bounds.width * 2 - 1));
    targetY = Math.max(-1, Math.min(1, (event.clientY - bounds.top) / bounds.height * 2 - 1));
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { targetX = targetY = 0; });
  toggle.addEventListener('click', () => { paused = !paused; sync(); });
  reducedMotion.addEventListener('change', sync);
  finePointer.addEventListener('change', () => { targetX = targetY = 0; });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => { visible = false; sync(); });
  window.addEventListener('pageshow', () => {
    const bounds = hero.getBoundingClientRect();
    visible = bounds.bottom > 0 && bounds.top < window.innerHeight;
    sync();
  });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      sync();
    }, { threshold: 0 });
    observer.observe(hero);
  } else {
    visible = true;
  }
  sync();
})();
