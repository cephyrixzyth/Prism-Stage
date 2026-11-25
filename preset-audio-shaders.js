// Each bank keeps one editable ISF source. Artwork stores its palette, form and controls as inputs.
const scalar = (NAME, LABEL, MIN, MAX, DEFAULT) => ({ NAME, LABEL, TYPE: 'float', MIN, MAX, DEFAULT });
const colors = [
  ['ground', 'Ground', [0.025, 0.04, 0.07, 1]],
  ['shade', 'Shadow pigment', [0.07, 0.16, 0.22, 1]],
  ['bodyInk', 'Body pigment', [0.15, 0.55, 0.57, 1]],
  ['signalInk', 'Signal pigment', [0.98, 0.57, 0.32, 1]],
  ['highlight', 'Highlight', [1, 0.91, 0.64, 1]],
].map(([NAME, LABEL, DEFAULT]) => ({ NAME, LABEL, DEFAULT, TYPE: 'color' }));

const shared = `
const float TAU=6.28318530718;
vec2 turn(vec2 p,float a) {float c=cos(a),s=sin(a);return mat2(c,-s,s,c)*p;}
float stroke(float d,float halfWidth) {
  float aa=max(0.65*fwidth(d),0.001);
  return 1.0-smoothstep(halfWidth,halfWidth+aa,abs(d));
}
float trace(float u){return IMG_NORM_PIXEL(scope,vec2(fract(u),0.5)).r*2.0-1.0;}
float energy(float u){u=clamp(u,0.0,1.0);return sqrt(IMG_NORM_PIXEL(bins,vec2(0.004+0.90*u*u,0.5)).r);}
vec3 ramp(float x){
  x=clamp(x,0.0,1.0)*4.0;
  if(x<1.0)return mix(ground.rgb,shade.rgb,x);
  if(x<2.0)return mix(shade.rgb,bodyInk.rgb,x-1.0);
  if(x<3.0)return mix(bodyInk.rgb,signalInk.rgb,x-2.0);
  return mix(signalInk.rgb,highlight.rgb,x-3.0);
}
vec3 paper(vec2 p){return mix(ground.rgb,shade.rgb,0.12+0.15*exp(-2.0*dot(p,p)));}
`;

function makeShader(description, body) {
  const inputs = [
    { NAME: 'bins', LABEL: 'Spectrum', TYPE: 'audioFFT' },
    { NAME: 'scope', LABEL: 'Waveform', TYPE: 'audio' },
    { NAME: 'form', LABEL: 'Structure (0–3)', TYPE: 'long', MIN: 0, MAX: 3, DEFAULT: 0 },
    scalar('repeats', 'Repetitions', 2, 24, 8),
    scalar('bend', 'Deformation', 0, 1, 0.45),
    scalar('travel', 'Travel speed', 0.05, 3, 0.65),
    scalar('weight', 'Stroke weight', 0.1, 2.8, 1),
    scalar('tilt', 'Axis angle', -1.6, 1.6, 0),
    scalar('origin', 'Phase offset', 0, 6.28, 1),
    ...colors,
  ];
  return (
    '/*' +
    JSON.stringify({ ISFVSN: '2', DESCRIPTION: description, INPUTS: inputs }, null, 2) +
    '*/\n' +
    shared +
    `
void main() {
  vec2 uv=isf_FragNormCoord;
  vec2 p=turn((uv-0.5)*vec2(RENDERSIZE.x/RENDERSIZE.y,1.0),tilt);
  float t=TIME*travel+origin;
  vec3 col=paper(p);
` +
    body +
    '\n  gl_FragColor=vec4(col,1.0);\n}\n'
  );
}

