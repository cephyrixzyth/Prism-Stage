// Eight original procedural surfaces. Each geometry returns the body tone, trim
// coverage and trim temperature. Two editable layers can then share a drawing
// while an operator changes either palette, mutes trim or rehearses a transition.
const TAU = 2 * Math.PI;
const round = (v) => Number(v.toFixed(5));
const rgb = (hex) => [1, 3, 5].map((i) => round(parseInt(hex.slice(i, i + 2), 16) / 255)).concat(1);
const paletteNames = ['Night', 'Shadow', 'Body', 'Light', 'Glint'];

const utility = `
const float T = 6.28318530718;
mat2 turn(float a) { float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
float hashCell(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);
}
float stroke(float distanceToLine, float width) {
  float aa=max(0.0005,min(fwidth(distanceToLine),width*1.4));
  return 1.0-smoothstep(max(0.0,width-aa*.5),width+aa*.5,abs(distanceToLine));
}
float inside(float distanceToEdge) {
  float aa=clamp(fwidth(distanceToEdge),.001,.08);
  return 1.0-smoothstep(-aa*.5,aa*.5,distanceToEdge);
}
float cycleLine(float v,float width) { return stroke(fract(v+.5)-.5,width); }
float boxD(vec2 p,vec2 b) {
  vec2 q=abs(p)-b; return length(max(q,0.0))+min(max(q.x,q.y),0.0);
}
vec3 pigment(float tone) {
  float t=clamp(tone,0.0,1.0)*4.0;
  if(t<1.0) return mix(night.rgb,shadow.rgb,t);
  if(t<2.0) return mix(shadow.rgb,body.rgb,t-1.0);
  if(t<3.0) return mix(body.rgb,lightColor.rgb,t-2.0);
  return mix(lightColor.rgb,glint.rgb,t-3.0);
}
vec3 shiftHue(vec3 col,float angle) {
  vec3 axis=normalize(vec3(1.0));
  return clamp(col*cos(angle)+cross(axis,col)*sin(angle)+axis*dot(axis,col)*(1.0-cos(angle)),0.0,1.0);
}
`;

const finish = `
void main() {
  vec2 p=(isf_FragNormCoord*2.0-1.0)*vec2(RENDERSIZE.x/RENDERSIZE.y,1.0);
  float t=T*TIME/period+phase;
  float amplitude=movement*(.45+prismControls.z);
  p/=mix(.72,1.28,prismControls.y);
  if(motionStyle==0) p+=amplitude*vec2(.13*sin(t),.065*cos(t));
  if(motionStyle==1) p=turn(.09*amplitude*sin(t))*p+amplitude*.09*vec2(cos(t),sin(t));
  if(motionStyle==2) p*=1.0+.10*amplitude*cos(t);
  if(motionStyle==3) p.x+=amplitude*.14*sin(t+p.y*1.7);
  vec3 material=geometry(p,t);
  float level=clamp(material.x,.0,1.0);
  float lit=clamp(material.z,0.0,1.0);
  vec3 col=trimPass?mix(lightColor.rgb,glint.rgb,lit):pigment(level);
  float alpha=trimPass?clamp(material.y,0.0,1.0):1.0;
  float exposure=.70+.44*prismControls.x;
  gl_FragColor=vec4(shiftHue(col,prismControls.w*T)*exposure,alpha);
}`;

