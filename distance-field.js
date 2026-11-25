export const DISTANCE_PRESET = {
  id: 'mineral-bloom',
  name: 'Mineral Bloom',
  family: 'Distance field',
  description: 'A turning Mandelbulb opens into copper ridges and rose-quartz folds.',
  colors: ['#6d316a', '#e67e62', '#ffdcb5'],
};

const VERTEX = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

// An eighth-power Mandelbulb. The running derivative converts the escape
// radius into a step length. The second component records an orbit trap for color.
const FRAGMENT = `
precision highp float;
uniform vec2 resolution;
uniform vec3 camera;
uniform vec4 look; // focal length, brightness, hue, treble
vec2 field(vec3 p) {
  vec3 z = p;
  float derivative = 1.0, radius = length(z), trap = 1.5;
  for (int i=0; i<7; i++) {
    if (radius > 2.8) break;
    trap = min(trap, abs(z.y) + 0.22*abs(z.z));
    float theta = 8.0*acos(clamp(z.z/max(radius,0.000001),-1.0,1.0));
    float phi = 8.0*atan(z.y,z.x);
    float r2 = radius*radius, r4 = r2*r2, r7 = r4*r2*radius;
    derivative = 8.0*r7*derivative+1.0;
    z = radius*r7*vec3(sin(theta)*cos(phi),sin(theta)*sin(phi),cos(theta)) + p;
    radius = length(z);
  }
  return vec2(0.5*log(max(radius,0.000001))*radius/derivative,trap);
}
vec3 normalAt(vec3 p, float e) {
  vec2 k=vec2(1.0,-1.0);
  return normalize(k.xyy*field(p+k.xyy*e).x + k.yyx*field(p+k.yyx*e).x +
                   k.yxy*field(p+k.yxy*e).x + k.xxx*field(p+k.xxx*e).x);
}
vec3 hueShift(vec3 c, float angle) {
  vec3 axis=vec3(0.57735);
  return max(vec3(0.0), c*cos(angle) + cross(axis,c)*sin(angle) + axis*dot(axis,c)*(1.0-cos(angle)));
}
void main() {
  vec2 uv=(gl_FragCoord.xy-resolution*0.5)/resolution.y;
  vec3 forward=normalize(-camera), right=normalize(cross(forward,vec3(0.,1.,0.)));
  vec3 ray=normalize(forward*look.x+right*uv.x+cross(right,forward)*uv.y);
  float halo=exp(-2.8*dot(uv,uv));
  vec3 color=vec3(.012,.013,.025)+halo*vec3(.072,.023,.057);
  float proj=dot(camera,ray), det=proj*proj-dot(camera,camera)+1.6*1.6;
  if(det>0.0) {
    float root=sqrt(det), travel=max(0.0,-proj-root), end=-proj+root;
    float ao=1.0, trap=0.0, hit=0.0;
    float epsilon=clamp(0.52/resolution.y,0.0007,0.004);
    for(int i=0; i<78; i++) {
      vec2 estimate=field(camera+travel*ray);
      if(estimate.x<epsilon) {hit=1.0;trap=estimate.y;ao=exp(-0.019*float(i));break;}
      travel += max(epsilon*0.45,0.82*estimate.x);
      if(travel>end)break;
    }
    if(hit>0.5) {
      vec3 p=camera+travel*ray, n=normalAt(p,epsilon*1.1);
      vec3 key=normalize(vec3(-.65,.83,.86)), rimLight=normalize(vec3(.94,.48,-.29));
      float diffuse=max(0.0,dot(n,key)), side=max(0.0,dot(n,rimLight));
      float fres=pow(1.0-max(0.0,dot(n,-ray)),3.0);
      float spec=pow(max(0.0,dot(n,normalize(key-ray))),24.0);
      float bands=0.5+0.5*cos(22.0*trap+1.7*p.z);
      vec3 material=mix(vec3(.30,.105,.27),vec3(.88,.40,.26),smoothstep(.06,.67,trap));
      material=mix(material,vec3(1.,.76,.55),.47*pow(bands,3.0));
      color=material*(.21+.89*diffuse)*(.24+.76*ao);
      color+=vec3(.35,.25,.62)*side*(.22+.5*fres);
      color+=vec3(1.,.82,.66)*spec*(.45+.3*look.w)*ao+vec3(.27,.18,.31)*fres*ao;
      color=pow(max(color*look.y,vec3(0.0)),vec3(.78));
    }
  }
  gl_FragColor=vec4(hueShift(color,look.z),1.);
}
`;

