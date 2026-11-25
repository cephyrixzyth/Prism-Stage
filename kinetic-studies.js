// Eight separately authored ISF instruments. Every source and named control travels with its artwork.
const drawings = {
  orrery: `
  for(int j=0;j<6;j++){
    float i=float(j),r=0.16+i*0.129;
    vec2 orbit=p; orbit.y/=0.6+0.04*i;
    float theta=t*(0.78/(0.7+i*0.35))+i*1.78;
    vec2 planet=r*vec2(cos(theta),sin(theta)*(0.6+0.04*i));
    float band=stroke(abs(length(orbit)-r),0.004);
    float body=1.0-smoothstep(0.014,0.020+0.005*i,length(p-planet));
    col=mix(col,pigment(0.25+0.06*i),band*0.80);
    col=mix(col,pigment(0.91),body);
    col+=shine.rgb*exp(-length(p-planet)*(60.0-shape*24.0))*0.38;
  }
  col+=shine.rgb*exp(-length(p)*24.0)*0.7;`,
  braid: `
  for(int k=0;k<5;k++){
    float z=float(k)*1.2566,ph=p.x*(3.0+shape*3.0)-t+z;
    float y=0.33*sin(ph)+0.10*sin(2.2*p.x+t*0.22);
    float dy=abs(p.y-y),halfWidth=0.034+0.038*(0.5+0.5*cos(ph));
    float strip=1.0-smoothstep(halfWidth,halfWidth+aa,dy);
    float bevel=1.0-smoothstep(0.0,halfWidth,abs(p.y-y+halfWidth*0.35));
    float fibers=0.1*cos((p.y-y)*245.0);
    col=mix(col,pigment(0.31+0.38*bevel+fibers+0.11*cos(ph)),strip);
  }`,
  fan: `
  vec2 q=p-vec2(0.0,-0.60); float radius=length(q), angle=atan(q.x,q.y);
  float open=0.97+0.28*sin(t*0.62), stops=12.0+floor(shape*15.0);
  float fold=fract((angle/open*0.5+0.5)*stops);
  float edge=0.95+0.052*cos(angle/open*stops*3.14159);
  float leaf=(1.0-smoothstep(open-aa,open+aa,abs(angle)))*(1.0-smoothstep(edge-aa,edge+aa,radius));
  float face=0.17+0.53*(1.0-abs(2.0*fold-1.0))+0.16*radius;
  face+=0.1*stroke(abs(radius-0.79),0.012)+0.2*stroke(min(fold,1.0-fold)*radius,0.012);
  col=mix(col,pigment(face),leaf);
  col=mix(col,shine.rgb,1.0-smoothstep(0.025,0.035,radius));`,
  facets: `
  vec2 uv=p*(3.0+shape*3.0),base=floor(uv),f=fract(uv);
  float nearest=10.0,second=10.0; vec2 delta=vec2(0.0),owner=vec2(0.0);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    vec2 cell=vec2(float(i),float(j)),id=base+cell;
    vec2 pin=0.5+0.31*sin(vec2(hash(id),hash(id+12.4))*6.283+t*vec2(0.46,0.31));
    vec2 v=cell+pin-f;float d=dot(v,v);
    if(d<nearest){second=nearest;nearest=d;delta=v;owner=id;}else{second=min(second,d);}
  }
  float light=0.34+0.28*hash(owner)+0.25*dot(delta,vec2(0.82,-0.57));
  col=pigment(light); col=mix(col,shine.rgb,0.75*(1.0-smoothstep(0.001,0.055,second-nearest)));`,
  poles: `
  vec2 center=vec2(0.18*sin(t*0.29),0.10*cos(t*0.61));
  vec2 axis=vec2(cos(t*0.27),sin(t*0.27))*(0.31+0.16*shape);
  vec2 a=p-center-axis,b=p-center+axis;
  float field=atan(a.y,a.x)-atan(b.y,b.x);
  float lines=abs(sin(field*(7.0+floor(shape*8.0))));
  float envelope=exp(-0.9*dot(p,p));
  col=mix(col,pigment(0.34+0.40*envelope),stroke(lines,0.052)*envelope);
  float pole=min(length(a),length(b)); col+=shine.rgb*exp(-32.0*pole)*0.86;`,
  chords: `
  vec2 q=p/vec2(1.03,0.67);float rim=stroke(abs(length(q)-1.0),0.006);
  col=mix(col,pigment(0.40),rim);float rays=0.0;
  for(int j=0;j<48;j++){
    float u=float(j)*6.283185/48.0;
    float v=u*(2.0+shape*2.5)+t*0.37;
    vec2 a=vec2(cos(u),sin(u)),b=vec2(cos(v),sin(v));
    rays+=0.22*stroke(seg(q,a,b),0.005);
  }
  col=mix(col,pigment(0.45+0.55*min(1.0,rays)),min(1.0,rays*2.8));`,
  shell: `
  vec2 q=rot(-0.25-t*0.06)*(p-vec2(0.18,-0.03));float r=max(0.003,length(q)),a=atan(q.y,q.x);
  float w=log(r)/log(1.75)-a/6.283185;
  float spiral=abs(fract(w+0.5)-0.5);
  float chambers=0.5+0.5*cos(a*(16.0+floor(shape*11.0))+2.6*log(r));
  float edge=1.05-0.22*cos(a-0.65);
  float mask=1.0-smoothstep(edge-0.025,edge,r);
  float relief=0.24+0.32*(0.5+0.5*cos(w*6.283185))+0.1*chambers;
  relief+=0.23*exp(-spiral*40.0)+0.17*pow(chambers,16.0);
  col=mix(col,pigment(relief),mask);`,
  compass: `
  float pitch=0.17+0.08*shape;vec2 cell=floor(p/pitch+0.5);vec2 q=p/pitch-cell;
  vec2 c=cell*pitch;vec2 vortex=vec2(sin(t*0.44)*0.56,cos(t*0.37)*0.28);
  vec2 v=c-vortex;float ang=atan(v.y,v.x)+1.570796+0.43*sin(4.0*c.x+t*0.18);
  q=rot(-ang)*q;
  float tip=1.0-smoothstep(0.0,aa/pitch,abs(q.y)-(0.37-abs(q.x))*0.39);
  col=mix(col,pigment(q.x<0.0?0.32:0.81),tip);
  col=mix(col,shine.rgb,1.0-smoothstep(0.02,0.055,length(q)));`,
};
export function studyShader(id, name, shapeLabel) {
  const rgba = (x) => [x, x, x, 1];
  const inputs = [
    { NAME: 'speed', LABEL: 'Travel speed', TYPE: 'float', MIN: 0, MAX: 3, DEFAULT: 1 },
    { NAME: 'shape', LABEL: shapeLabel, TYPE: 'float', MIN: 0, MAX: 1, DEFAULT: 0.55 },
    { NAME: 'magnify', LABEL: 'Magnification', TYPE: 'float', MIN: 0.35, MAX: 2, DEFAULT: 1 },
    ...[
      ['ground', 'Ground', 0.02],
      ['ink', 'Pigment', 0.45],
      ['shine', 'Highlight', 0.95],
    ].map(([NAME, LABEL, x]) => ({ NAME, LABEL, TYPE: 'color', DEFAULT: rgba(x) })),
  ];
  return (
    '/*' +
    JSON.stringify({ ISFVSN: '2', DESCRIPTION: name, INPUTS: inputs }) +
    '*/\n' +
    `
float hash(vec2 a){return fract(sin(dot(a,vec2(127.1,311.7)))*43758.5453);}
mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float seg(vec2 p,vec2 a,vec2 b){vec2 d=b-a;return length(p-a-d*clamp(dot(p-a,d)/max(dot(d,d),0.000001),0.0,1.0));}
float stroke(float d,float w){return 1.0-smoothstep(w,w+2.0/RENDERSIZE.y,d);}
vec3 pigment(float x){x=clamp(x,0.0,1.0);return x<0.53?mix(ground.rgb,ink.rgb,x/0.53):mix(ink.rgb,shine.rgb,(x-0.53)/0.47);}
void main(){
 vec2 p=(isf_FragNormCoord-0.5)*2.0*vec2(RENDERSIZE.x/RENDERSIZE.y,1.0)/magnify;
 float t=TIME*speed,aa=2.0/RENDERSIZE.y;
 vec3 col=ground.rgb*(0.86+0.14*exp(-dot(p,p)));` +
    drawings[id] +
    '\n gl_FragColor=vec4(col,1.0);\n}'
  );
}
