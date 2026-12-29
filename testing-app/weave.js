// The strap: a fragment shader that draws woven yarn and lets waves run through it.
// The row offset and noise repeat every 100 rows, which is exactly TILE page pixels, so phones can tile a picture of it.
const TILE = 775;
const FRAG = `precision highp float;
uniform vec2 R;uniform float P,S,Q;uniform vec2 D;uniform vec4 W[8];
float H(vec2 q){float h=0.;for(int i=0;i<8;i++){vec4 w=W[i];if(w.w>0.){float r=length(q-w.xy),f=r-w.z*820.;
h+=w.w*sin(f*.075)*exp(-abs(f)/95.)*exp(-w.z*2.1);}}return h;}
void main(){
vec2 px=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/P;px.y+=S;
float h=H(px);vec2 g=vec2(H(px+vec2(3.,0.))-h,H(px+vec2(0.,3.))-h)/3.;
vec2 q=px+g*9.;
vec2 u=mat2(.80,.60,-.60,.80)*q/vec2(17.,6.2);
float row=floor(u.y);u.x+=row*.383529412;
vec2 c=fract(u)-.5;float y=c.y*2.;
float k=sqrt(max(0.,1.-y*y))*smoothstep(.5,.34,abs(c.x));
float n=fract(sin(dot(vec2(floor(u.x)-11.*floor(row/100.),mod(row,100.)),vec2(12.9,78.2)))*43758.5);
float alt=step(mod(row,5.),.5);
float dark=step(D.x,px.y)*step(px.y,D.y);
vec3 lo=mix(vec3(.80,.17,.02),vec3(.030),dark),hi=mix(vec3(.985,.315,.07),vec3(.088),dark),st=mix(vec3(1.,.50,.13),vec3(.20),dark);
vec3 col=mix(lo,mix(hi,st,alt*.75),k*(.86+.14*n));
col=mix(col,mix(vec3(.93,.265,.05),vec3(.045),dark),Q);
col*=1.-y*.05;
col*=1.+clamp(dot(g,vec2(-.5,-.85))*.55,-.5,.75);
float x=px.x*P/R.x;col*=mix(.74,1.,smoothstep(0.,.13,x)*smoothstep(1.,.87,x));
float seam=min(abs(px.y-D.x),abs(px.y-D.y));col*=mix(.35,1.,smoothstep(0.,16.,seam));
gl_FragColor=vec4(col,1.);}`;

const LIFE = 2600; // ms a wave stays visible
const EVERYWHERE = [-1e6, 1e6], NOWHERE = [1e6, 2e6];
const alive = (waves) => waves.filter((w) => performance.now() - w.t < LIFE);

/** Compiles the shader; returns its uniform locations, or null when this device cannot run it. */
function setup(gl) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  return Object.fromEntries(['R', 'P', 'S', 'Q', 'D', 'W'].map((n) => [n, gl.getUniformLocation(prog, n)]));
}

