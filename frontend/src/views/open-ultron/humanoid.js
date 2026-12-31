// The humanoid look: a face made of light points with a golden mind inside, over a night range of red hills. Drawn here
// with plain WebGL2, no model file and no outside script. render() takes the same things as the orb.
const TAU = Math.PI * 2
const VERT = `#version 300 es
in vec3 p; in vec3 n; in vec2 k; // k: kind (0 skin, 1 mind, 2 hill), seed
uniform float t, amp, work, aspect, size; uniform vec2 turn;
out float glow; out float kind;
void main(){
  vec3 q=p, m=n;
  if(k.x<1.5){
    if(k.x<.5) q+=n*(.012*sin(t*1.3+k.y*6.28)+.05*amp*sin(p.y*22.-t*9.));
    float c=cos(turn.x), s=sin(turn.x);
    q=vec3(c*q.x+s*q.z,q.y,-s*q.x+c*q.z); m=vec3(c*m.x+s*m.z,m.y,-s*m.x+c*m.z);
    q.y+=.012*sin(t*.9);
  }
  float z=3.6-q.z;
  gl_Position=vec4(q.x*2.35/aspect,(q.y+.1)*2.35,q.z*.1*z,z);
  float rim=pow(1.-abs(m.z),1.6);
  float beat=fract(k.y*7.+t*(.25+work*.9));
  glow=k.x<.5?(.3+1.5*rim+amp*.4):k.x<1.5?(.16+.9*pow(beat,9.)*(1.+work*2.)+amp*.4):.55+.5*k.y;
  if(k.x<.5) glow*=smoothstep(-1.75,-1.05,p.y);
  kind=k.x; gl_PointSize=size*(k.x>.5&&k.x<1.5?1.5:1.25)*3.6/z;
}`
const FRAG = `#version 300 es
precision highp float; in float glow; in float kind; uniform vec3 tint; uniform bool dots; out vec4 o;
void main(){
  float a=dots?smoothstep(.5,.1,length(gl_PointCoord-.5)):.5;
  vec3 c=kind>.5&&kind<1.5?vec3(1.,.68,.25):mix(tint,vec3(1.,.75,.8),max(0.,glow-.75)*.5);
  c*=glow*a; o=vec4(c,max(c.r,max(c.g,c.b))*.35); // light only: never a dark point over the page
}`
// half width and half depth of the head from the crown (1) to the shoulders (-1.8)
const SHAPE = [
  [1, 0.02, 0.02],
  [0.96, 0.24, 0.27],
  [0.84, 0.44, 0.5],
  [0.6, 0.58, 0.66],
  [0.3, 0.62, 0.71],
  [0, 0.6, 0.68],
  [-0.3, 0.54, 0.62],
  [-0.55, 0.42, 0.52],
  [-0.72, 0.28, 0.4],
  [-0.8, 0.25, 0.27],
  [-1.05, 0.27, 0.27],
  [-1.2, 0.42, 0.3],
  [-1.32, 0.85, 0.34],
  [-1.5, 1.12, 0.38],
  [-1.8, 1.24, 0.42],
]
function shape(y) {
  let i = 1
  while (i < SHAPE.length - 1 && SHAPE[i][0] > y) i++
  const [a, b] = [SHAPE[i - 1], SHAPE[i]]
  const f = (a[0] - y) / (a[0] - b[0])
  const e = f * f * (3 - 2 * f)
  return [a[1] + (b[1] - a[1]) * (e * 0.4 + f * 0.6), a[2] + (b[2] - a[2]) * (e * 0.4 + f * 0.6)]
}
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2))

