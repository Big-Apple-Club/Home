/* The logo as a solid: the printed outline, folded from a thin silver band. Plain WebGL2.
   Seen from the front it matches the SVG line for line, so the two can trade places unseen.
   All positions are in the units of the SVG's viewBox. The light itself comes from script.js. */
window.solidLogo = (paths, box) => {
  const DEPTH = 170;
  const HALF_LINE = 5.5;
  const CURVE_STEPS = 28;
  const MAX_PIXELS = 1.6e6;
  const ROOM = { x: 160, y: 125 }; // space around the logo, so no pose is ever cut off
  const center = { x: 999, y: 404 };

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;

  /* ---------- Outline to solid ---------- */

  function outline(d) {
    const pts = [];
    let x = 0, y = 0;
    const add = (px, py) => {
      if (!pts.length || Math.hypot(px - x, py - y) > 1e-6) pts.push([px, py]);
      x = px; y = py;
    };
    for (const [, cmd, args] of d.matchAll(/([MHVLCQZ])([^MHVLCQZ]*)/g)) {
      const n = (args.match(/-?[\d.]+/g) || []).map(Number);
      if (cmd === 'M' || cmd === 'L') add(n[0], n[1]);
      if (cmd === 'H') add(n[0], y);
      if (cmd === 'V') add(x, n[0]);
      if (cmd === 'C' || cmd === 'Q') {
        const p = [[x, y]];
        for (let i = 0; i < n.length; i += 2) p.push([n[i], n[i + 1]]);
        for (let i = 1; i <= CURVE_STEPS; i++) {
          const t = i / CURVE_STEPS;
          let q = p; // de Casteljau, for both degrees
          while (q.length > 1) q = q.slice(1).map((b, k) => [q[k][0] + (b[0] - q[k][0]) * t, q[k][1] + (b[1] - q[k][1]) * t]);
          add(q[0][0], q[0][1]);
        }
      }
    }
    const last = pts[pts.length - 1];
    if (Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) < 1e-6) pts.pop();
    return pts;
  }

  // Vertex: x, y, side (1 front, -1 back), normal x, normal y, is face. Overlaps are left to the depth buffer.
  function mesh() {
    const v = [];
    const quad = (a, b, c, d) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
    paths.map(outline).forEach((pts) => {
      const n = pts.length;
      const normal = pts.map((p, i) => {
        const q = pts[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
      });
      // Points on a curve share one normal. Corners get a round join, like the SVG stroke.
      const joint = pts.map((_, i) => {
        const a = normal[(i + n - 1) % n], b = normal[i];
        const dot = a[0] * b[0] + a[1] * b[1];
        if (dot < 0.97) return null;
        const m = [a[0] + b[0], a[1] + b[1]], l = Math.hypot(m[0], m[1]);
        return { n: [m[0] / l, m[1] / l], k: 1 / Math.sqrt((1 + dot) / 2) };
      });
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % n], flat = { n: normal[i], k: 1 };
        const jp = joint[i] || flat, jq = joint[(i + 1) % n] || flat;
        const at = (o, j, s) => [o[0] + j.n[0] * j.k * HALF_LINE * s, o[1] + j.n[1] * j.k * HALF_LINE * s];
        const [pa, pb, qa, qb] = [at(p, jp, 1), at(p, jp, -1), at(q, jq, 1), at(q, jq, -1)];
        for (const z of [1, -1]) {
          const face = (o) => [o[0], o[1], z, 0, 0, 1];
          quad(face(pa), face(qa), face(qb), face(pb));
        }
        for (const [s, a, b] of [[1, pa, qa], [-1, pb, qb]]) {
          const wall = (o, j, z) => [o[0], o[1], z, j.n[0] * s, j.n[1] * s, 0];
          quad(wall(a, jp, 1), wall(b, jq, 1), wall(b, jq, -1), wall(a, jp, -1));
        }
        if (joint[i]) return;
        const N = 24;
        for (let k = 0; k < N; k++) {
          const c = [k, k + 1].map((e) => [Math.cos((e / N) * 2 * Math.PI), Math.sin((e / N) * 2 * Math.PI)]);
          const o = c.map((e) => [p[0] + e[0] * HALF_LINE, p[1] + e[1] * HALF_LINE]);
          for (const z of [1, -1]) for (const e of [p, o[0], o[1]]) v.push(e[0], e[1], z, 0, 0, 1);
          const wall = (e, z) => [o[e][0], o[e][1], z, c[e][0], c[e][1], 0];
          quad(wall(0, 1), wall(1, 1), wall(1, -1), wall(0, -1));
        }
      });
    });
    return new Float32Array(v);
  }

  /* ---------- Shaders ---------- */

  const BODY_VERTEX = `#version 300 es
  layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal;
  uniform vec2 uTurn, uCenter; uniform vec4 uView; uniform float uDepth, uPerspective;
  out vec3 vNormal; out vec2 vAt; out float vSide, vFace, vZ, vSeen;
  vec3 turn(vec3 p) {
    float c = cos(uTurn.x), s = sin(uTurn.x), d = cos(uTurn.y), e = sin(uTurn.y);
    p = vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
    return vec3(p.x, d * p.y - e * p.z, e * p.y + d * p.z);
  }
  void main() {
    vec3 p = turn(vec3(aPos.xy - uCenter, aPos.z * uDepth * .5));
    vNormal = turn(vec3(aNormal.xy, aNormal.z * aPos.z));
    vSeen = vNormal.z - dot(vNormal, p) * uPerspective; // above 0 when this surface faces the viewer
    float w = 1. - p.z * uPerspective; // no perspective from the front: a true print of the card
    vAt = uCenter + p.xy / w;
    vSide = aPos.z; vFace = aNormal.z; vZ = p.z;
    vec2 q = (vAt - uView.xy) / uView.zw * 2. - 1.;
    gl_Position = vec4(q.x * w, -q.y * w, -p.z / 2000. * w, w);
  }`;

  // The same band and lamp that light the apples, with the same falloff as their SVG gradients.
  const BODY_FRAGMENT = `#version 300 es
  precision highp float;
  in vec3 vNormal; in vec2 vAt; in float vSide, vFace, vZ, vSeen;
  uniform vec2 uDir; uniform vec3 uBeam, uLamp, uTone; uniform float uDepth, uHouse;
  layout(location=0) out vec4 oColor; layout(location=1) out vec4 oGlass;
  const vec3 SHADE = vec3(125., 125., 132.) / 255.;
  void main() {
    // The band falls through the room: what comes closer meets it earlier.
    float away = (dot(uBeam.xy - vAt, uDir) - (vZ - uDepth * .5) * .35) / uBeam.z;
    away -= floor(away + .5);
    float beam = max(0., 1. - abs(away) / .3);
    float r = distance(vAt, uLamp.xy) / uLamp.z;
    float lamp = r < .35 ? mix(1., .62, r / .35) : max(0., .62 * (1. - r) / .65);
    float tint = r < .4 ? mix(1., .85, r / .4) : max(0., .85 * (1. - r) / .6);
    float lit = 1. - (1. - beam) * (1. - lamp);
    vec3 base = mix(SHADE, uTone, uHouse);
    vec3 color; float glass, cover;
    if (vFace > .5) {
      color = mix(base, uTone, lit);
      glass = 1. - (1. - beam) * (1. - tint);
      cover = 1.;
    } else {
      // The sides mirror the light. Deeper in, they fall back into the dark.
      vec3 n = normalize(vNormal);
      if (vSeen < .001) discard; // seen edge-on: nothing but noise along the outline
      vec2 mirror = 2. * n.z * n.xy;
      float b = (dot(mirror, uDir) - away * 2.1) / .42;
      vec2 l = (mirror - (uLamp.xy - vAt) / 900.) / .5;
      float gleam = exp(-b * b) * (1. - smoothstep(.32, .5, abs(away)));
      gleam = max(gleam, exp(-dot(l, l)) * lamp * .7) * smoothstep(0., .25, n.z);
      float deep = .5 - .5 * vSide;
      float px = fwidth(vSide) * .5 * uDepth;
      float edge = 1. - smoothstep(3.2 - px, 3.2 + px, (1. - abs(vSide)) * .5 * uDepth);
      vec3 side = SHADE * .1 + uTone * gleam * .4;
      vec3 rim = mix(base * .8, uTone, clamp(gleam * .55 + lit * .5, 0., 1.));
      color = mix(side, rim, edge * mix(1., .72, deep)) * mix(1., .25, deep);
      glass = edge * (gleam * .5 + lit * .35) * mix(1., .25, deep);
      // Seen almost edge-on a side is thinner than a pixel. It fades in instead of flickering.
      float facing = smoothstep(.001, .04, vSeen);
      color *= facing;
      glass *= facing;
      cover = 0.;
    }
    color *= mix(.42, 1., smoothstep(-900., 60., vZ));
    oColor = vec4(color, cover);
    // Red: how much glass light leaves here. Green: how much light the sides already give.
    oGlass = vec4(glass, cover > .5 ? 0. : max(color.r, max(color.g, color.b)), 0., 1.);
  }`;

  const GLASS_VERTEX = `#version 300 es
  out vec2 uv;
  void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

  // Cut glass: four colours leave the lit line, the silver stays on top.
  const GLASS_FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 uv; uniform sampler2D uColor, uGlass; uniform vec2 uSplit; out vec4 o;
  vec3 screen(vec3 a, vec3 b) { return a + b - a * b; }
  vec3 ghost(float k, vec3 c) { return c * texture(uGlass, uv - uSplit * k).r; }
  void main() {
    vec4 line = texture(uColor, uv);
    vec3 f = ghost(1., vec3(1., .2745, .2118));
    f = screen(f, ghost(-1., vec3(.4157, .3608, 1.)));
    f = screen(f, ghost(.5, vec3(1., .651, .251)));
    f = screen(f, ghost(-.5, vec3(.2471, .8157, 1.)));
    // The colours only fill what the line and the sides leave open, so no pixel outshines the line.
    vec3 c = line.rgb + f * max(0., 1. - line.a - texture(uGlass, uv).g);
    o = vec4(c, max(c.r, max(c.g, c.b)));
  }`;

  /* ---------- Setup, without holding up the page ---------- */

  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const build = (vertex, fragment) => {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].forEach(([type, source]) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    return p;
  };
  const programs = [build(BODY_VERTEX, BODY_FRAGMENT), build(GLASS_VERTEX, GLASS_FRAGMENT)];
  let body, glass, count, solid, bare;
  let targets = null;
  let view = null;

  const uniforms = (p) => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('logo3d: ' + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };

  // True once the graphics driver has finished. Costs nothing while it has not.
  function ready() {
    if (body) return true;
    if (parallel && !programs.every((p) => gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) return false;
    glass = uniforms(programs[1]);
    const data = mesh();
    count = data.length / 6;
    solid = gl.createVertexArray();
    bare = gl.createVertexArray();
    gl.bindVertexArray(solid);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [0, 12].forEach((offset, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, offset);
    });
    body = uniforms(programs[0]);
    return true;
  }

  function allocate(w, h) {
    if (targets) {
      targets.buffers.forEach((b) => gl.deleteRenderbuffer(b));
      targets.textures.forEach((t) => gl.deleteTexture(t));
      [targets.smooth, ...targets.flat].forEach((f) => gl.deleteFramebuffer(f));
    }
    canvas.width = w;
    canvas.height = h;
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const smooth = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
    const buffers = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.RGBA8, gl.COLOR_ATTACHMENT1], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([format, slot]) => {
      const b = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, b);
      return b;
    });
    const flat = [];
    const textures = [0, 1].map((i) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      flat[i] = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, flat[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return t;
    });
    targets = { smooth, flat, buffers, textures };
  }

  // Lays the canvas over the logo, snapped to whole device pixels so nothing blurs.
  // left, top: position of the logo's parent in the viewport.
  function fit(left, top, width) {
    const k = width / box.width; // CSS pixels per unit
    const dpr = window.devicePixelRatio || 1;
    const snap = (value, round) => round(value * dpr) / dpr;
    // Browsers paint the drawn logo on the nearest device pixel. The solid has to land on the same one.
    const atX = snap(left, Math.round), atY = snap(top, Math.round);
    const x0 = snap(left - ROOM.x * k, Math.floor), x1 = snap(left + width + ROOM.x * k, Math.ceil);
    const y0 = snap(top - ROOM.y * k, Math.floor), y1 = snap(top + (box.height + ROOM.y) * k, Math.ceil);
    const w = x1 - x0, h = y1 - y0;
    Object.assign(canvas.style, { left: x0 - left + 'px', top: y0 - top + 'px', width: w + 'px', height: h + 'px' });
    // Standard screens get twice the pixels for clean hairlines. Large ones are capped to save power.
    const scale = Math.min(dpr < 1.5 ? dpr * 2 : Math.min(dpr, 3), Math.sqrt(MAX_PIXELS / (w * h)));
    const pw = Math.round(w * scale), ph = Math.round(h * scale);
    if (pw !== canvas.width || ph !== canvas.height || !targets) allocate(pw, ph);
    view = [box.x + (x0 - atX) / k, box.y + (y0 - atY) / k, w / k, h / k];
  }

  // yaw, pitch in radians. beam: x, y, period. lamp: x, y, radius. split: x, y. tone: 0 to 1. house: 0 to 1
  function draw({ yaw, pitch, beam, lamp, dir, split, tone, house }) {
    const { width: w, height: h } = canvas;
    const angle = Math.hypot(yaw, pitch) * (180 / Math.PI) / 14;
    gl.viewport(0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.smooth);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(body.p);
    const u = body.u;
    gl.uniform2f(u.uTurn, yaw, pitch);
    gl.uniform2f(u.uCenter, center.x, center.y);
    gl.uniform4fv(u.uView, view);
    gl.uniform1f(u.uDepth, DEPTH);
    gl.uniform1f(u.uPerspective, (1 - Math.exp(-angle * angle)) / 3400);
    gl.uniform2f(u.uDir, dir.x, dir.y);
    gl.uniform3fv(u.uBeam, beam);
    gl.uniform3fv(u.uLamp, lamp);
    gl.uniform3fv(u.uTone, tone);
    gl.uniform1f(u.uHouse, house);
    gl.bindVertexArray(solid);
    gl.drawArrays(gl.TRIANGLES, 0, count);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.smooth);
    targets.flat.forEach((f, i) => {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, f);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    });

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(glass.p);
    gl.uniform1i(glass.u.uColor, 0);
    gl.uniform1i(glass.u.uGlass, 1);
    gl.uniform2f(glass.u.uSplit, split.x / view[2], -split.y / view[3]);
    gl.bindVertexArray(bare);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return { canvas, ready, fit, draw };
};
