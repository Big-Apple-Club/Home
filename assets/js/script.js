/* One light for the whole page. Every visible change comes from its position. */
(() => {
  const root = document.documentElement;

  // Reaching for a contact link turns the house lights on. Works without motion too.
  document.querySelectorAll('[data-house]').forEach((link) => {
    const on = () => root.classList.add('house');
    const off = () => root.classList.remove('house');
    link.addEventListener('pointerenter', on);
    link.addEventListener('pointerleave', off);
    link.addEventListener('pointercancel', off);
    link.addEventListener('focus', () => link.matches(':focus-visible') && on());
    link.addEventListener('blur', off);
  });

  // Holding the number until all three apples are lit offers the contact card.
  const HOLD = 750;
  const contact = document.querySelector('[data-contact]');
  if (contact) {
    const claim = document.querySelector('.claim');
    const words = claim.textContent;
    let timer = 0;
    let armed = false;
    let spent = false; // swallow the click that follows a hold, or the phone would dial
    let from = null;

    const reset = () => {
      clearTimeout(timer);
      armed = false;
      from = null;
      claim.textContent = words;
    };
    contact.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      reset();
      spent = false;
      from = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
      timer = setTimeout(() => {
        armed = true;
        spent = true;
        claim.textContent = 'Let go to save the contact.';
        if (navigator.vibrate) navigator.vibrate(12);
      }, HOLD);
    });
    contact.addEventListener('pointermove', (e) => {
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 14) reset();
    });
    contact.addEventListener('pointerup', () => {
      const save = armed;
      reset();
      if (save) location.href = contact.dataset.contact;
    });
    contact.addEventListener('pointercancel', reset);
    contact.addEventListener('pointerleave', reset);
    contact.addEventListener('contextmenu', (e) => { if (from && from.touch) e.preventDefault(); });
    contact.addEventListener('click', (e) => {
      if (spent) e.preventDefault();
      spent = false;
    });
  }

  if (!root.classList.contains('live')) return;
  if (!window.gsap) { root.classList.remove('live', 'intro'); return; }

  // Manhattan's grid is turned 29 degrees from north. So is this light.
  const GRID = (29 * Math.PI) / 180;
  const DIR = { x: Math.cos(GRID), y: Math.sin(GRID) };
  const CRUISE = 0.21; // speed of the light at rest, in screen widths per second

  // The sky over Frankfurt sets the tone of the light. The room itself stays black.
  const FRANKFURT = { lat: 50.11, lon: 8.68 };
  const TONES = [ // sun height in degrees, colour of the light
    [-12, [214, 226, 255]], // night: cool, like a street lamp on chrome
    [-5, [226, 224, 246]],
    [1, [255, 220, 184]], //   sunrise and sunset: a trace of warmth
    [9, [255, 238, 218]],
    [22, [238, 239, 240]], //  day: neutral and a little quieter
  ];

  function sunHeight(now) {
    const rad = Math.PI / 180;
    const days = now / 864e5 - 10957.5; // since noon, 1 January 2000 UTC
    const anomaly = (357.529 + 0.98560028 * days) * rad;
    const path = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
    const tilt = 23.439 * rad;
    const declination = Math.asin(Math.sin(tilt) * Math.sin(path));
    const ascension = Math.atan2(Math.cos(tilt) * Math.sin(path), Math.cos(path));
    const sidereal = (280.46062 + 360.98564737 * days + FRANKFURT.lon) * rad;
    const lat = FRANKFURT.lat * rad;
    return Math.asin(Math.sin(lat) * Math.sin(declination)
      + Math.cos(lat) * Math.cos(declination) * Math.cos(sidereal - ascension)) / rad;
  }

  const light = [1, 1, 1]; // the same tone for the solid logo, 0 to 1
  function tone() {
    const height = sunHeight(Date.now());
    let i = TONES.findIndex(([h]) => height < h);
    if (i === -1) i = TONES.length;
    const [h0, a] = TONES[Math.max(i - 1, 0)];
    const [h1, b] = TONES[Math.min(i, TONES.length - 1)];
    const t = h1 === h0 ? 0 : (height - h0) / (h1 - h0);
    const rgb = a.map((v, c) => Math.round(v + (b[c] - v) * t));
    root.style.setProperty('--light', `rgb(${rgb.join(' ')})`);
    rgb.forEach((v, c) => { light[c] = v / 255; });
  }
  tone();
  setInterval(tone, 60000);

  const logo = document.querySelector('.logo');
  const mark = logo.closest('.mark') || logo;
  const apples = document.querySelector('.apples');
  const beam = { at: 0.18, speed: CRUISE }; // position in screen widths
  const lamp = { x: innerWidth / 2, y: innerHeight * 0.3 };
  const pointer = { x: 0, y: 0, active: false };
  const tilt = { x: 0, y: 0, restX: 0, restY: 0, active: false };
  let stale = true;

  // Dispersion: how far the colours leave the silver line, in screen pixels.
  const SPLIT = { rest: 1.6, max: 2.4 };
  const prism = [...document.querySelectorAll('[data-split]')].map((el) => ({ el, k: +el.dataset.split }));
  const split = { x: DIR.x, y: DIR.y };
  const speed = { x: 0, y: 0 };
  const solid = { logo: null, on: false, shown: false, stale: true, age: 0, house: 0 };

  const surfaces = [logo, apples].map((svg) => ({
    svg,
    box: svg.viewBox.baseVal,
    beam: svg.querySelector('[data-beam]'),
    lamp: svg.querySelector('[data-lamp]'),
    rect: null,
  }));

  const set = (el, attrs) => { for (const k in attrs) el.setAttribute(k, attrs[k].toFixed(1)); };

  function paint() {
    const vw = innerWidth;
    const vh = innerHeight;
    // Bands are spaced so that one is always on, or just entering, the logo.
    const period = Math.max(vw * 0.62, 330);
    const step = period / DIR.x / vw;
    const half = period / 2;
    const radius = Math.max(260, Math.min(vw, vh) * 0.62);
    const bx = ((beam.at + tilt.x * 0.3) % step) * vw;
    const by = vh * 0.4;

    surfaces.forEach((s) => {
      if (stale || !s.rect) {
        s.rect = s.svg.getBoundingClientRect();
        solid.stale = true;
      }
      const k = s.box.width / s.rect.width;
      const px = (x) => (x - s.rect.left) * k + s.box.x;
      const py = (y) => (y - s.rect.top) * k + s.box.y;
      if (s.svg === logo && solid.on) { // the solid logo takes over, same light
        solid.beam = [px(bx), py(by), period * k];
        solid.lamp = [px(lamp.x), py(lamp.y), radius * k];
        if (solid.shown) return;
      }
      set(s.beam, {
        x1: px(bx - DIR.x * half), y1: py(by - DIR.y * half),
        x2: px(bx + DIR.x * half), y2: py(by + DIR.y * half),
      });
      set(s.lamp, { cx: px(lamp.x), cy: py(lamp.y), r: radius * k });
    });
    stale = false;
    disperse();
  }

  // The split points away from the light and widens while the light moves.
  function disperse() {
    const { rect, box } = surfaces[0];
    const x = (rect.left + rect.width / 2 - lamp.x) / rect.width + DIR.x * 0.5 + speed.x;
    const y = (rect.top + rect.height / 2 - lamp.y) / rect.width + DIR.y * 0.5 + speed.y;
    const length = Math.hypot(x, y) || 1;
    const reach = gsap.utils.clamp(SPLIT.rest, SPLIT.max, length * 1.3) / length;
    split.x += (x * reach - split.x) * 0.12;
    split.y += (y * reach - split.y) * 0.12;
    // Thin lines get a thinner fringe, otherwise phones turn neon.
    const k = box.width / rect.width;
    const unit = k * Math.min(1, 11 / k / 4.4);
    if (solid.on) solid.split = { x: split.x * unit, y: split.y * unit };
    if (solid.shown) return;
    prism.forEach((p) => {
      p.el.setAttribute('transform', `translate(${(split.x * p.k * unit).toFixed(2)} ${(split.y * p.k * unit).toFixed(2)})`);
    });
  }

  // Created on first use, so the setters never compete with the intro for x and y.
  let drift = null;
  function lean(dx, dy) {
    drift ||= [mark, apples].map((el) => ({
      x: gsap.quickTo(el, 'x', { duration: 1.6, ease: 'power3.out' }),
      y: gsap.quickTo(el, 'y', { duration: 1.6, ease: 'power3.out' }),
    }));
    drift[0].x(dx * 14);
    drift[0].y(dy * 10);
    drift[1].x(dx * -10);
  }

  let introRunning = root.classList.contains('intro');

  /* The solid logo. The SVG is there first and draws the intro. Once the graphics chip is ready,
     the same logo takes over as a solid, seen from the front, and only then starts to float.
     Without WebGL, or if anything fails, the SVG simply stays. */
  const FLOAT = { yaw: 14, pitch: 4, loop: 10, handYaw: 13, handPitch: 7 }; // degrees and seconds
  const hand = { x: 0, y: 0 };

  function loadSolid() {
    if (mark === logo || !window.WebGL2RenderingContext || matchMedia('(forced-colors: active)').matches) return;
    const script = document.createElement('script');
    script.src = '/assets/js/logo3d.js';
    script.onload = () => {
      try {
        const shape = [...logo.querySelectorAll('#mark path')].map((p) => p.getAttribute('d'));
        solid.logo = window.solidLogo(shape, logo.viewBox.baseVal);
      } catch (e) { solid.logo = null; }
      if (!solid.logo) return;
      const { canvas } = solid.logo;
      canvas.className = 'solid';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.addEventListener('webglcontextlost', dropSolid);
      gsap.ticker.add(awaitSolid);
    };
    document.head.append(script);
  }

  function awaitSolid() {
    if (introRunning) return;
    try {
      if (!solid.logo.ready()) return;
    } catch (e) { dropSolid(); return; }
    gsap.ticker.remove(awaitSolid);
    solid.on = true;
    solid.stale = true;
  }

  function dropSolid() {
    gsap.ticker.remove(awaitSolid);
    if (solid.logo) solid.logo.canvas.remove();
    Object.assign(solid, { on: false, shown: false, logo: null });
    root.classList.remove('floating');
    stale = true;
  }

  function float(seconds) {
    if (solid.shown) solid.age += seconds;
    const awake = gsap.parseEase('sine.inOut')(gsap.utils.clamp(0, 1, solid.age / 2.4));
    const turn = (2 * Math.PI * solid.age) / FLOAT.loop;
    const ease = 1 - Math.exp(-seconds * 3.2);
    hand.x += ((pointer.active ? (pointer.x / innerWidth) * 2 - 1 : tilt.x) - hand.x) * ease;
    hand.y += ((pointer.active ? (pointer.y / innerHeight) * 2 - 1 : tilt.y) - hand.y) * ease;
    const lit = root.classList.contains('house') ? 1 : 0;
    solid.house += (lit - solid.house) * (1 - Math.exp(-seconds * (lit ? 9 : 4.5)));
    try {
      if (solid.stale) {
        const { rect } = surfaces[0];
        solid.logo.fit(rect.left, rect.top, rect.width);
        solid.stale = false;
      }
      solid.logo.draw({
        yaw: awake * (FLOAT.yaw * Math.sin(turn) + FLOAT.handYaw * hand.x) * Math.PI / 180,
        pitch: awake * (FLOAT.pitch * Math.sin(2 * turn) + FLOAT.handPitch * hand.y) * Math.PI / 180,
        beam: solid.beam, lamp: solid.lamp, split: solid.split, dir: DIR, tone: light, house: solid.house,
      });
    } catch (e) { dropSolid(); return; }
    if (solid.shown) return;
    // Both logos match, so they trade places within one frame. A crossfade would double the light.
    mark.append(solid.logo.canvas);
    solid.shown = true;
    root.classList.add('floating');
  }

  function tick(time, delta) {
    if (document.hidden) return; // nobody watching, nothing to light
    // At rest the lamp wanders. A tilted phone moves it like foil under a street lamp.
    const roam = tilt.active ? 0.5 : 1;
    const tx = pointer.active ? pointer.x
      : innerWidth * (0.5 + 0.34 * roam * Math.sin(time * 0.42) + tilt.x * 0.55);
    const ty = pointer.active ? pointer.y
      : innerHeight * (0.36 + 0.18 * roam * Math.sin(time * 0.31 + 1) + tilt.y * 0.4);
    const ease = 1 - Math.exp(-delta / (pointer.active || tilt.active ? 180 : 700));
    const dx = (tx - lamp.x) * ease;
    const dy = (ty - lamp.y) * ease;
    lamp.x += dx;
    lamp.y += dy;
    speed.x = -dx / Math.max(delta, 1) * 1.2;
    speed.y = -dy / Math.max(delta, 1) * 1.2;

    beam.at += (delta / 1000) * beam.speed;
    if (introRunning) stale = true;
    paint();
    if (solid.on) float(delta / 1000);
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    if (introRunning) return;
    lean(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5);
  }, { passive: true });

  root.addEventListener('pointerleave', () => {
    pointer.active = false;
    if (!introRunning) lean(0, 0);
  });

  // Tilt. The way the phone is being held counts as level, and slowly becomes it.
  function onTilt(e) {
    if (e.gamma === null || e.beta === null) return;
    const turn = ((screen.orientation && screen.orientation.angle) || 0) * Math.PI / 180;
    const gx = e.gamma * Math.cos(turn) + e.beta * Math.sin(turn);
    const gy = e.beta * Math.cos(turn) - e.gamma * Math.sin(turn);
    // Past vertical the sensor flips its axes: start over instead of jumping.
    if (!tilt.active || Math.abs(gx - tilt.restX) > 60 || Math.abs(gy - tilt.restY) > 60) {
      tilt.restX = gx;
      tilt.restY = gy;
      tilt.active = true;
    }
    tilt.restX += (gx - tilt.restX) * 0.004;
    tilt.restY += (gy - tilt.restY) * 0.004;
    const within = gsap.utils.clamp(-1, 1);
    tilt.x += (within((gx - tilt.restX) / 24) - tilt.x) * 0.14;
    tilt.y += (within((gy - tilt.restY) / 24) - tilt.y) * 0.14;
    if (!introRunning) lean(tilt.x * 0.5, tilt.y * 0.5);
  }

  if (matchMedia('(pointer: coarse)').matches && window.DeviceOrientationEvent) {
    const listen = () => {
      removeEventListener('deviceorientation', onTilt);
      addEventListener('deviceorientation', onTilt);
    };
    listen();
    // iPhone stays silent until it gets a yes, and only a tap may ask. Never on a link.
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const ask = (e) => {
        if (e.target.closest('a')) return;
        document.removeEventListener('click', ask);
        if (tilt.active) return;
        DeviceOrientationEvent.requestPermission()
          .then((answer) => { if (answer === 'granted') listen(); })
          .catch(() => {});
      };
      document.addEventListener('click', ask);
    }
  }

  addEventListener('resize', () => { stale = true; });
  addEventListener('scroll', () => { stale = true; }, { passive: true });

  function playIntro() {
    const back = [document.querySelector('.back'), document.querySelector('.orchard')];
    const box = logo.getBoundingClientRect();
    // Front of the card: logo centred, 77 percent wide, exactly as printed.
    const scale = Math.min(innerWidth * 0.77, innerHeight * 1.5) / box.width;
    const y = innerHeight / 2 - (box.top + box.height / 2);
    // The light enters fast and settles into its cruise, without ever stopping.
    beam.at = -0.35;
    beam.speed = 1.15;

    // The script is here, so the CSS failsafe can rest. In a background tab it would fire too early.
    gsap.set([logo, ...back], { animation: 'none' });

    const done = () => {
      introRunning = false;
      root.classList.remove('intro');
      gsap.set(logo, { clearProps: '--draw,--on,animation' });
      gsap.set(back, { clearProps: '--uncover,animation' });
      stale = true;
      ['pointerdown', 'keydown'].forEach((t) => removeEventListener(t, skip));
    };

    const tl = gsap.timeline({ onComplete: done })
      .set(logo, { scale, y, transformOrigin: '50% 50%', '--on': 1, '--draw': 1 })
      .set(back, { '--uncover': '100%' })
      .to(logo, { '--draw': 0, duration: 0.95, ease: 'power2.inOut' }, 0)
      .to(beam, { speed: CRUISE, duration: 1.6, ease: 'power2.inOut' }, 0.4)
      .to(logo, { scale: 1, y: 0, duration: 0.95, ease: 'power3.inOut' }, 0.85)
      .to(back, { '--uncover': '0%', duration: 0.95, ease: 'power1.inOut' }, 1.05);

    const skip = () => tl.timeScale(8);
    addEventListener('pointerdown', skip);
    addEventListener('keydown', skip);
  }

  gsap.ticker.add(tick);
  if (introRunning) playIntro();
  // The page comes first.
  if (document.readyState === 'complete') loadSolid();
  else addEventListener('load', loadSolid);
})();