function programFor(gl) {
  const shaders = [];
  const program = gl.createProgram();
  try {
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program));
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function makeGpu(surface) {
  const gl = surface.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;
  let program;
  try {
    program = programFor(gl);
  } catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
  const buffer = gl.createBuffer();
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const res = gl.getUniformLocation(program, 'resolution');
  const eye = gl.getUniformLocation(program, 'camera');
  const look = gl.getUniformLocation(program, 'look');
  return {
    render(w, h, camera, focal, brightness, hue, treble) {
      gl.viewport(0, 0, w, h);
      gl.uniform2f(res, w, h);
      gl.uniform3fv(eye, camera);
      gl.uniform4f(look, focal, brightness, hue * 2 * Math.PI, treble);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

// CPU fallback uses the same eighth-power field and camera with a smaller
// ray budget and a coarse grid. Distance coloring replaces the GPU lighting.
function bulbDistance(x, y, z) {
  let zx = x,
    zy = y,
    zz = z,
    derivative = 1,
    radius = Math.hypot(x, y, z);
  for (let j = 0; j < 5 && radius <= 2.8; j++) {
    const theta = 8 * Math.acos(Math.min(1, Math.max(-1, zz / Math.max(radius, 1e-6))));
    const phi = 8 * Math.atan2(zy, zx),
      r2 = radius * radius,
      r4 = r2 * r2,
      r7 = r4 * r2 * radius;
    const power = r7 * radius,
      equator = power * Math.sin(theta);
    derivative = 8 * r7 * derivative + 1;
    zx = equator * Math.cos(phi) + x;
    zy = equator * Math.sin(phi) + y;
    zz = power * Math.cos(theta) + z;
    radius = Math.sqrt(zx * zx + zy * zy + zz * zz);
  }
  return (0.5 * Math.log(Math.max(radius, 1e-6)) * radius) / derivative;
}

function makeCpu(surface) {
  const ctx = surface.getContext('2d', { alpha: false });
  let image;
  return {
    render(w, h, [cx, cy, cz], focal, brightness) {
      if (image?.width !== w || image.height !== h) image = ctx.createImageData(w, h);
      const radius = Math.hypot(cx, cy, cz),
        horizontal = Math.hypot(cx, cz);
      const fx = -cx / radius,
        fy = -cy / radius,
        fz = -cz / radius,
        rx = cz / horizontal,
        rz = -cx / horizontal;
      const ux = -rz * fy,
        uy = rz * fx - rx * fz,
        uz = rx * fy;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const u = (x + 0.5 - w / 2) / h,
            v = (h / 2 - y - 0.5) / h;
          let dx = focal * fx + rx * u + ux * v,
            dy = focal * fy + uy * v,
            dz = focal * fz + rz * u + uz * v;
          const length = Math.hypot(dx, dy, dz);
          dx /= length;
          dy /= length;
          dz /= length;
          const b = cx * dx + cy * dy + cz * dz,
            det = b * b - radius * radius + 2.56;
          let red = 12,
            green = 7,
            blue = 16;
          if (det > 0) {
            const root = Math.sqrt(det),
              end = -b + root;
            let t = -b - root;
            for (let i = 0; i < 40 && t < end; i++) {
              const px = cx + t * dx,
                py = cy + t * dy,
                pz = cz + t * dz;
              const de = bulbDistance(px, py, pz);
              if (de < 0.006) {
                const light = Math.max(0.09, Math.min(1, 0.48 - 0.33 * px + 0.41 * py + 0.38 * pz));
                const shade = brightness * Math.exp(-0.028 * i) * (0.45 + 0.8 * light);
                red = 255 * shade;
                green = 140 * shade;
                blue = (130 + 30 * Math.cos(py * 7)) * shade;
                break;
              }
              t += de * 0.85;
            }
          }
          const k = 4 * (w * y + x);
          image.data[k] = red;
          image.data[k + 1] = green;
          image.data[k + 2] = blue;
          image.data[k + 3] = 255;
        }
      ctx.putImageData(image, 0, 0);
    },
  };
}

export function createDistancePlayer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Mineral Bloom needs a canvas with a 2D drawing context.');
  let surface = document.createElement('canvas'),
    gpu = null;
  try {
    gpu = makeGpu(surface);
  } catch {
    /* The portable CPU path can render without shaders. */
  }
  let cpu,
    lastCpuTime = -Infinity,
    previousControls = '';
  function useCpu() {
    gpu = null;
    surface = document.createElement('canvas');
    cpu = makeCpu(surface);
    lastCpuTime = -Infinity;
  }
  if (gpu) surface.addEventListener('webglcontextlost', useCpu, { once: true });
  else useCpu();
  return {
    get backend() {
      return gpu ? 'webgl' : 'cpu';
    },
    render(time = 0, controls = {}, audio = {}) {
      const oldWidth = surface.width,
        oldHeight = surface.height;
      const limit = gpu ? 500000 : 6000;
      const scale = Math.min(1, Math.sqrt(limit / Math.max(1, canvas.width * canvas.height)));
      const w = Math.max(1, Math.round(canvas.width * scale)),
        h = Math.max(1, Math.round(canvas.height * scale));
      if (oldWidth !== w || oldHeight !== h) {
        surface.width = w;
        surface.height = h;
      }
      const motion = controls.motion ?? 0.4,
        intensity = controls.intensity ?? 0.65,
        size = controls.scale ?? 0.5,
        hue = controls.hue ?? 0;
      const azimuth = 0.88 + time * 0.13 * motion,
        elevation = 0.29 + 0.085 * Math.sin(time * 0.11 * motion);
      const camera = [
        3.35 * Math.cos(elevation) * Math.cos(azimuth),
        3.35 * Math.sin(elevation),
        3.35 * Math.cos(elevation) * Math.sin(azimuth),
      ];
      const focal = 1.01 + 0.47 * size + 0.03 * (audio.bass ?? 0),
        brightness = 0.65 + 0.7 * intensity;
      if (gpu) gpu.render(w, h, camera, focal, brightness, hue, audio.treble ?? 0);
      else {
        const signature = [w, h, motion, intensity, size, hue].join(',');
        if (time < lastCpuTime || time - lastCpuTime > 0.2 || signature !== previousControls) {
          cpu.render(w, h, camera, focal, brightness);
          lastCpuTime = time;
          previousControls = signature;
        }
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (!gpu && hue) ctx.filter = 'hue-rotate(' + hue * 360 + 'deg)';
      ctx.drawImage(surface, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    },
    dispose() {
      surface.removeEventListener('webglcontextlost', useCpu);
      gpu?.dispose();
      surface.width = 1;
      surface.height = 1;
    },
  };
}