export const arcade = makeShader(
  'An illuminated arcade with a spectrum bin driving each bay.',
  `
  float columns=floor(repeats+0.5);
  float xx=p.x*columns;
  float id=floor(xx), x=fract(xx)-0.5;
  float hz=0.5+0.49*sin(id*0.71+origin);
  float settle=0.36+0.27*cos(id*(0.45+0.6*bend)-t*0.36)+0.13*sin(id*1.6+t);
  float level=clamp(settle+0.49*energy(hz)+0.14*prismAudio.x,0.04,1.18);
  float y=p.y+0.37;
  float halfSpan=0.29+0.10*bend;
  if(form==1){y=abs(p.y)*1.52+0.025;halfSpan-=0.11*smoothstep(0.00,0.5,y);}
  if(form==2){y+=0.10*sin(xx*0.34-t*0.45);x+=0.16*sin(y*8.0+t+id);}
  if(form==3){y=p.y+0.30-0.085*mod(id,3.0);halfSpan*=0.6+0.4*step(0.0,-x);x+=0.13*sin(6.0*y+id);}
  float cap=0.64*level;
  float edge=max(abs(x)-halfSpan,max(-y,y-cap)*columns);
  float inside=1.0-smoothstep(-0.015,0.015,edge);
  float stripes=floor(max(y,0.0)*26.0)/max(cap*26.0,1.0);
  float seam=smoothstep(0.02,0.15,abs(fract(y*(22.0+columns*0.55))-0.5));
  float facet=0.20*step(0.57,(x+halfSpan)/(2.0*halfSpan));
  vec3 fill=ramp(0.31+0.40*stripes+facet+0.06*cos(id+origin));
  col=mix(col,fill*(0.70+0.30*seam),inside);
  col+=signalInk.rgb*(0.22*stroke(edge,0.014*weight)+0.32*exp(-abs(edge)*13.0))*(0.6+0.4*inside);
  float led=stroke((y-cap)*columns,0.035*weight)*step(abs(x),halfSpan);
  col=mix(col,highlight.rgb,clamp(led,0.0,1.0));
`,
);

export const oscilloscope = makeShader(
  'An oscilloscope plots a carrier and sample-accurate trace in four coordinate systems.',
  `
  vec2 q=p;float x=q.x,y=q.y;
  float layers=clamp(floor(repeats*0.47),2.0,10.0);
  float r=length(q),a=atan(q.y,q.x)/TAU+0.5;
  float distanceToTrace=1.0, halo=0.0;
  for(int i=0;i<10;i++){
    float n=float(i);if(n>=layers)break;
    float spread=(n+0.5)/layers;
    float z=t*0.38+n*0.7;
    float d;
    if(form==0){
      float flow=0.035*sin(x*13.0+z)+0.035*bend*cos(x*22.0-t+n);
      d=y-(spread-0.5)*0.76-flow-trace(x*0.66+0.5+0.067*n)*0.12;
    }else if(form==1){
      float radius=0.08+0.36*spread;
      float edge=radius+0.042*cos(TAU*a*(2.0+floor(repeats*.32))+z)+0.025*bend*sin(TAU*a*7.0-t);
      d=r-edge-trace(a+n*0.032)*0.092;
    }else if(form==2){
      float carrier=0.12*sin(x*(3.0+repeats*0.25)+z)+0.031*bend*cos(x*18.0-t);
      float a1=abs(y-(spread-0.5)*0.56-carrier-trace(0.5+x+n*.042)*.082);
      float a2=abs(x-(spread-.5)*1.09-0.11*sin(y*9.0-z)-trace(.5+y-n*.042)*.085);
      d=min(a1,a2);
    }else{
      vec2 v=turn(q,0.32*sin(z*0.48)+spread*1.85);
      float theta=atan(v.y,v.x);
      float radius=.22+.15*cos(2.0*theta+n*.27+t*.13)+.035*cos(4.0*theta-z)*bend;
      d=r-radius-trace(theta/TAU+n*.027)*.093;
    }
    float width=(.0014+.0015*weight)*(1.+.35*prismAudio.w);
    float line=stroke(d,width);
    col=mix(col,ramp(.30+.57*spread),line*.93);
    halo+=.12*exp(-abs(d)/(width*3.5));distanceToTrace=min(distanceToTrace,abs(d));
  }
  col+=signalInk.rgb*min(halo,.34);col=mix(col,highlight.rgb,stroke(distanceToTrace,.0008*weight)*.67);
`,
);

