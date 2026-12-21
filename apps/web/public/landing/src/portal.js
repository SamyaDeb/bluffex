// The same expanding smoke ring bridges both scene changes. The transparent
// center reveals the next scene, clipped to a slightly smaller circle.
export function createPortal(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false })
  const fallback = (radius) => {
    canvas.style.background =
      'radial-gradient(circle, transparent 58%, #33006b 63%, #ba05fa 70%, transparent 85%)'
    canvas.style.width = canvas.style.height = radius * 2 + 'px'
    canvas.style.inset = '50% auto auto 50%'
    canvas.style.transform = 'translate(-50%, -50%)'
  }
  if (!gl) return fallback
  const program = gl.createProgram()
  function shader(type, source) {
    const item = gl.createShader(type)
    gl.shaderSource(item, source)
    gl.compileShader(item)
    gl.attachShader(program, item)
  }
  shader(gl.VERTEX_SHADER, 'attribute vec2 xy; void main(){gl_Position=vec4(xy,0.,1.);}')
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision highp float;
    uniform vec2 size;
    uniform float radius, time;
    float hash(vec2 p) {
      vec3 q = fract(p.xyx*vec3(.1031,.1030,.0973));
      q += dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float noise(vec2 p) {
      vec2 i=floor(p), f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                 mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    float cloud(vec2 p) {
      float v=0.,a=.52;
      for(int i=0;i<5;i++) {
        v+=a*noise(p);
        p=mat2(1.72,1.18,-1.18,1.72)*p+8.;
        a*=.51;
      }
      return v;
    }
    void main() {
      vec2 p=(gl_FragCoord.xy-.5*size)/max(1.,radius);
      float d=length(p);
      if(d>1.7 || d<.30) {gl_FragColor=vec4(0.);return;}
      vec2 uv=p*2.8-vec2(.1,time*.79);
      vec2 turbulence=vec2(cloud(uv+time*.43),cloud(uv*1.1-time*.52));
      float n=cloud(uv+2.3*turbulence);
      float r=d+(n-.5)*.82;
      float hot=exp(-abs(r-1.)*9.);
      float halo=exp(-abs(r-1.)*4.);
      vec3 color=vec3(.092,.002,.15)+vec3(.75,.003,.91)*hot*(1.47-n)+vec3(.27,0.,.36)*halo;
      float opacity=smoothstep(.31,.79,d)*(1.-smoothstep(.97,1.26,r));
      gl_FragColor=vec4(color,opacity);
    }`,
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return fallback
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const xy = gl.getAttribLocation(program, 'xy')
  gl.enableVertexAttribArray(xy)
  gl.vertexAttribPointer(xy, 2, gl.FLOAT, false, 0, 0)
  const uniform = (name) => gl.getUniformLocation(program, name)
  const r = uniform('radius'),
    t = uniform('time'),
    size = uniform('size')
  return (radius, time) => {
    const scale = Math.min(devicePixelRatio, 1600 / Math.max(innerWidth, innerHeight))
    const w = Math.round(innerWidth * scale),
      h = Math.round(innerHeight * scale)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
      gl.uniform2f(size, w, h)
    }
    gl.uniform1f(r, radius * scale)
    gl.uniform1f(t, time)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}
