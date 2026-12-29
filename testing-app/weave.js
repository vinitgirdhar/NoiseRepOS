// The strap: one full-screen fragment shader that draws woven yarn and lets waves run through it.
const FRAG = `precision highp float;
uniform vec2 R;uniform float P,S;uniform vec2 D;uniform vec4 W[8];
float H(vec2 q){float h=0.;for(int i=0;i<8;i++){vec4 w=W[i];if(w.w>0.){float r=length(q-w.xy),f=r-w.z*820.;
h+=w.w*sin(f*.075)*exp(-abs(f)/95.)*exp(-w.z*2.1);}}return h;}
void main(){
vec2 px=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/P;px.y+=S;
float h=H(px);vec2 g=vec2(H(px+vec2(3.,0.))-h,H(px+vec2(0.,3.))-h)/3.;
vec2 q=px+g*9.;
vec2 u=mat2(.80,.60,-.60,.80)*q/vec2(17.,6.2);
float row=floor(u.y);u.x+=row*.38;
vec2 c=fract(u)-.5;float y=c.y*2.;
float k=sqrt(max(0.,1.-y*y))*smoothstep(.5,.34,abs(c.x));
float n=fract(sin(dot(vec2(floor(u.x),row),vec2(12.9,78.2)))*43758.5);
float alt=step(mod(row,5.),.5);
float dark=step(D.x,px.y)*step(px.y,D.y);
vec3 lo=mix(vec3(.80,.17,.02),vec3(.030),dark),hi=mix(vec3(.985,.315,.07),vec3(.088),dark),st=mix(vec3(1.,.50,.13),vec3(.20),dark);
vec3 col=mix(lo,mix(hi,st,alt*.75),k*(.86+.14*n));
col*=1.-y*.05;
col*=1.+clamp(dot(g,vec2(-.5,-.85))*.55,-.5,.75);
float x=px.x*P/R.x;col*=mix(.74,1.,smoothstep(0.,.13,x)*smoothstep(1.,.87,x));
float seam=min(abs(px.y-D.x),abs(px.y-D.y));col*=mix(.35,1.,smoothstep(0.,16.,seam));
gl_FragColor=vec4(col,1.);}`;

/** Draws into `canvas`; the strap turns black behind `darkEl`. Returns { hit(x, y, amp), setBpm(n or null) } in page pixels. */
export function startWeave(canvas, darkEl, still) {
  const idle = { hit() {}, setBpm() {} };
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return idle; // flat strap colours from the stylesheet stay
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return idle;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'p');
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(['R', 'P', 'S', 'D', 'W'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  document.documentElement.classList.add('gl');
  canvas.addEventListener('webglcontextlost', () => document.documentElement.classList.remove('gl'));

  let waves = [], bpm = null, nextBeat = performance.now() + 700, ratio = 1, drawn = '';
  const hit = (x, y, amp) => { if (!still) waves = [...waves.slice(-7), { x, y, amp, t: performance.now() }]; };
  function size() {
    // ponytail: capped pixel ratio keeps integrated GPUs at 60 fps; raise it if the yarn looks soft.
    ratio = Math.min(devicePixelRatio || 1, innerWidth > 900 ? 1.25 : 2);
    canvas.width = Math.round(innerWidth * ratio); canvas.height = Math.round(canvas.clientHeight * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  function draw(now) {
    waves = waves.filter((w) => now - w.t < 2600);
    const dark = darkEl.getBoundingClientRect(), data = new Float32Array(32);
    const view = [scrollY, dark.top, dark.bottom, canvas.width, canvas.height, waves.length].join();
    if (!waves.length && view === drawn) return; // nothing moved: let the GPU sleep
    drawn = view;
    waves.forEach((w, i) => data.set([w.x, w.y, (now - w.t) / 1000, w.amp], i * 4));
    gl.uniform2f(at.R, canvas.width, canvas.height); gl.uniform1f(at.P, ratio); gl.uniform1f(at.S, scrollY);
    gl.uniform2f(at.D, dark.top + scrollY, dark.bottom + scrollY); gl.uniform4fv(at.W, data);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop(now) {
    if (now >= nextBeat && (bpm || scrollY < innerHeight)) { // a pulse of two quick beats: yours when live, idle only by the hero
      const x = innerWidth * .5, y = scrollY + innerHeight * .62;
      hit(x, y, 5); setTimeout(() => hit(x, y, 3), 190);
      nextBeat = now + 60000 / (bpm ?? 58);
    }
    draw(now); requestAnimationFrame(loop);
  }
  size();
  addEventListener('resize', () => { size(); if (still) draw(performance.now()); });
  if (still) { draw(performance.now()); addEventListener('scroll', () => draw(performance.now()), { passive: true }); } else requestAnimationFrame(loop);
  addEventListener('pointerdown', (e) => { if (!e.target.closest('button,a')) hit(e.pageX, e.pageY, 12); });
  return { hit, setBpm(n) { bpm = n && Math.min(220, Math.max(35, n)); } };
}