const facade = `
vec3 geometry(vec2 p,float t) {
  vec2 cells=p*vec2(repeatCount*.82,repeatCount*.53);
  vec2 id=floor(cells), q=fract(cells)-.5;
  float seed=hashCell(id+floor(phase*12.0));
  float aperture;
  if(design==0) { // broad semicircular arcade
    aperture=max(abs(q.x)-.34,max(-q.y-.35,length(vec2(q.x,max(q.y-.01,0.0)))-.34));
  } else if(design==1) { // two intersecting arcs make a pointed lancet
    aperture=max(-q.y-.36,max(length(vec2(abs(q.x)+.18,max(q.y+.04,0.0)))-.52,abs(q.x)-.34));
  } else if(design==2) { // stepped parapet
    float top=.36-.095*floor(abs(q.x)*9.0);
    aperture=max(max(abs(q.x)-.34,q.y-top),-q.y-.35);
  } else { // hexagonal clerestory
    aperture=max(abs(q.x)-.34,max(abs(q.y)-.36,abs(q.x)*.78+abs(q.y)-.48));
  }
  float glass=inside(aperture);
  float panes=(stroke(q.x,.012)+stroke(q.y+.07,.014))*glass;
  float wall=.10+.08*inside(abs(q.y+.43)-.025)+.06*(q.y+.5);
  float lamp=.45+.22*sin(T*seed+t)+.14*(q.y+.5)+.10*prismAudio.x;
  float trim=max(stroke(aperture-.025,.017*widthControl),stroke(q.y+.405,.012*widthControl));
  return vec3(mix(wall,clamp(lamp,.13,.93),glass)*(1.0-.65*min(1.0,panes)),trim,.3+.7*seed);
}`;

const terrace = `
float terrain(vec2 p,float t) {
  float swell=.12*sin(t), c=cos(t);
  if(design==0) return length((p-vec2(.23*swell,0))*vec2(.9,1.3))+.15*sin(3.4*p.y+p.x+swell)+.075*cos(5.1*p.x-t);
  if(design==1) return p.y+.34*sin(1.6*p.x+swell)+.12*sin(3.9*p.x-1.5*p.y+.3*c);
  if(design==2) return min(length((p-vec2(-.47,swell))*vec2(.8,1.3)),length((p-vec2(.60,-swell))*vec2(1.0,.9)))+.09*sin(3.*p.x+4.*p.y+swell);
  return abs(p.x+.36*sin(2.6*p.y+.3*c))+.16*sin(p.y*4.0+swell)+.14*p.y;
}
vec3 geometry(vec2 p,float t) {
  float h=terrain(p,t), v=h*repeatCount+phase*.45;
  float band=floor(v), fracH=fract(v);
  float bank=.22+.45*(.5+.5*cos(band*.73+phase))+.10*fracH;
  float lee=smoothstep(0.,.19,fracH)*.18;
  float crest=cycleLine(v,.031*widthControl)+.42*cycleLine(v-.18,.017*widthControl);
  float indexLine=1.0-step(.5,mod(band,4.0));
  return vec3(bank+lee-.1,crest,.15+.7*indexLine+.14*prismAudio.y);
}`;

const arcade = `
vec3 geometry(vec2 p,float t) {
  vec2 q=p-vec2(.18*cos(t+phase),.09*sin(t));
  float r, face;
  if(design==0) { r=max(abs(q.x)*.80,abs(q.y)); face=abs(q.x)*.80-abs(q.y); }
  else if(design==1) { r=max(abs(q.x)*.82,abs(q.x)*.41+abs(q.y)*.88); face=abs(q.x)*.41-abs(q.y)*.88; }
  else if(design==2) { q=turn(.30)*q; r=abs(q.x)*.67+abs(q.y); face=q.x*q.y; }
  else { r=length(q*vec2(.89,1.0)); face=sin(atan(q.y,q.x)*8.0); }
  float safeR=max(r,.028), depth=-log(safeR);
  float section=depth*(repeatCount*.57)+.25*sin(t);
  float opening=smoothstep(.035,.115,r);
  float ribs=cycleLine(section,.042*widthControl);
  float spokes;
  if(design==3) spokes=cycleLine(atan(q.y,q.x)/T*12.0,.035*widthControl);
  else spokes=stroke(face,.012*widthControl)+stroke(min(abs(q.x),abs(q.y)),.006*widthControl);
  float lamps=.55+.45*cos(phase+floor(section)*.93-t);
  float masonry=.16+.29*fract(section)+.16*step(0.,face)+.11*lamps;
  return vec3(mix(.035,masonry,opening),opening*max(ribs,.65*spokes),lamps);
}`;