export const tessera = makeShader(
  'Mechanical tiles pivot around band-driven resonators.',
  `
  vec2 q=p*(repeats*.66);
  if(form==1)q=vec2(q.x+0.5*q.y,q.y*.866);
  if(form==2)q=turn(q,0.7854)*vec2(.8,1.35);
  if(form==3)q.x+=floor(q.y)*.5;
  vec2 id=floor(q),z=fract(q)-.5;
  float note=fract(dot(id,vec2(.38197,.23607))+origin*.16);
  float strength=energy(note),beat=.33*prismAudio.x+.23*strength;
  float phase=TAU*note+t*.54;
  float span=.27+.06*cos(phase)+.105*(bend+beat);
  vec2 v=turn(z,0.34*sin(phase)*(0.25+bend)+beat*(mod(id.x+id.y,2.0)-.5));
  float d;
  if(form==0)d=max(abs(v.x),abs(v.y)) - span;
  else if(form==1)d=max(abs(v.y),dot(abs(v),vec2(.866,.5)))-span;
  else if(form==2)d=abs(v.x)+abs(v.y)-span*1.27;
  else {v.x*=mix(-1.,1.,mod(id.x+id.y,2.));d=max(-v.y,dot(vec2(abs(v.x),v.y),vec2(.866,.5)))-span*.73;}
  float fill=1.0-smoothstep(-.015,.015,d), ridge=stroke(d,0.017*weight);
  float facet=.5+.5*sin(phase+3.8*v.x-3.0*v.y);
  col=mix(col,ramp(.25+.32*note+.13*facet+beat*.32),fill);
  float inlay=stroke(d+span*(.27+.16*bend),.012*weight);
  float bolt=1.0-smoothstep(.035,.056,length(v)-.015*strength);
  col=mix(col,highlight.rgb,ridge*.77+bolt*.22);
  col=mix(col,signalInk.rgb,inlay*(.46+.48*facet));
`,
);

export const polar = makeShader(
  'A radial spectrum analyzer uses FFT bins to deform engraving and ray spacing.',
  `
  float a=atan(p.y,p.x),r=length(p);
  float spokes=floor(repeats+0.5);
  float u=fract(a/TAU+.5+origin*.07);
  float band=energy(u),carrier=0.5+0.5*sin(a*spokes+t*.55);
  float radius=r;
  if(form==0)radius+=.048*(a/TAU)+.014*sin(a*4.0-t)+band*.038;
  if(form==1)radius*=1.0+.14*cos(a*spokes+2.4*r-t)+.12*band;
  if(form==2)radius+=.046*cos(a*(3.0+floor(spokes*.25))+t*.40)+.026*sin(a*spokes)*bend;
  if(form==3)radius=length(p+(.044+.044*bend)*vec2(sin(3.*a-t*.44),cos(2.*a+t*.31)));
  float groove=fract(radius*(9.0+spokes*.45)-.10*t+.24*band),d=abs(groove-.5);
  float ink=stroke(d,.035*weight+.014*prismAudio.z);
  float hand=abs(fract(a/TAU*spokes-radius*(form==1?1.8:.52)+t*.07)-.5);
  float rays=stroke(hand,.018*weight);
  float envelope=smoothstep(.026,.075,r)*(1.0-smoothstep(.38,.51,radius+.024*sin(3.*a+t)));
  float bevel=.5+.5*cos(TAU*groove);
  vec3 plate=ramp(.19+.17*bevel+.09*carrier+.12*band);
  col=mix(col,plate,envelope*.87);
  col=mix(col,ramp(.45+.38*carrier+.13*prismAudio.x),ink*envelope);
  col+=signalInk.rgb*rays*envelope*(.26+.38*bend);
  float rim=stroke(radius-(.34+.045*sin(t*.26)+.035*band),.0028*weight);
  col=mix(col,highlight.rgb,rim*envelope*.92);
`,
);

export const loom = makeShader(
  'Crossing bands alternate over and under as waveform and timbre change the weave.',
  `
  vec2 q=p;
  float pitch=repeats*.68;
  if(form==1)q=vec2(q.x+q.y*.55,q.y-q.x*.25);
  if(form==2){float r=length(q);q=vec2(atan(q.y,q.x)/TAU*1.5,r*1.35);}
  if(form==3)q=vec2(q.x+abs(q.y)*.85,q.y);
  float h=q.y*pitch+.24*sin(q.x*7.0-t*.52)*(0.4+bend)+.28*trace(q.x*.78+origin);
  float v=q.x*pitch+.20*cos(q.y*9.0+t*.37)*(0.4+bend)+.23*trace(q.y*.81+t*.025);
  float row=floor(h),colId=floor(v);
  float a=abs(fract(h)-.5),b=abs(fract(v)-.5);
  float w=.16+.085*weight+.047*prismAudio.x;
  float crossA=1.0-smoothstep(w-.009,w+.009,a),crossB=1.0-smoothstep(w-.009,w+.009,b);
  float over=mod(row+colId*(form==1?2.0:1.0),form==1?3.0:2.0)<1.0?1.0:0.0;
  float wa=crossA*(1.0-crossB*(1.0-over)),wb=crossB*(1.0-crossA*over);
  float aGlint=pow(max(0.0,1.0-a/w),2.0),bGlint=pow(max(0.0,1.0-b/w),2.0);
  float bandA=energy(fract(row*.161+origin)),bandB=energy(fract(colId*.217-origin));
  vec3 yarnA=ramp(.40+.20*aGlint+.14*bandA+.06*cos(row*.74+t*.22));
  vec3 yarnB=ramp(.57+.26*bGlint+.10*bandB+.055*sin(colId*.67-t*.12));
  float grainA=.89+.11*cos(TAU*8.0*h),grainB=.89+.11*cos(TAU*8.0*v);
  col=col*(1.0-max(wa,wb))+wa*yarnA*grainA+wb*yarnB*grainB;
`,
);

