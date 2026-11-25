// Native ISF for the editable lower-layer feedback instrument.
export const feedbackLantern = `/*{
  "ISFVSN":"2",
  "DESCRIPTION":"Accumulate the live layers below this filter into a rotating, scaling video feedback loop.",
  "INPUTS":[
    {"NAME":"inputImage","TYPE":"image","LABEL":"Lower-layer image"},
    {"NAME":"liveGain","TYPE":"float","LABEL":"Live input gain","MIN":0,"MAX":2,"DEFAULT":0.72},
    {"NAME":"retention","TYPE":"float","LABEL":"Feedback retention","MIN":0,"MAX":1,"DEFAULT":0.91},
    {"NAME":"turn","TYPE":"float","LABEL":"Feedback rotation (degrees/frame)","MIN":-12,"MAX":12,"DEFAULT":0.8},
    {"NAME":"magnification","TYPE":"float","LABEL":"Feedback zoom (per frame)","MIN":0.85,"MAX":1.15,"DEFAULT":1.015},
    {"NAME":"blackLevel","TYPE":"float","LABEL":"Input black level","MIN":0,"MAX":0.35,"DEFAULT":0.035}
  ],
  "PASSES":[{"TARGET":"echo","PERSISTENT":true},{}]
}*/
void main() {
  vec2 uv = isf_FragNormCoord;
  if (PASSINDEX == 0) {
    vec3 incoming = max(IMG_NORM_PIXEL(inputImage,uv).rgb - blackLevel, vec3(0.0)) / (1.0 - blackLevel);
    float aspect = RENDERSIZE.x / RENDERSIZE.y;
    vec2 point = (uv - 0.5) * vec2(aspect, 1.0);
    float angle = radians(turn);
    float co = cos(angle), si = sin(angle);
    vec2 sampleAt = (mat2(co,-si,si,co) * point) / magnification;
    sampleAt = sampleAt / vec2(aspect,1.0) + 0.5;
    vec3 old = vec3(0.0);
    if (all(greaterThanEqual(sampleAt,vec2(0.0))) && all(lessThanEqual(sampleAt,vec2(1.0)))) {
      old = IMG_NORM_PIXEL(echo,sampleAt).rgb;
    }
    gl_FragColor = vec4(incoming * liveGain + old * retention,1.0);
  } else {
    gl_FragColor = vec4(IMG_THIS_NORM_PIXEL(echo).rgb,1.0);
  }
}`;