const weave = `
vec3 geometry(vec2 p,float t) {
  vec2 q=p;
  if(design==1) q=turn(.70)*p;
  if(design==2) q.x+=.24*sin(3.5*p.y+.13*sin(t));
  if(design==3) q.x+=.23*abs(fract(p.y*.94+.5)-.5)*4.0;
  vec2 grid=q*repeatCount*vec2(1.0,.84)+vec2(phase,.25);
  vec2 id=floor(grid), local=fract(grid)-.5;
  float w=.395+.035*sin(t);
  float warp=inside(abs(local.x)-w), weft=inside(abs(local.y)-w);
  float parity=mod(id.x+id.y,2.);
  if(design==1) parity=step(1.9,mod(id.x+id.y,4.0));
  if(design==2) parity=step(1.5,mod(id.x+2.0*id.y,3.0));
  if(design==3) parity=mod(floor(id.x*.5)+id.y,2.0);
  float upright=warp*(1.0-weft*(1.0-parity));
  float crosswise=weft*(1.0-warp*parity);
  float along=abs(local.x)*upright+abs(local.y)*crosswise;
  float picks=.5+.5*cos(id.x*.71+phase);
  float warpTone=.42+.22*picks, weftTone=.23+.19*(.5+.5*cos(id.y*.82-phase));
  float crown=sqrt(max(.0,1.0-pow(along/w,2.0)));
  float base=.065+upright*warpTone+crosswise*weftTone+.13*crown*max(warp,weft);
  float thread=cycleLine(along*9.0,.075*widthControl)*(upright+crosswise)*.34;
  float selvedge=stroke(along-.30,.024*widthControl)*(.44+.45*upright);
  return vec3(base,max(thread,selvedge),picks);
}`;

const tessera = `
vec3 geometry(vec2 p,float t) {
  vec2 u=p*repeatCount*.86;
  vec2 id,local; float edge, facet;
  if(design==0) { // Voronoi cell of a triangular lattice
    vec2 basis=vec2(1.73205,1.);
    vec2 a=mod(u,basis)-basis*.5,b=mod(u-basis*.5,basis)-basis*.5;
    local=dot(a,a)<dot(b,b)?a:b; id=floor((u-local)*2.+.3);
    edge=.5-max(abs(local.y),dot(abs(local),vec2(.866025,.5)));
    facet=atan(local.y,local.x)/T;
  } else if(design==1) { // equilateral grid split on its short diagonal
    vec2 g=vec2(u.x-u.y*.57735,u.y*1.1547); id=floor(g); local=fract(g);
    float side=step(1.0,local.x+local.y);
    edge=min(min(min(local.x,1.-local.x),min(local.y,1.-local.y)),abs(1.-local.x-local.y)*.72);
    id.x=id.x*2.+side; facet=local.y-side*.5;
  } else if(design==2) { // octagonal slabs with diamond inserts
    id=floor(u); local=fract(u)-.5; float cut=.70-abs(local.x)-abs(local.y);
    float squareEdge=.5-max(abs(local.x),abs(local.y));
    edge=cut>=0.0?min(squareEdge,cut*.7071):-cut*.7071;
    if(cut<0.) id=floor(u+.5)+vec2(37.,12.);
    facet=local.x+local.y;
  } else { // basket bond, each square containing two parallel oblongs
    id=floor(u); local=fract(u)-.5; if(mod(id.x+id.y,2.)<.5) local=local.yx;
    edge=min(.5-max(abs(local.x),abs(local.y)),abs(local.x));
    id.x=id.x*2.+step(0.,local.x); facet=local.y;
  }
  float tile=hashCell(id+floor(phase*9.0));
  float gloss=.10*cos(T*tile+t+facet*1.8)+.10*facet;
  float mortar=stroke(edge,.023*widthControl);
  float bevel=stroke(edge-.050,.018*widthControl);
  return vec3(mix(.21+.48*tile+gloss,.075,mortar),bevel*(.30+.7*tile),tile);
}`;

