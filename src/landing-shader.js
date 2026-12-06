/** One decorative WebGL2 surface. Scheduling belongs to landing.js. No dependencies. */
export function createAmbient(canvas) {
  let gl;
  try { gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' }); }
  catch { return null; }
  if (!gl) return null;
  const vertex = `#version 300 es
    in vec2 aPosition;
    void main(){ gl_Position=vec4(aPosition,0.,1.); }`;
  const fragment = `#version 300 es
    precision mediump float;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform vec2 uPointer;
    uniform float uScroll;
    out vec4 color;
    float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
    void main(){
      vec2 uv=gl_FragCoord.xy/uResolution;
      vec2 p=uv*vec2(1.2,1.6)+uPointer*.035;
      float t=uTime*.028;
      float n=noise(p*2.2+vec2(t,-t*.6));
      float wave=sin((p.x*.75+p.y*.9+n*.28)*5.5-t*.8+uScroll*.15)*.5+.5;
      float field=smoothstep(.1,.88,wave)*(1.-smoothstep(.1,1.,uv.y));
      vec3 base=vec3(.98,.98,.985);
      vec3 lavender=vec3(.75,.70,.94);
      vec3 blue=vec3(.78,.87,.94);
      vec3 tint=mix(lavender,blue,smoothstep(.3,.95,uv.x+n*.15));
      color=vec4(mix(base,tint,field*.72),1.);
    }`;
  const shaders = [];
  let program, buffer;
  const release = () => {
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    shaders.forEach(shader => gl.deleteShader(shader));
  };
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader=gl.createShader(type); shaders.push(shader);
      gl.shaderSource(shader,source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error('Ambient shader unavailable');
    }
    program=gl.createProgram(); shaders.forEach(shader=>gl.attachShader(program,shader)); gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error('Ambient program unavailable');
    gl.useProgram(program);
    buffer=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const position=gl.getAttribLocation(program,'aPosition'); gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    const resolution=gl.getUniformLocation(program,'uResolution'),time=gl.getUniformLocation(program,'uTime'),pointer=gl.getUniformLocation(program,'uPointer'),scroll=gl.getUniformLocation(program,'uScroll');
    return {
      resize(width,height) {
        const dpr=Math.min(window.devicePixelRatio || 1,1.25);
        canvas.width=Math.round(width*dpr); canvas.height=Math.round(height*dpr);
        gl.viewport(0,0,canvas.width,canvas.height); gl.uniform2f(resolution,canvas.width,canvas.height);
      },
      draw(seconds,x,y,progress) {
        if (gl.isContextLost()) return;
        gl.uniform1f(time,seconds); gl.uniform2f(pointer,x,y); gl.uniform1f(scroll,progress); gl.drawArrays(gl.TRIANGLES,0,3);
      },
      destroy: release,
    };
  } catch { release(); return null; }
}
