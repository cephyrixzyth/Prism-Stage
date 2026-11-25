// Distance estimates return both a conservative travel distance and an orbit trap.
const vertex = 'attribute vec2 pos; void main(){gl_Position=vec4(pos,0.,1.);}';
const fragment = `
precision highp float;
uniform vec2 res;
uniform int shape,iterations,trapMode,fine;
uniform vec4 formula; // power, fold, box scale, trap strength
uniform vec4 optics;  // focal length, exposure, shadow amount, occlusion amount
uniform vec3 eye,sun,material; // roughness, reflectivity, metallic
uniform sampler2D colors;
uniform int operandCount;
uniform vec4 operandPos[4];
uniform vec2 operandKindOp[4];
uniform vec2 domain; // containing radius, custom field step multiplier
float safeDiv(float a,float b){return a/(abs(b)<1.e-6?(b<0.?-1.e-6:1.e-6):b);}

float boxDistance(vec3 p,vec3 halfSide){vec3 q=abs(p)-halfSide;return length(max(q,0.))+min(max(max(q.x,q.y),q.z),0.);}
float trapAt(vec3 p){if(trapMode==0)return abs(p.y)+.17*abs(p.z);if(trapMode==1)return abs(length(p)-.72);return min(length(p.xy),min(length(p.yz),length(p.xz)));}
vec2 primitive(vec3 p,int kind) {
  if(kind==6)return vec2(max((FIELD_CUSTOM_EXPR)*domain.y,boxDistance(p,vec3(1.5))),trapAt(p));
  if(kind==5)return vec2(length(vec2(length(p.xz)-.73,p.y))-.19,trapAt(p));
  if(kind==4)return vec2(boxDistance(p,vec3(.78)),trapAt(p));
  if(kind==3)return vec2(length(p)-.86,trapAt(p));
  if(kind==2){
    float d=boxDistance(p,vec3(1.)),s=1.,trap=2.;
    for(int i=0;i<12;i++){
      if(i>=iterations)break;
      vec3 a=mod(p*s,2.)-1.;s*=3.;
      vec3 r=abs(1.-3.*abs(a));
      float crossCut=min(max(r.x,r.y),min(max(r.y,r.z),max(r.z,r.x)));
      d=max(d,(crossCut-formula.y)/s);trap=min(trap,trapAt(a));
    }
    return vec2(d,trap);
  }
  if(kind==1){
    vec3 q=p*2.8,z=q;float dr=1.,trap=2.;
    for(int i=0;i<12;i++){
      if(i>=iterations)break;
      z=2.*clamp(z,-formula.y,formula.y)-z;
      float r2=dot(z,z),ball=clamp(1./max(r2,.25),1.,4.);
      z=z*ball*formula.z+q;dr=dr*ball*abs(formula.z)+1.;
      trap=min(trap,trapAt(z));if(dot(z,z)>1.e7)break;
    }
    float d=length(z)/abs(dr)/2.8-.001;
    return vec2(max(d,boxDistance(p,vec3(1.04))),trap);
  }
  vec3 z=p;float radius=length(z),dr=1.,trap=2.;
  for(int i=0;i<12;i++){
    if(i>=iterations||radius>2.7)break;
    trap=min(trap,trapAt(z));
    float theta=formula.x*acos(clamp(z.z/max(radius,1.e-7),-1.,1.)),phi=formula.x*atan(z.y,z.x);
    float rm=pow(max(radius,1.e-7),formula.x-1.);
    dr=formula.x*rm*dr+1.;
    z=radius*rm*vec3(sin(theta)*cos(phi),sin(theta)*sin(phi),cos(theta))+p;
    radius=length(z);
  }
  return vec2(.5*log(max(radius,1.e-7))*radius/dr,trap);
}
vec2 field(vec3 p){
  vec2 current=primitive(p,shape);
  for(int i=0;i<4;i++){
    if(i>=operandCount)break;
    vec4 transform=operandPos[i];vec2 kindOp=operandKindOp[i];
    vec2 other=primitive((p-transform.xyz)/transform.w,int(kindOp.x));
    other.x*=transform.w;
    if(kindOp.y<.5){if(other.x<current.x)current=other;}
    else if(kindOp.y<1.5){other.x=-other.x;if(other.x>current.x)current=other;}
    else if(other.x>current.x)current=other;
  }
  return current;
}
vec3 normalAt(vec3 p,float e){
  vec2 k=vec2(1.,-1.);
  return normalize(k.xyy*field(p+k.xyy*e).x+k.yyx*field(p+k.yyx*e).x+k.yxy*field(p+k.yxy*e).x+k.xxx*field(p+k.xxx*e).x);
}
vec3 sky(vec3 ray){
  float horizon=pow(max(0.,1.-abs(ray.y)),5.);
  vec3 top=texture2D(colors,vec2(.18,.5)).rgb;
  vec3 warm=texture2D(colors,vec2(.88,.5)).rgb;
  float lamp=pow(max(0.,dot(ray,sun)),50.);
  return vec3(.012,.018,.025)+top*.13*(ray.y*.5+.5)+warm*(.07*horizon+.75*lamp);
}
float shadow(vec3 p,float eps){
  float t=.012,strength=1.;
  for(int i=0;i<25;i++){
    float h=field(p+sun*t).x;
    if(h<eps)return 0.;
    strength=min(strength,9.*h/t);
    t+=clamp(h,.015,.38);
    if(t>3.8)break;
  }
  return clamp(strength,0.,1.);
}
float ambientOcclusion(vec3 p,vec3 n){
  float occlusion=0.,weight=1.;
  for(int i=1;i<=4;i++){float h=.047*float(i);occlusion+=(h-field(p+n*h).x)*weight;weight*=.56;}
  return clamp(1.-3.3*occlusion,0.,1.);
}
vec3 tint(float trap,vec3 p){
  float value=mix(.42,clamp(.5+.43*cos(9.*trap+.62*p.z)+.07*sin(19.*trap),0.,1.),formula.w);
  return texture2D(colors,vec2(value,.5)).rgb;
}
vec3 reflection(vec3 origin,vec3 ray,float eps){
  float travel=.012;
  for(int i=0;i<20;i++){
    vec3 p=origin+ray*travel;vec2 f=field(p);
    if(f.x<eps)return tint(f.y,p)*(.25+.45*max(0.,dot(normalAt(p,eps),sun)));
    travel+=max(eps,.82*f.x);
    if(travel>3.5)break;
  }
  return sky(ray);
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*res)/res.y;
  vec3 f=normalize(-eye),r=normalize(cross(f,vec3(0.,1.,0.))),u=cross(r,f);
  vec3 ray=normalize(optics.x*f+r*uv.x+u*uv.y),col=sky(ray);
  float proj=dot(eye,ray),disc=proj*proj-dot(eye,eye)+domain.x*domain.x;
  if(disc>0.){
    float root=sqrt(disc),t=max(0.,-proj-root),end=-proj+root;
    float eps=clamp((fine==1?.33:.7)/res.y,.00032,.006);
    for(int i=0;i<145;i++){
      if(fine==0&&i>71)break;
      vec3 p=eye+t*ray;vec2 estimate=field(p);
      if(estimate.x<eps){
        vec3 n=normalAt(p,eps*1.18),albedo=tint(estimate.y,p);
        vec3 origin=p+n*eps*5.;
        float visibility=1.,ao=1.;
        if(optics.z>.001)visibility=mix(1.,shadow(origin,eps*.65),optics.z);
        if(optics.w>.001)ao=mix(1.,ambientOcclusion(p,n),optics.w);
        float dif=max(0.,dot(n,sun)),shine=pow(max(0.,dot(n,normalize(sun-ray))),mix(106.,5.,material.x));
        float fres=pow(1.-max(0.,dot(n,-ray)),3.);
        col=albedo*(.19+.16*max(n.y,0.)+.83*dif*visibility)*ao;
        col+=mix(vec3(1.,.94,.85),albedo,material.z)*shine*(1.08-.73*material.x)*visibility;
        if(material.y>.001)col=mix(col,reflection(origin,reflect(ray,n),eps*1.3),material.y*(.46+.48*fres));
        break;
      }
      t+=max(.38*eps,.78*estimate.x);if(t>end)break;
    }
  }
  gl_FragColor=vec4(pow(clamp(col*optics.y,0.,1.),vec3(.82)),1.);
}`;
function compile(gl, type, source, program) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(log);
  }
  gl.attachShader(program, shader);
  gl.deleteShader(shader);
}
export function fieldGpu(surface, formula) {
  const gl = surface.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;
  const program = gl.createProgram();
  try {
    compile(gl, gl.VERTEX_SHADER, vertex, program);
    compile(gl, gl.FRAGMENT_SHADER, fragment.replace('FIELD_CUSTOM_EXPR', formula.glsl), program);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program));
  } catch (e) {
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw e;
  }
  const buffer = gl.createBuffer(),
    texture = gl.createTexture(),
    location = Object.fromEntries(
      [
        'res',
        'shape',
        'iterations',
        'trapMode',
        'fine',
        'formula',
        'optics',
        'eye',
        'sun',
        'material',
        'colors',
        'domain',
        'operandCount',
        'operandPos[0]',
        'operandKindOp[0]',
      ].map((k) => [k, gl.getUniformLocation(program, k)]),
    );
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'pos');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const edge of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, edge, gl.CLAMP_TO_EDGE);
  for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
  gl.uniform1i(location.colors, 0);
  let lastTable;
  return {
    render(p) {
      gl.viewport(0, 0, surface.width, surface.height);
      gl.uniform2f(location.res, surface.width, surface.height);
      gl.uniform2f(location.domain, p.bound, p.formulaStep);
      gl.uniform1i(location.operandCount, p.operands.length);
      if (p.operands.length) {
        gl.uniform4fv(location['operandPos[0]'], p.transforms);
        gl.uniform2fv(location['operandKindOp[0]'], p.kinds);
      }
      gl.uniform1i(location.shape, p.shape);
      gl.uniform1i(location.iterations, p.iterations);
      gl.uniform1i(location.trapMode, p.trap);
      gl.uniform1i(location.fine, p.fine ? 1 : 0);
      gl.uniform4f(location.formula, p.power, p.fold, p.boxScale, p.trapStrength);
      gl.uniform4f(location.optics, p.focal, p.exposure, p.shadow, p.occlusion);
      gl.uniform3fv(location.eye, p.eye);
      gl.uniform3fv(location.sun, p.sun);
      gl.uniform3f(location.material, p.roughness, p.reflection, p.metallic);
      if (p.table !== lastTable) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 256, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, p.table);
        lastTable = p.table;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(texture);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