const shutters = `
vec3 geometry(vec2 p,float t) {
  float blades, across, depth, sector;
  if(design==0) {
    blades=(p.y+.11*sin(t)*p.x)*repeatCount; across=p.x;
  } else if(design==1) {
    blades=(p.x+.20*p.y*sin(t))*repeatCount*.8; across=p.y;
  } else if(design==2) {
    vec2 q=p+vec2(0,1.30); blades=atan(q.x,q.y)/T*floor(repeatCount*5.);
    across=length(q)-1.0;
  } else {
    vec2 q=p+vec2(.12*sin(t),0.); blades=atan(q.y,q.x)/T*floor(repeatCount*2.)+length(q)*.8;
    across=length(q)*1.7;
  }
  sector=floor(blades); depth=fract(blades);
  float openAmount=.49+.22*sin(t+sector*.47+across*.55)+.08*prismAudio.x;
  float leaf=inside(depth-openAmount);
  float coat=.30+.29*depth/max(.12,openAmount)+.13*(.5+.5*cos(across*2.0+phase));
  float rim=stroke(depth-openAmount,.025*widthControl);
  return vec3(mix(.065+.06*(.5+.5*sin(across*2.)),coat,leaf),rim,.52+.45*cos(t+sector*.4));
}`;

const drapery = `
vec3 geometry(vec2 p,float t) {
  float opening=.35+.20*cos(t), edge, along, vertical;
  if(design==0) { // two tied-back wings
    edge=opening*(.48+.66*pow(abs(p.y+.22),1.3))-abs(p.x)*.80;
    along=abs(p.x)*1.5+.16*sin(2.2*p.y); vertical=p.y;
  } else if(design==1) { // scalloped fly valance
    float scallop=abs(sin(p.x*2.75)); edge=.09+.36*scallop-opening*.6-p.y;
    along=p.x*.92+.13*sin(2.6*p.y); vertical=p.y;
  } else if(design==2) { // diagonally drawn side curtain
    edge=.56*p.x+.67*p.y-opening+.12*sin(3.*p.x);
    along=.74*p.x-.96*p.y+.18*sin(2.*p.x); vertical=p.x;
  } else { // concentric canopy folds
    vec2 c=p-vec2(.05,.92); float a=atan(c.y,c.x);
    edge=length(c)-(.86+opening+.11*cos(7.0*a));
    along=a*1.27; vertical=length(c);
  }
  float velvet=inside(edge);
  float ribs=along*repeatCount*1.3+.22*sin(vertical*2.+sin(t));
  float nap=.5+.5*cos(T*ribs);
  float back=.10+.16*exp(-2.9*length(p-vec2(.15*sin(t),.1)));
  float fabric=.19+.41*pow(nap,1.4)+.12*smoothstep(-.7,1.,vertical);
  float fringe=stroke(edge+.012,.015*widthControl);
  float glintFold=cycleLine(ribs-.05,.029*widthControl)*.45*velvet;
  return vec3(mix(back,fabric,velvet),max(fringe,glintFold),.55+.4*nap);
}`;

const caustics = `
vec3 geometry(vec2 p,float t) {
  vec2 q=p; float a,b;
  if(design==0) {
    a=length(q-vec2(-.56,.12*sin(t))); b=length(q-vec2(.56,-.16*cos(t)));
  } else if(design==1) {
    a=q.y+.30*sin(2.6*q.x+.35*cos(t)); b=q.x+.27*sin(2.1*q.y+.38*sin(t));
  } else if(design==2) {
    a=length(q*vec2(.55,1.45)); b=.96*q.x+.24*q.y+.12*sin(t);
  } else {
    a=atan(q.y,q.x)/T*2.+.75*length(q); b=-atan(q.y,q.x)/T*2.+.81*length(q-vec2(.10*cos(t),0.));
  }
  float frequency=design==3?floor(repeatCount):repeatCount;
  float f=frequency*a+.16*sin(t), g=frequency*b+.18*cos(t);
  float first=.5+.5*cos(T*f), second=.5+.5*cos(T*g);
  float fringe=first*second;
  float focus=pow(fringe,3.0);
  float ridges=max(cycleLine(f,.035*widthControl)*second,cycleLine(g,.035*widthControl)*first);
  return vec3(.11+.17*first+.11*second+.47*fringe,max(ridges*.68,focus*.72),focus);
}`;