export const strata = makeShader(
  'Layered spectral landscapes cast a distinct ridge silhouette at each depth.',
  `
  col=mix(ground.rgb,shade.rgb,clamp(.28+p.y*.42,0.,.65));
  float dSun=length(p-vec2(.27*sin(origin),.17));
  float sun=(1.0-smoothstep(.056,.059,dSun))*(.52+.17*prismAudio.z);
  col=mix(col,mix(signalInk.rgb,highlight.rgb,.25),sun);
  int ridges=int(clamp(floor(repeats*.55),4.0,12.0));
  for(int i=0;i<12;i++){
    if(i>=ridges)break;
    float z=float(i)/float(ridges-1);
    float x=p.x*(2.3+2.4*z)+t*(.072+.12*z)+origin+float(i)*.76;
    float hills=.094*sin(2.0*x)+.043*sin(5.0*x)+.019*sin(10.5*x);
    if(form==1)hills=abs(hills)*1.18-.042+.026*cos(9.0*x);
    if(form==2)hills=(floor(hills*(28.+24.*bend))+.2)/(28.+24.*bend);
    if(form==3)hills=hills*(.50+.95*abs(sin(p.x*2.3)))+.093*abs(p.x)-.07;
    float hz=fract(floor((p.x+.93)*19.)*.023+z*.37);
    float sound=(.027+.056*z)*energy(hz)+(.023+.030*bend)*trace(p.x*.72+z*.31);
    float height=.19-z*.48+hills*(.75+.60*bend)+sound;
    float d=p.y-height;
    float mask=1.0-smoothstep(-.002,.002,d);
    float color=.22+.42*(1.0-z)+.065*sin(float(i)*1.77+origin);
    vec3 rock=ramp(color)*(.83+.15*exp(-abs(d)*23.));
    col=mix(col,rock,mask);
    col=mix(col,ramp(.56+.32*(1.0-z)),stroke(d,.0011*weight)*(0.67+prismAudio.y*.22));
  }
`,
);

const gradeHeader = {
  ISFVSN: '2',
  DESCRIPTION: 'Grade the feedback decks through five inks and fold their coordinate plane.',
  INPUTS: [
    { NAME: 'plate', LABEL: 'Feedback image', TYPE: 'image' },
    { NAME: 'fold', LABEL: 'Fold geometry (0–3)', TYPE: 'long', MIN: 0, MAX: 3, DEFAULT: 0 },
    scalar('bias', 'Print exposure', 0.6, 2.6, 1.45),
    scalar('axis', 'Fold angle', -0.8, 0.8, 0),
    ...colors,
  ],
};
export const grade =
  '/*' +
  JSON.stringify(gradeHeader, null, 2) +
  '*/\n' +
  `
void main(){
  vec2 uv=isf_FragNormCoord;
  vec2 p=uv-.5;float c=cos(axis),s=sin(axis);p=mat2(c,-s,s,c)*p;
  if(fold==1)p.x=abs(p.x);
  else if(fold==2)p=vec2(abs(p.y),p.x);
  else if(fold==3){float a=atan(p.y,p.x);float k=1.5707963;a=abs(mod(a+.5*k,k)-.5*k);p=length(p)*vec2(cos(a),sin(a));}
  p=mat2(c,s,-s,c)*p;
  vec3 src=IMG_NORM_PIXEL(plate,clamp(p+.5,0.0,1.0)).rgb;
  float luminance=mix(dot(src,vec3(.24,.56,.20)),max(max(src.r,src.g),src.b),.34);
  float ink=4.*pow(clamp(1.-pow(max(0.,1.-luminance),bias),0.,1.),.82);
  vec3 outInk=ink<1.?mix(ground.rgb,shade.rgb,ink):
              ink<2.?mix(shade.rgb,bodyInk.rgb,ink-1.):
              ink<3.?mix(bodyInk.rgb,signalInk.rgb,ink-2.):mix(signalInk.rgb,highlight.rgb,ink-3.);
  gl_FragColor=vec4(mix(outInk,src,.085),1.0);
}`;
