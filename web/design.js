'use strict';
// A pair of linked glass forms. Each vertex belongs to an actual ring.
// Fall back to the engraved vector mark when a WebGL2 context is unavailable.
(()=>{
 const plate=document.querySelector('#scenery'),gate=document.querySelector('#gate');
 const canvas=document.createElement('canvas'),control=document.querySelector('#playArt');
 const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true,powerPreference:'low-power'});
 if(!gl)return;
 const vertex=`#version 300 es
 precision highp float;
 uniform float side,t,roll,tilt;
 uniform vec2 size;
 out vec3 normal;
 out float across;
 out float occ;
 out float deep;
 const float tau=6.28318530718;
 mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
 vec3 form(float u,float v){
   float spin=u*1.5+side*.43+t*.115;
   vec2 p=rot(spin)*vec2(.415*cos(v),.221*sin(v));
   float radius=1.+p.x+.045*cos(u*3.+t*.11);
   return vec3(cos(u)*radius,sin(u)*radius,p.y+.105*sin(2.*u+side));
 }
 void main(){
   int lane=gl_VertexID%6;
   int cell=gl_VertexID/6;
   float u=float(cell%200+((lane==1||lane==4||lane==5)?1:0))*tau/200.;
   float v=float(cell/200+((lane==2||lane==3||lane==5)?1:0))*tau/128.;
   vec3 p=form(u,v);
   vec3 n=normalize(cross(form(u+.001,v)-p,form(u,v+.001)-p));
   float angle=side*.74+tilt;
   p.yz=rot(angle)*p.yz;n.yz=rot(angle)*n.yz;
   p.x+=side*.656;
   vec3 other=p;other.x+=side*.656;other.yz=rot(side*.74-tilt)*other.yz;
   float distance=length(vec2(length(other.xy)-1.,other.z));
   occ=smoothstep(.16,1.26,distance);
   p.xy=rot(roll)*p.xy;n.xy=rot(roll)*n.xy;
   p.xz=rot(.105+tilt*.53)*p.xz;n.xz=rot(.105+tilt*.53)*n.xz;
   normal=n;across=v/tau;deep=p.z;
   gl_Position=vec4(p.xy*size,-p.z*.35,1.);
 }`;
 const fragment=`#version 300 es
 precision highp float;
 in vec3 normal;
 in float across;
 in float occ;
 in float deep;
 uniform float side;
 out vec4 col;
 void main(){
  vec3 n=normalize(normal);
  float key=dot(n,normalize(vec3(-.54,.78,.48)));
  float fill=dot(n,normalize(vec3(.77,-.39,.4)));
  float rim=pow(1.-clamp(n.z,0.,1.),3.);
  vec3 r=reflect(vec3(0.,0.,-1.),n);
  float sky=r.y-.39*r.x;
  float panel=smoothstep(.15,.58,sky);
  float strip=1.-smoothstep(.02,.073,abs(sky-.62));
  float sidePanel=pow(max(dot(r,normalize(vec3(.87,.23,-.36))),0.),14.);
  float loPanel=pow(max(dot(r,normalize(vec3(-.24,-.8,-.5))),0.),20.);
  float haze=smoothstep(-.54,1.,key);
  float shade=(.265+.46*haze+.216*max(fill,0.)+.09*deep)*(.6+.4*occ);
  float film=.5+.5*sin(n.y*3.+n.x*2.+across*6.2831853*2.);
  vec3 shadeColor=side>0.?vec3(.157,.194,.424):vec3(.163,.263,.416);
  vec3 midColor=side>0.?mix(vec3(.462,.583,.861),vec3(.65,.572,.868),film):mix(vec3(.526,.698,.904),vec3(.708,.782,.858),film);
  vec3 topColor=side>0.?vec3(.949,.946,1.):vec3(1.,.997,.992);
  vec3 ink=mix(shadeColor,midColor,smoothstep(.17,.58,shade));
  ink=mix(ink,topColor,smoothstep(.47,.944,shade));
  ink+=vec3(.04,.03,.07)*max(fill,0.);
  ink=mix(ink,vec3(1.),.17*panel+.13*strip+.83*sidePanel+.51*loPanel);
  ink=mix(ink,vec3(.99,.999,1.),.82*rim);
  float rings=across*64.;
  float visible=1.-smoothstep(.26,.8,fwidth(rings));
  float groove=1.-smoothstep(.012,.21,min(fract(rings),1.-fract(rings)));
  ink+=(.019*sin(rings*6.283185)-.072*groove)*visible;
  float caustic=pow(1.-smoothstep(0.,.15,abs(r.y+.68*r.x+.49)),2.);
  ink+=vec3(.04,.085,.115)*caustic+.029*rim;
  col=vec4(ink,1.);
 }`;
 function shader(type,source){
  const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){gl.deleteShader(s);return null}return s
 }
 const v=shader(gl.VERTEX_SHADER,vertex),f=shader(gl.FRAGMENT_SHADER,fragment);if(!v||!f)return;
 const p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);
 if(!gl.getProgramParameter(p,gl.LINK_STATUS))return;
 gl.useProgram(p);gl.enable(gl.DEPTH_TEST);gl.enable(gl.CULL_FACE);
 const ids={};for(const name of ['size','t','roll','tilt','side'])ids[name]=gl.getUniformLocation(p,name);
 plate.append(canvas);plate.classList.add('relief');control.hidden=false;
 let x=0,y=0,tx=0,ty=0,phase=0,paused=false,raf=0,last=0,broken=false;
 function draw(now){
  raf=0;
  if(document.hidden||broken||!canvas.clientWidth||!canvas.clientHeight)return;
  const dt=Math.min(.1,Math.max(0,now-last)/1000);last=now;
  const moving=!paused&&!LinkMotion.reduced&&!gate.hidden;
  if(moving){
   const ease=1-Math.exp(-dt*5);x+=(tx-x)*ease;y+=(ty-y)*ease;phase+=dt
  }
  const pixel=Math.min(2.3,Math.max(1.65,devicePixelRatio),1400/canvas.clientWidth);
  const w=Math.round(canvas.clientWidth*pixel),h=Math.round(canvas.clientHeight*pixel);
  if(w!==canvas.width||h!==canvas.height){canvas.width=w;canvas.height=h}
  gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const s=Math.min(w/4.39,h/3.76)*(1.+.017*Math.sin(phase*.64));
  gl.uniform2f(ids.size,s*2/w,s*2/h);
  gl.uniform1f(ids.t,phase);
  gl.uniform1f(ids.roll,.49+x*.10+.055*Math.sin(phase*.45));
  gl.uniform1f(ids.tilt,.035-y*.18+.085*Math.sin(phase*.64));
  for(const side of [-1,1]){gl.uniform1f(ids.side,side);gl.drawArrays(gl.TRIANGLES,0,200*128*6)}
  if(moving)raf=requestAnimationFrame(frame)
 }
 function frame(t){if(t-last<32){raf=requestAnimationFrame(frame);return}draw(t)}
 function wake(){if(!raf)raf=requestAnimationFrame(draw)}
 const welcome=document.querySelector('.welcomeMark');
 function update(){
  if(!broken&&gate.hidden&&canvas.parentElement!==welcome)welcome.append(canvas);
  if(!broken&&!gate.hidden&&canvas.parentElement!==plate)plate.append(canvas);
  control.hidden=LinkMotion.reduced||broken;
  control.title=paused?'播放双环动画':'暂停双环动画';control.setAttribute('aria-label',control.title);
  control.setAttribute('aria-pressed',String(paused));wake()
 }
 control.onclick=()=>{paused=!paused;update()};
 gate.addEventListener('pointermove',e=>{tx=e.clientX/innerWidth*2-1;ty=e.clientY/innerHeight*2-1},{passive:true});
 gate.addEventListener('pointerleave',()=>{tx=ty=0});
 canvas.addEventListener('webglcontextlost',()=>{broken=true;plate.classList.remove('relief');canvas.remove();control.hidden=true});
 new ResizeObserver(wake).observe(canvas);
 const observer=new MutationObserver(update);observer.observe(gate,{attributes:true,attributeFilter:['hidden']});observer.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
 document.addEventListener('visibilitychange',wake);update()
})();