const specifications = [
  {
    slug: 'lantern-frontage',
    title: 'Lantern Frontage',
    description: 'Rows of lit glass sit behind dark mullions and recessed stone frames.',
    tags: ['architecture', 'facade', 'windows'],
    forms: ['Round arcades', 'Pointed lancets', 'Stepped parapets', 'Clerestory panes'],
    layers: ['Masonry and glass', 'Carved window trim'],
    density: [2.4, 4.2],
    band: 'bass',
    geometry: facade,
  },
  {
    slug: 'terrace-atlas',
    title: 'Terrace Atlas',
    description: 'Stepped terrain carries a second plate of inset contour lines.',
    tags: ['topography', 'contours', 'organic'],
    forms: ['Summit rings', 'Alluvial bands', 'Twin basins', 'Fault trench'],
    layers: ['Stratified ground', 'Survey contours'],
    density: [4.6, 8.3],
    band: 'mid',
    geometry: terrace,
  },
  {
    slug: 'receding-arcades',
    title: 'Receding Arcades',
    description: 'Ribbed portal sections converge around a moving vanishing point.',
    tags: ['perspective', 'tunnel', 'architecture'],
    forms: ['Box passage', 'Hex vault', 'Lozenge tunnel', 'Circular colonnade'],
    layers: ['Receding vault', 'Portal ribs'],
    density: [4.3, 7.2],
    band: 'bass',
    geometry: arcade,
  },
  {
    slug: 'shuttle-loom',
    title: 'Shuttle Loom',
    description: 'Warp and weft cross in different orders, with a separate plate for metallic threads.',
    tags: ['textile', 'weaving', 'pattern'],
    forms: ['Plain tabby', 'Diagonal twill', 'Ripple draft', 'Chevron braid'],
    layers: ['Warp and weft', 'Metallic picks'],
    density: [4.7, 8.7],
    band: 'treble',
    geometry: weave,
  },
  {
    slug: 'inlaid-courts',
    title: 'Inlaid Courts',
    description: 'Stone tesserae meet along dark grout and individually lit bevels.',
    tags: ['mosaic', 'tiles', 'tessellation'],
    forms: ['Hexagonal pavers', 'Triangle fields', 'Octagon inserts', 'Basket bond'],
    layers: ['Stone inlay', 'Bevel highlights'],
    density: [3.2, 6.2],
    band: 'mid',
    geometry: tessera,
  },
  {
    slug: 'kinetic-louvres',
    title: 'Kinetic Louvres',
    description: 'Each slat sweeps across light wells, catching light on its leading edge.',
    tags: ['kinetic', 'shutters', 'light'],
    forms: ['Venetian slats', 'Upright fins', 'Folding fan', 'Radial iris'],
    layers: ['Shutter leaves', 'Leading edges'],
    density: [3.6, 6.7],
    band: 'bass',
    geometry: shutters,
  },
  {
    slug: 'proscenium-silks',
    title: 'Proscenium Silks',
    description: 'Folded fabric frames a pool of light while an independent trim follows the hem.',
    tags: ['theatre', 'drapery', 'reveal'],
    forms: ['Tieback wings', 'Scalloped fly', 'Diagonal draw', 'Pleated canopy'],
    layers: ['Velvet and backlight', 'Hem and piping'],
    density: [2.6, 4.7],
    band: 'mid',
    geometry: drapery,
  },
  {
    slug: 'crossing-wavefronts',
    title: 'Crossing Wavefronts',
    description: 'Two wave systems pass through one another to form luminous interference fringes.',
    tags: ['interference', 'optical', 'waves'],
    forms: ['Twin ripples', 'Crossed ribbons', 'Lens grating', 'Counterspirals'],
    layers: ['Crossed wave field', 'Interference crests'],
    density: [3.3, 6.4],
    band: 'treble',
    geometry: caustics,
  },
];