/** One frame. `dark` is the [top, bottom] of the black stretch in page pixels; `calm` 0..1 flattens the yarn. */
function paint(gl, at, { ratio, scroll = 0, dark, waves = [], calm = 0 }) {
  const { width, height } = gl.canvas, now = performance.now(), data = new Float32Array(32);
  waves.forEach((w, i) => data.set([w.x, w.y, (now - w.t) / 1000, w.amp], i * 4));
  gl.viewport(0, 0, width, height);
  gl.uniform2f(at.R, width, height); gl.uniform1f(at.P, ratio); gl.uniform1f(at.S, scroll); gl.uniform1f(at.Q, calm);
  gl.uniform2f(at.D, ...dark); gl.uniform4fv(at.W, data);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** Computers: the canvas fills the window and follows the scroll. */
function screenWeave(gl, at, darkEl, still) {
  const canvas = gl.canvas, root = document.documentElement;
  let waves = [], ratio = 1, drawn = '';
  root.classList.add('gl');
  canvas.addEventListener('webglcontextlost', () => root.classList.remove('gl'));
  function size() {
    // ponytail: capped pixel ratio keeps integrated GPUs at 60 fps; raise it if the yarn looks soft.
    ratio = Math.min(devicePixelRatio || 1, innerWidth > 900 ? 1.25 : 2);
    canvas.width = Math.round(innerWidth * ratio); canvas.height = Math.round(canvas.clientHeight * ratio);
  }
  function draw() {
    waves = alive(waves);
    const box = darkEl.getBoundingClientRect(), view = [scrollY, box.top, box.bottom, canvas.width, canvas.height, waves.length].join();
    if (!waves.length && view === drawn) return; // nothing moved: let the GPU sleep
    drawn = view;
    paint(gl, at, { ratio, scroll: scrollY, dark: [box.top + scrollY, box.bottom + scrollY], waves });
  }
  const loop = () => { draw(); requestAnimationFrame(loop); };
  const hit = (x, y, amp) => { if (!still) waves = [...waves.slice(-7), { x, y, amp, t: performance.now() }]; };
  size();
  addEventListener('resize', () => { size(); draw(); });
  if (still) { draw(); addEventListener('scroll', draw, { passive: true }); } else loop();
  addEventListener('pointerdown', (e) => { if (!e.target.closest('button,a')) hit(e.pageX, e.pageY, 12); });
  return { hit, beats: (live) => live || scrollY < innerHeight };
}

/** Phones: the strap is two still pictures that scroll with the page. The GPU wakes only while a wave crosses the hero. */
function phoneWeave(gl, at, darkEl, still) {
  const canvas = gl.canvas, root = document.documentElement, calm = 0.4; // flatter yarn: small text has to stay readable
  const ratio = Math.min(2, Math.max(1, Math.round(devicePixelRatio || 1)));
  let waves = [], width = 0, running = false, lost = false, urls = [], greeting = 3;
  canvas.hidden = true;
  canvas.addEventListener('webglcontextlost', () => { lost = true; });
  const fit = (height) => { canvas.width = Math.round(innerWidth * ratio); canvas.height = Math.round(height * ratio); };
  function picture(dark) {
    fit(TILE);
    paint(gl, at, { ratio, dark, calm });
    return new Promise((done) => { canvas.toBlob(done, 'image/jpeg', 0.9); });
  }
  async function tile() {
    if (lost || innerWidth === width) return; // the address bar sliding away changes only the height
    width = innerWidth;
    waves = [];
    const blobs = await Promise.all([picture(NOWHERE), picture(EVERYWHERE)]);
    if (blobs.includes(null)) return; // flat strap colours stay
    const old = urls;
    urls = blobs.map((b) => URL.createObjectURL(b));
    ['--weave', '--weave-dark'].forEach((name, i) => root.style.setProperty(name, `url(${urls[i]})`));
    root.classList.add('tiled');
    old.forEach((u) => URL.revokeObjectURL(u));
  }
  function loop() {
    waves = alive(waves);
    running = waves.length > 0 && !lost;
    canvas.hidden = !running;
    if (!running) return;
    paint(gl, at, { ratio, dark: NOWHERE, waves, calm });
    requestAnimationFrame(loop);
  }
  function hit(x, y, amp) {
    const hero = darkEl.getBoundingClientRect().top + scrollY;
    if (still || lost || y > hero || scrollY > hero) return;
    waves = [...waves.slice(-7), { x, y, amp, t: performance.now() }];
    if (running) return;
    fit(hero);
    canvas.style.height = `${hero}px`;
    loop();
  }
  tile();
  addEventListener('resize', tile);
  return { hit, beats: (live) => scrollY < innerHeight / 2 && (live || greeting-- > 0) };
}

/** Draws the strap behind the page, black behind `darkEl`. Returns { hit(x, y, amp), setBpm(n or null) } in page pixels. */
export function startWeave(canvas, darkEl, still) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  const at = gl && setup(gl);
  if (!at) return { hit() {}, setBpm() {} }; // flat strap colours from the stylesheet stay
  const { hit, beats } = (matchMedia('(pointer: coarse)').matches ? phoneWeave : screenWeave)(gl, at, darkEl, still);
  let bpm = null;
  (function beat() { // a pulse of two quick beats: the wearer's own when live
    setTimeout(() => {
      if (beats(bpm !== null)) {
        const x = innerWidth * 0.5, y = scrollY + innerHeight * 0.62;
        hit(x, y, 5); setTimeout(() => hit(x, y, 3), 190);
      }
      beat();
    }, 60000 / (bpm ?? 58));
  })();
  return { hit, setBpm(n) { bpm = n ? Math.min(220, Math.max(35, n)) : null; } };
}
