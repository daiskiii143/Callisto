import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { WebView } from 'react-native-webview';

export interface FlowSphereCanvasProps {
  /** Logical square display size in dp/px. Defaults to 288 (w-72 h-72). */
  size?: number;
  /** Pauses the particle animation loop (e.g. when the screen is unfocused). */
  paused?: boolean;
}

const CANVAS_BASE = 300;

function drawFlowSphereFrame(
  ctx: CanvasRenderingContext2D,
  shells: Array<{
    radius: number;
    speedY: number;
    speedX: number;
    speedW: number;
    pts: Array<{ x: number; y: number; z: number; w: number; phase: number; isFocal: boolean }>;
  }>,
  filaments: Array<{ radius: number; tiltX: number; tiltZ: number; speed: number }>,
  t: number,
) {
  const cx = CANVAS_BASE / 2;
  const cy = CANVAS_BASE / 2;
  const fov = 360;

  const project3D = (x: number, y: number, z: number) => {
    const scale = fov / (fov - z);
    return {
      sx: cx + x * scale,
      sy: cy + y * scale,
      scale,
      depth: Math.max(0, Math.min(1, (z + 124) / 248)),
    };
  };

  const rotatePoint = (x: number, y: number, z: number, ay: number, ax: number) => {
    const cosY = Math.cos(ay);
    const sinY = Math.sin(ay);
    const cosX = Math.cos(ax);
    const sinX = Math.sin(ax);
    const x1 = x * cosY - z * sinY;
    const z1 = z * cosY + x * sinY;
    const y2 = y * cosX - z1 * sinX;
    const z2 = z1 * cosX + y * sinX;
    return { x: x1, y: y2, z: z2 };
  };

  ctx.clearRect(0, 0, CANVAS_BASE, CANVAS_BASE);

  // Faint inner volumetric core glow (frosted graphite/silver refraction)
  const outerHalo = ctx.createRadialGradient(cx, cy, 18, cx, cy, 146);
  outerHalo.addColorStop(0, 'rgba(200, 210, 227, 0.08)');
  outerHalo.addColorStop(0.45, 'rgba(150, 165, 190, 0.035)');
  outerHalo.addColorStop(1, 'rgba(6, 6, 8, 0)');
  ctx.fillStyle = outerHalo;
  ctx.beginPath();
  ctx.arc(cx, cy, 146, 0, Math.PI * 2);
  ctx.fill();

  const innerCore = ctx.createRadialGradient(cx - 18, cy - 20, 4, cx, cy, 74);
  innerCore.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
  innerCore.addColorStop(0.45, 'rgba(180, 192, 212, 0.045)');
  innerCore.addColorStop(1, 'rgba(6, 6, 8, 0)');
  ctx.fillStyle = innerCore;
  ctx.beginPath();
  ctx.arc(cx, cy, 74, 0, Math.PI * 2);
  ctx.fill();

  // Hairline latitude/longitude flow filaments
  for (let f = 0; f < filaments.length; f += 1) {
    const fil = filaments[f];
    if (!fil) continue;
    const segs = 72;
    const rotPhase = t * fil.speed;
    for (let s = 0; s < segs; s += 1) {
      const a0 = (s / segs) * Math.PI * 2;
      const a1 = ((s + 1) / segs) * Math.PI * 2;

      let p0 = rotatePoint(
        Math.cos(a0) * fil.radius,
        0,
        Math.sin(a0) * fil.radius,
        rotPhase,
        fil.tiltX,
      );
      p0 = rotatePoint(p0.x, p0.y, p0.z, fil.tiltZ, 0.15);
      let p1 = rotatePoint(
        Math.cos(a1) * fil.radius,
        0,
        Math.sin(a1) * fil.radius,
        rotPhase,
        fil.tiltX,
      );
      p1 = rotatePoint(p1.x, p1.y, p1.z, fil.tiltZ, 0.15);

      const pr0 = project3D(p0.x, p0.y, p0.z);
      const pr1 = project3D(p1.x, p1.y, p1.z);
      const avgDepth = (pr0.depth + pr1.depth) * 0.5;
      const fAlpha = 0.02 + Math.pow(avgDepth, 1.8) * 0.16;

      ctx.beginPath();
      ctx.moveTo(pr0.sx, pr0.sy);
      ctx.lineTo(pr1.sx, pr1.sy);
      ctx.strokeStyle = `rgba(200, 210, 227, ${fAlpha.toFixed(3)})`;
      ctx.lineWidth = 0.45 + avgDepth * 0.35;
      ctx.stroke();
    }
  }

  // Collect & depth-sort all 4D particles across the 3 shells
  const allProjected: Array<{
    sx: number;
    sy: number;
    depth: number;
    scale: number;
    isFocal: boolean;
    shellIdx: number;
  }> = [];
  const focalNodes: typeof allProjected = [];

  for (let sh = 0; sh < shells.length; sh += 1) {
    const shell = shells[sh];
    if (!shell) continue;
    const ay = t * shell.speedY;
    const ax = 0.25 + Math.sin(t * shell.speedX) * 0.35;

    for (let i = 0; i < shell.pts.length; i += 1) {
      const pt = shell.pts[i];
      if (!pt) continue;
      // 4D XW rotation modulation
      const wPhase = t * shell.speedW + pt.phase;
      const rMod = shell.radius * (0.94 + Math.sin(wPhase) * 0.06);
      const swirl = Math.cos(wPhase * 0.7) * 0.08;

      const x0 = (pt.x * Math.cos(swirl) - pt.z * Math.sin(swirl)) * rMod;
      const z0 = (pt.z * Math.cos(swirl) + pt.x * Math.sin(swirl)) * rMod;
      const y0 = pt.y * rMod;

      const rot = rotatePoint(x0, y0, z0, ay, ax);
      const proj = project3D(rot.x, rot.y, rot.z);

      const item = {
        sx: proj.sx,
        sy: proj.sy,
        depth: proj.depth,
        scale: proj.scale,
        isFocal: pt.isFocal,
        shellIdx: sh,
      };
      allProjected.push(item);
      if (pt.isFocal && proj.depth > 0.42) {
        focalNodes.push(item);
      }
    }
  }

  allProjected.sort((a, b) => a.depth - b.depth);

  // Delicate curved energy arcs connecting drifting focal nodes
  for (let a = 0; a < focalNodes.length; a += 1) {
    for (let b = a + 1; b < focalNodes.length; b += 1) {
      const n1 = focalNodes[a];
      const n2 = focalNodes[b];
      if (!n1 || !n2) continue;
      const dx = n2.sx - n1.sx;
      const dy = n2.sy - n1.sy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 28 && dist < 96) {
        const arcDepth = (n1.depth + n2.depth) * 0.5;
        const arcAlpha = (1 - dist / 96) * arcDepth * 0.28;
        const mx = (n1.sx + n2.sx) * 0.5;
        const my = (n1.sy + n2.sy) * 0.5;
        const ctrlX = mx + (mx - cx) * 0.22;
        const ctrlY = my + (my - cy) * 0.22;

        ctx.beginPath();
        ctx.moveTo(n1.sx, n1.sy);
        ctx.quadraticCurveTo(ctrlX, ctrlY, n2.sx, n2.sy);
        ctx.strokeStyle = `rgba(215, 225, 240, ${arcAlpha.toFixed(3)})`;
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    }
  }

  // Render particles with optical depth-of-field physics
  for (let j = 0; j < allProjected.length; j += 1) {
    const p = allProjected[j];
    if (!p) continue;
    const d = p.depth;

    if (d < 0.35) {
      const backAlpha = 0.04 + d * 0.22;
      const blurR = (1.1 + (0.35 - d) * 2.2) * p.scale;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, blurR, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(175, 186, 204, ${backAlpha.toFixed(3)})`;
      ctx.fill();
    } else if (d <= 0.72) {
      const midAlpha = 0.18 + ((d - 0.35) / 0.37) * 0.52;
      const midR = (0.65 + d * 0.95) * p.scale;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, midR, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(200, 210, 227, ${midAlpha.toFixed(3)})`;
      ctx.fill();
    } else {
      const fgAlpha = 0.72 + ((d - 0.72) / 0.28) * 0.28;
      const fgR = (0.85 + d * 1.15) * p.scale;

      if (p.isFocal || d > 0.84) {
        const bloomR = fgR * (p.isFocal ? 4.2 : 2.6);
        const bloom = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, bloomR);
        bloom.addColorStop(0, `rgba(235, 242, 255, ${p.isFocal ? 0.32 : 0.16})`);
        bloom.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = bloom;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, bloomR, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.sx, p.sy, p.isFocal ? fgR * 1.35 : fgR, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${fgAlpha.toFixed(3)})`;
      ctx.fill();
    }
  }
}

function createShells() {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const makeShell = (
    count: number,
    radius: number,
    speedY: number,
    speedX: number,
    speedW: number,
    layerBias: number,
  ) => {
    const pts = [];
    for (let i = 0; i < count; i += 1) {
      const y = 1 - (i / (count - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const theta = goldenAngle * i;
      const w = Math.cos(i * 0.41 + layerBias);
      pts.push({
        x: Math.cos(theta) * r,
        y,
        z: Math.sin(theta) * r,
        w,
        phase: i * 0.23 + layerBias,
        isFocal: (layerBias === 0 && i % 23 === 0) || (layerBias === 1.7 && i % 29 === 0),
      });
    }
    return { radius, speedY, speedX, speedW, pts };
  };

  return [
    makeShell(280, 118, 0.32, 0.14, 0.45, 0),
    makeShell(180, 86, -0.44, 0.22, -0.35, 1.7),
    makeShell(110, 52, 0.58, -0.28, 0.62, 3.4),
  ];
}

const FILAMENTS = [
  { radius: 118, tiltX: 0.42, tiltZ: 0.28, speed: 0.24 },
  { radius: 118, tiltX: -0.65, tiltZ: 0.72, speed: -0.19 },
  { radius: 86, tiltX: 0.88, tiltZ: -0.35, speed: 0.31 },
  { radius: 86, tiltX: -0.22, tiltZ: -0.84, speed: -0.27 },
  { radius: 52, tiltX: 0.55, tiltZ: 0.6, speed: 0.4 },
];

function buildNativeSphereHtml(reducedMotion: boolean): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent!important;display:flex;align-items:center;justify-content:center}
canvas{width:100%;height:100%;display:block;background:transparent!important}
</style></head><body><canvas id="c"></canvas><script>
(function(){
  var canvas=document.getElementById('c');
  var ctx=canvas.getContext('2d');
  var dpr=Math.min(window.devicePixelRatio||1,2);
  var size=300;
  canvas.width=size*dpr;
  canvas.height=size*dpr;
  ctx.scale(dpr,dpr);
  var cx=size/2,cy=size/2,fov=360,goldenAngle=Math.PI*(3-Math.sqrt(5));
  function makeShell(count,radius,speedY,speedX,speedW,layerBias){
    var pts=[];
    for(var i=0;i<count;i++){
      var y=1-(i/(count-1))*2,r=Math.sqrt(1-y*y),theta=goldenAngle*i,w=Math.cos(i*0.41+layerBias);
      pts.push({x:Math.cos(theta)*r,y:y,z:Math.sin(theta)*r,w:w,phase:i*0.23+layerBias,isFocal:(layerBias===0&&i%23===0)||(layerBias===1.7&&i%29===0)});
    }
    return{radius:radius,speedY:speedY,speedX:speedX,speedW:speedW,pts:pts};
  }
  var shells=[
    makeShell(280,118,0.32,0.14,0.45,0),
    makeShell(180,86,-0.44,0.22,-0.35,1.7),
    makeShell(110,52,0.58,-0.28,0.62,3.4)
  ];
  var filaments=[
    {radius:118,tiltX:0.42,tiltZ:0.28,speed:0.24},
    {radius:118,tiltX:-0.65,tiltZ:0.72,speed:-0.19},
    {radius:86,tiltX:0.88,tiltZ:-0.35,speed:0.31},
    {radius:86,tiltX:-0.22,tiltZ:-0.84,speed:-0.27},
    {radius:52,tiltX:0.55,tiltZ:0.60,speed:0.40}
  ];
  var t=0.65;
  var reduced=${reducedMotion ? 'true' : 'false'};
  function project3D(x,y,z){var scale=fov/(fov-z);return{sx:cx+x*scale,sy:cy+y*scale,scale:scale,depth:Math.max(0,Math.min(1,(z+124)/248))};}
  function rotatePoint(x,y,z,ay,ax){var cY=Math.cos(ay),sY=Math.sin(ay),cX=Math.cos(ax),sX=Math.sin(ax);var x1=x*cY-z*sY,z1=z*cY+x*sY;return{x:x1,y:y*cX-z1*sX,z:z1*cX+y*sX};}
  function draw(){
    ctx.clearRect(0,0,size,size);
    var oh=ctx.createRadialGradient(cx,cy,18,cx,cy,146);
    oh.addColorStop(0,'rgba(200,210,227,0.08)');oh.addColorStop(0.45,'rgba(150,165,190,0.035)');oh.addColorStop(1,'rgba(6,6,8,0)');
    ctx.fillStyle=oh;ctx.beginPath();ctx.arc(cx,cy,146,0,Math.PI*2);ctx.fill();
    var ic=ctx.createRadialGradient(cx-18,cy-20,4,cx,cy,74);
    ic.addColorStop(0,'rgba(255,255,255,0.11)');ic.addColorStop(0.45,'rgba(180,192,212,0.045)');ic.addColorStop(1,'rgba(6,6,8,0)');
    ctx.fillStyle=ic;ctx.beginPath();ctx.arc(cx,cy,74,0,Math.PI*2);ctx.fill();
    for(var f=0;f<filaments.length;f++){
      var fil=filaments[f],segs=72,rp=t*fil.speed;
      for(var s=0;s<segs;s++){
        var a0=(s/segs)*Math.PI*2,a1=((s+1)/segs)*Math.PI*2;
        var p0=rotatePoint(Math.cos(a0)*fil.radius,0,Math.sin(a0)*fil.radius,rp,fil.tiltX);p0=rotatePoint(p0.x,p0.y,p0.z,fil.tiltZ,0.15);
        var p1=rotatePoint(Math.cos(a1)*fil.radius,0,Math.sin(a1)*fil.radius,rp,fil.tiltX);p1=rotatePoint(p1.x,p1.y,p1.z,fil.tiltZ,0.15);
        var pr0=project3D(p0.x,p0.y,p0.z),pr1=project3D(p1.x,p1.y,p1.z),ad=(pr0.depth+pr1.depth)*0.5;
        ctx.beginPath();ctx.moveTo(pr0.sx,pr0.sy);ctx.lineTo(pr1.sx,pr1.sy);
        ctx.strokeStyle='rgba(200,210,227,'+(0.02+Math.pow(ad,1.8)*0.16).toFixed(3)+')';
        ctx.lineWidth=0.45+ad*0.35;ctx.stroke();
      }
    }
    var all=[],focal=[];
    for(var sh=0;sh<shells.length;sh++){
      var shell=shells[sh],ay=t*shell.speedY,ax=0.25+Math.sin(t*shell.speedX)*0.35;
      for(var i=0;i<shell.pts.length;i++){
        var pt=shell.pts[i],wp=t*shell.speedW+pt.phase,rM=shell.radius*(0.94+Math.sin(wp)*0.06),sw=Math.cos(wp*0.7)*0.08;
        var x0=(pt.x*Math.cos(sw)-pt.z*Math.sin(sw))*rM,z0=(pt.z*Math.cos(sw)+pt.x*Math.sin(sw))*rM,y0=pt.y*rM;
        var rot=rotatePoint(x0,y0,z0,ay,ax),pr=project3D(rot.x,rot.y,rot.z);
        var item={sx:pr.sx,sy:pr.sy,depth:pr.depth,scale:pr.scale,isFocal:pt.isFocal};
        all.push(item);if(pt.isFocal&&pr.depth>0.42)focal.push(item);
      }
    }
    all.sort(function(a,b){return a.depth-b.depth;});
    for(var a=0;a<focal.length;a++){
      for(var b=a+1;b<focal.length;b++){
        var n1=focal[a],n2=focal[b],dx=n2.sx-n1.sx,dy=n2.sy-n1.sy,dist=Math.sqrt(dx*dx+dy*dy);
        if(dist>28&&dist<96){
          var arcA=(1-dist/96)*((n1.depth+n2.depth)*0.5)*0.28,mx=(n1.sx+n2.sx)*0.5,my=(n1.sy+n2.sy)*0.5;
          ctx.beginPath();ctx.moveTo(n1.sx,n1.sy);ctx.quadraticCurveTo(mx+(mx-cx)*0.22,my+(my-cy)*0.22,n2.sx,n2.sy);
          ctx.strokeStyle='rgba(215,225,240,'+arcA.toFixed(3)+')';ctx.lineWidth=0.65;ctx.stroke();
        }
      }
    }
    for(var j=0;j<all.length;j++){
      var p=all[j],d=p.depth;
      if(d<0.35){
        ctx.beginPath();ctx.arc(p.sx,p.sy,(1.1+(0.35-d)*2.2)*p.scale,0,Math.PI*2);
        ctx.fillStyle='rgba(175,186,204,'+(0.04+d*0.22).toFixed(3)+')';ctx.fill();
      }else if(d<=0.72){
        ctx.beginPath();ctx.arc(p.sx,p.sy,(0.65+d*0.95)*p.scale,0,Math.PI*2);
        ctx.fillStyle='rgba(200,210,227,'+(0.18+((d-0.35)/0.37)*0.52).toFixed(3)+')';ctx.fill();
      }else{
        var fgR=(0.85+d*1.15)*p.scale;
        if(p.isFocal||d>0.84){
          var bR=fgR*(p.isFocal?4.2:2.6),bl=ctx.createRadialGradient(p.sx,p.sy,0,p.sx,p.sy,bR);
          bl.addColorStop(0,'rgba(235,242,255,'+(p.isFocal?0.32:0.16)+')');bl.addColorStop(1,'rgba(255,255,255,0)');
          ctx.fillStyle=bl;ctx.beginPath();ctx.arc(p.sx,p.sy,bR,0,Math.PI*2);ctx.fill();
        }
        ctx.beginPath();ctx.arc(p.sx,p.sy,p.isFocal?fgR*1.35:fgR,0,Math.PI*2);
        ctx.fillStyle='rgba(255,255,255,'+(0.72+((d-0.72)/0.28)*0.28).toFixed(3)+')';ctx.fill();
      }
    }
  }
  draw();
  var isPaused=false;
  var rafId=null;
  var prefersReduced=reduced||(window.matchMedia&&window.matchMedia('(prefers-reduced-motion:reduce)').matches);
  function loop(){
    if(isPaused||prefersReduced){rafId=null;return;}
    t+=0.014;draw();rafId=requestAnimationFrame(loop);
  }
  window.__callistoSetPaused=function(next){
    isPaused=!!next;
    if(isPaused){
      if(rafId!==null){cancelAnimationFrame(rafId);rafId=null;}
    }else if(!prefersReduced&&rafId===null){
      rafId=requestAnimationFrame(loop);
    }
  };
  if(!prefersReduced){rafId=requestAnimationFrame(loop);}
})();
</script></body></html>`;
}

export function FlowSphereCanvas({
  size = 288,
  paused = false,
}: FlowSphereCanvasProps) {
  const reducedMotion = useReducedMotion() ?? false;
  const webCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webViewRef = useRef<WebView<object>>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const effectivelyPaused = paused || !appActive;
  const nativeHtml = useMemo(
    () => buildNativeSphereHtml(reducedMotion),
    [reducedMotion],
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    webViewRef.current?.injectJavaScript(
      `window.__callistoSetPaused&&window.__callistoSetPaused(${effectivelyPaused ? 'true' : 'false'});true;`,
    );
  }, [effectivelyPaused]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }
    const canvas = webCanvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CANVAS_BASE * dpr;
    canvas.height = CANVAS_BASE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const shells = createShells();
    let t = 0.65;
    let rafId: number | null = null;

    drawFlowSphereFrame(ctx, shells, FILAMENTS, t);

    const systemReduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const startLoop = () => {
      if (reducedMotion || systemReduced || effectivelyPaused || isHidden() || rafId !== null) {
        return;
      }
      const loop = () => {
        if (effectivelyPaused || isHidden()) {
          rafId = null;
          return;
        }
        t += 0.014;
        drawFlowSphereFrame(ctx, shells, FILAMENTS, t);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      if (isHidden()) stopLoop();
      else startLoop();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    startLoop();

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopLoop();
    };
  }, [reducedMotion, effectivelyPaused]);

  if (Platform.OS === 'web') {
    return (
      <View
        style={[styles.wrap, { width: size, height: size }]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <canvas
          ref={webCanvasRef}
          style={{
            width: size,
            height: size,
            display: 'block',
            backgroundColor: 'transparent',
          }}
        />
      </View>
    );
  }

  return (
    <View
      style={[styles.wrap, { width: size, height: size }]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView<object>
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html: nativeHtml }}
        style={styles.nativeWebView}
        containerStyle={styles.nativeWebViewContainer}
        scrollEnabled={false}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        androidLayerType="hardware"
        overScrollMode="never"
        javaScriptEnabled
        pointerEvents="none"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  nativeWebViewContainer: {
    backgroundColor: 'transparent',
    flex: 1,
    width: '100%',
    height: '100%',
  },
  nativeWebView: {
    backgroundColor: 'transparent',
    flex: 1,
    width: '100%',
    height: '100%',
  },
});