function numberInput(name, label, lo, hi, initial) {
  return { NAME: name, LABEL: label, TYPE: 'float', MIN: lo, MAX: hi, DEFAULT: initial };
}
function choiceInput(name, label, options) {
  return {
    NAME: name,
    LABEL: label,
    TYPE: 'long',
    VALUES: options.map((_, i) => i),
    LABELS: options,
    DEFAULT: 0,
  };
}

function createCollection(spec) {
  const inputs = [
    choiceInput('design', 'Geometry', spec.forms),
    choiceInput('motionStyle', 'Movement', ['Drift', 'Orbit', 'Pulse', 'Surge']),
    numberInput('repeatCount', 'Structure density', 1.3, 12, (spec.density[0] + spec.density[1]) / 2),
    numberInput('widthControl', 'Trim width', 0.35, 2.5, 1),
    numberInput('period', 'Cycle duration (seconds)', 4, 120, 18),
    numberInput('phase', 'Phase offset (radians)', 0, TAU, 1),
    numberInput('movement', 'Movement depth', 0, 2, 1),
    { NAME: 'trimPass', LABEL: 'Draw trim only', TYPE: 'bool', DEFAULT: false },
    ...['night', 'shadow', 'body', 'lightColor', 'glint'].map((name, i) => ({
      NAME: name,
      LABEL: paletteNames[i],
      TYPE: 'color',
      DEFAULT: [0.2 * i, 0.2 * i, 0.2 * i, 1],
    })),
  ];
  const source =
    '/*' +
    JSON.stringify({ ISFVSN: '2', DESCRIPTION: spec.description, INPUTS: inputs }, null, 2) +
    '*/\n' +
    utility +
    spec.geometry +
    finish;
  return {
    slug: spec.slug,
    title: spec.title,
    description: spec.description,
    tags: spec.tags,
    forms: spec.forms,
    engines: ['shader'],
    build(ctx) {
      const [base, trim] = spec.layers.map((name) => ctx.layer('shader', name));
      const params = {
        design: ctx.form,
        motionStyle: ctx.motion,
        period: ctx.duration,
        repeatCount: round(spec.density[0] + ctx.rand() * (spec.density[1] - spec.density[0])),
        widthControl: round(0.83 + ctx.rand() * 0.46),
        phase: round(ctx.rand() * 6.28),
        movement: round([0.5, 0.84, 0.92, 1.15][ctx.motion] + ctx.rand() * 0.15),
        ...Object.fromEntries(
          ['night', 'shadow', 'body', 'lightColor', 'glint'].map((key, i) => [
            key,
            rgb(ctx.palette.colors[i]),
          ]),
        ),
      };
      base.settings = { source, values: { ...structuredClone(params), trimPass: false } };
      trim.settings = { source, values: { ...params, trimPass: true } };
      trim.blend = 'screen';
      trim.opacity = round(0.52 + ctx.rand() * 0.17);
      trim.tracks = [
        {
          target: 'opacity',
          band: spec.band,
          amount: [0.1, 0.13, 0.2, 0.24][ctx.motion],
          keys: [
            { t: 0, v: trim.opacity, curve: 'smooth' },
            {
              t: ctx.duration * 0.5,
              v: round(trim.opacity - 0.12 - 0.035 * ctx.motion),
              curve: 'smooth',
            },
            { t: ctx.duration, v: trim.opacity, curve: 'smooth' },
          ],
        },
      ];
      return [base, trim];
    },
  };
}
export const collections = specifications.map(createCollection);
