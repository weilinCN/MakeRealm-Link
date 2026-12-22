'use strict';
// Signed distances in artwork coordinates. A point draws a perimeter, broadens
// into a luminous surface, then passes behind a sheet of smooth optical glass.
const Prism=(()=>{
 const fs=`precision highp float;
 uniform vec2 resolution, pointer;
 uniform float seconds, progress;
 float bell(float x){return exp(-x*x);}
 float noise(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
 // Consecutive hues of a spectrum in softly overlapping lobes.
 vec3 spectral(float hue){
  vec3 h=clamp(abs(mod(hue*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);
  h=h*h*(3.-2.*h);
  return mix(vec3(.11,.235,.43),vec3(.95,.77,.97),h);
 }
 void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float t=seconds*.24;
  float grain=noise(gl_FragCoord.xy)-.5;
  vec2 p=uv+grain*.0007-pointer*.032;
  float x=1.-p.x, y=p.y;
  float grow=smoothstep(.02,.61,progress), bloom=smoothstep(.11,1.,progress);
  float drift=.038*cos(t+x*4.9);
  float bend=.39+.37*sin(t*.76);
  float u=x*1.03+.045*sin(y*3.25+t*.7);
  float hue=.175+.892*u+.079*y+.028*sin(t*.64);
  vec3 cold=vec3(.045,.12,.343);
  vec3 color=mix(vec3(.052,.089,.19),vec3(.28,.41,.63),.62*y+x*.28);
  float sweep=(.75-.23*x+.186*cos(6.7*x+.64)+drift);
  float d=y-sweep;
  vec3 ray=spectral(hue);
  color=mix(color,ray,.46*bell(d*1.93));
  color=mix(color,spectral(hue+.07),.36*bell((d-.4)*3.));
  float dotD=length(vec2((x-grow*1.23+.12)*1.777,d));
  color+=vec3(1.,.91,.77)*(1.-bloom)*(.57*bell(dotD*54.)+.35*bell(dotD*19.));
  color=mix(color,vec3(.89,.86,.84),(1.-bloom)*(.32*bell(d*34.)+.5*bell(d*320.))*(1.-smoothstep(1.2*grow-.17,1.2*grow-.11,x)));
  vec3 surface=color;
  for(int i=0;i<4;i++){
   float l=float(i);
   float line=sweep+.127-.135*l+.171*sin(4.9*x+.84*l+bend)+.049*cos(4.7*x-.9*l-bend);
   float dist=y-line;
   float f=.15+.12*cos(x*5.9+l*2.4+bend);
   float r=dist/(f+.05);
   vec3 glass=spectral(hue+.016*l-.06*r);
   vec3 spec=mix(glass,vec3(.90,.94,1.),.68);
   glass=mix(glass,cold,.78*smoothstep(.0,1.36,-r));
   glass=mix(glass,spec,.79*bell((r+.41)*1.4));
   float fade=mix(43.,460.,.5+.5*sin(8.*x+l*3.+t));
   float alpha=1.-smoothstep(-1.5/fade,.002,dist);
   surface=mix(surface,glass,alpha*.72);
   surface=mix(surface,cold,.33*bell((dist-.036)*12.)*(1.-alpha));
   surface+=spec*(.24*bell((dist+.009)*74.)+.22*bell((dist-.0016)*fade));
   surface+=vec3(.16,.15,.16)*bell((dist+.004)*465.);
   surface-=vec3(.18,.13,.08)*bell((dist-.006)*150.);
   surface+=glass*.11*bell((dist-.02)*64.);
  }
  color=mix(color,surface,bloom);
  color=mix(color,vec3(.034,.071,.181),.59*bell((p.y+.063)*3.6));
  color=mix(color,vec3(.10,.146,.26),.36*bell((p.y-1.05)*5.));
  color=mix(color,vec3(.66,.69,.80),.054);
  color=min(color,vec3(.65))+.234*(1.-exp(-max(vec3(0.),color-.65)*4.3));
  gl_FragColor=vec4(color+grain*.012,1.);
 }
 `;
 function renderer(canvas){
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false,preserveDrawingBuffer:false,depth:false,stencil:false});
  if(!gl)return;
  const program=gl.createProgram();
  function shader(type,src){
   const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);
   if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
   gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  shader(gl.VERTEX_SHADER,'attribute vec2 xy;void main(){gl_Position=vec4(xy,0.,1.);}');shader(gl.FRAGMENT_SHADER,fs);
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('WebGL');
  gl.useProgram(program);
  const coords=gl.getAttribLocation(program,'xy');
  const quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,quad);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(coords);gl.vertexAttribPointer(coords,2,gl.FLOAT,false,0,0);
  const loc=name=>gl.getUniformLocation(program,name);
  const time=loc('seconds'),progress=loc('progress'),pointer=loc('pointer');
  gl.uniform2f(loc('resolution'),canvas.width,canvas.height);
  return (s,k=1,x=0,y=0)=>{
   gl.uniform1f(time,s);gl.uniform1f(progress,k);gl.uniform2f(pointer,x,y);gl.drawArrays(gl.TRIANGLES,0,3)
  }
 }
 return {renderer}
})();