function build() {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647)
  const points = []
  const lines = []
  const put = (to, p, n, kind, s) => to.push(...p, ...n, kind, s)
  for (let r = 0; r < 150; r++) {
    const y = 1 - (r / 149) * 2.8
    const [w, d] = shape(y)
    const count = Math.round(40 + 150 * Math.min(1, w * 1.3))
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + (r % 2) * (Math.PI / count)
      const front = Math.max(0, Math.sin(a))
      const side = Math.cos(a)
      // a brow, a nose ridge, cheeks and a chin, without features: the look has no real person's face
      const face =
        front ** 6 * (0.05 * bump(y, 0.28, 0.12) + 0.05 * bump(y, -0.5, 0.16)) +
        (y < 0.25 && y > -0.3 ? 0.1 * bump(side, 0, 0.13) * bump(y, -0.08, 0.17) : 0) -
        front ** 3 * 0.05 * bump(Math.abs(side), 0.36, 0.16) * bump(y, 0.1, 0.1)
      put(points, [w * side, y, d * Math.sin(a) + (front ? face : 0)], [side, 0, Math.sin(a)], 0, rnd())
    }
  }
  for (let i = 0; i < 260; i++) {
    let v = [0, 0.34, 0.1]
    const a = rnd() * TAU
    const b = Math.acos(2 * rnd() - 1)
    let dir = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)]
    const s = rnd()
    for (let j = 0; j < 9; j++) {
      const next = v.map((x, k) => x + dir[k] * 0.045)
      if ((next[0] / 0.42) ** 2 + ((next[1] - 0.34) / 0.4) ** 2 + (next[2] / 0.45) ** 2 > 1) break
      put(lines, v, [0, 0, 1], 1, (s + j * 0.018) % 1)
      put(lines, next, [0, 0, 1], 1, (s + j * 0.018 + 0.009) % 1)
      if (j % 3 === 2) put(points, next, [0, 0, 1], 1, s)
      v = next
      dir = dir.map((x) => x + (rnd() - 0.5) * 1.1)
      const l = Math.hypot(...dir)
      dir = dir.map((x) => x / l)
    }
  }
  for (let r = 0; r < 9; r++) {
    const z = -2.2 - r * 0.42
    let last = null
    for (let i = 0; i <= 190; i++) {
      const x = -5.4 + (i / 190) * 10.8
      const h =
        0.55 * Math.abs(Math.sin(x * 1.15 + r * 0.5)) * Math.abs(Math.sin(x * 0.43 + 1.2)) +
        0.16 * Math.abs(Math.sin(x * 4.3 + r * 1.7)) +
        rnd() * 0.09
      const now = [x, -1.55 + h * 1.9 + r * 0.03, z]
      if (last) {
        put(lines, last, [0, 0, 1], 2, r / 9)
        put(lines, now, [0, 0, 1], 2, r / 9)
      }
      last = now
    }
  }
  return { points: new Float32Array(points), lines: new Float32Array(lines) }
}

export class Humanoid {
  /** Null when this browser has no WebGL2. */
  static create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true })
    if (!gl) return null
    const program = gl.createProgram()
    for (const [type, text] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ]) {
      const s = gl.createShader(type)
      gl.shaderSource(s, text)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    return gl.getProgramParameter(program, gl.LINK_STATUS) ? new Humanoid(gl, program) : null
  }
  constructor(gl, program) {
    this.gl = gl
    this.program = program
    this.at = Object.fromEntries(
      ['t', 'amp', 'work', 'aspect', 'size', 'turn', 'tint', 'dots'].map((n) => [n, gl.getUniformLocation(program, n)]),
    )
    const d = build()
    this.sets = ['points', 'lines'].map((name) => {
      const vao = gl.createVertexArray()
      const buffer = gl.createBuffer()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, d[name], gl.STATIC_DRAW)
      let off = 0
      for (const [attr, n] of [
        ['p', 3],
        ['n', 3],
        ['k', 2],
      ]) {
        const loc = gl.getAttribLocation(program, attr)
        gl.enableVertexAttribArray(loc)
        gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 32, off * 4)
        off += n
      }
      return { vao, buffer, count: d[name].length / 8, mode: name === 'points' ? gl.POINTS : gl.LINES }
    })
  }
  get contextLost() {
    return this.gl.isContextLost()
  }
  render({ t, amp, listen, work, accent }) {
    const { gl, at } = this
    const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight]
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(this.program)
    gl.uniform1f(at.t, t)
    gl.uniform1f(at.amp, Math.max(amp, listen * 0.5))
    gl.uniform1f(at.work, work)
    gl.uniform1f(at.aspect, w / h)
    gl.uniform1f(at.size, h / 620)
    gl.uniform2f(at.turn, 0.32 * Math.sin(t * 0.22), 0)
    gl.uniform3f(at.tint, ...[1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255))
    for (const s of this.sets) {
      gl.uniform1i(at.dots, s.mode === gl.POINTS ? 1 : 0)
      gl.bindVertexArray(s.vao)
      gl.drawArrays(s.mode, 0, s.count)
    }
    gl.bindVertexArray(null)
  }
  dispose() {
    for (const s of this.sets) {
      this.gl.deleteVertexArray(s.vao)
      this.gl.deleteBuffer(s.buffer)
    }
    this.gl.deleteProgram(this.program)
  }
}
