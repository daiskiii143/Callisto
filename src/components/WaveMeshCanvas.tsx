import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { WebView } from 'react-native-webview';

export interface WaveMeshCanvasProps {
  /** Logical display height in dp/px. Defaults to 144 (h-36). */
  height?: number;
  /** Pauses the wave animation loop (e.g. when the screen is unfocused). */
  paused?: boolean;
}

const BASE_W = 350;
const BASE_H = 152;
const RADIAL_MASK = 'radial-gradient(ellipse 74% 68% at 50% 50%, #000 32%, transparent 100%)';

function drawWaveFrame(ctx: CanvasRenderingContext2D, t: number) {
  const cols = 58;
  const rows = 16;
  const fov = 380;
  const pitch = 0.54;
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  ctx.clearRect(0, 0, BASE_W, BASE_H);

  const grid: Array<
    Array<{
      sx: number;
      sy: number;
      depth: number;
      scale: number;
      energy: number;
      crest: number;
    }>
  > = [];

  for (let r = 0; r < rows; r += 1) {
    const rowPts = [];
    const v = r / (rows - 1);
    const vc = v - 0.5;
    for (let c = 0; c < cols; c += 1) {
      const u = c / (cols - 1);
      const uc = u - 0.5;

      // 4D Lissajous ribbon warp
      const lissX = Math.sin(u * Math.PI * 2 + t * 0.65) * 6;
      const twist = Math.sin(u * Math.PI * 2.5 - t * 0.9) * vc * 18;
      const x3 = uc * 336 + lissX;
      const z3 = vc * 124 + Math.cos(u * Math.PI * 3 + t * 0.7) * 16;

      // Topographic ridge elevation
      const ridge1 = Math.sin(u * 5.8 + t * 1.15 + vc * 2.4);
      const ridge2 = Math.cos(u * 3.2 - t * 0.75 + Math.sin(v * Math.PI) * 1.6);
      const crestRaw = (ridge1 * 0.62 + ridge2 * 0.38) * 0.5 + 0.5;
      const y3 = -(ridge1 * 18 + ridge2 * 10 + twist * 0.35);

      // Rotate by camera pitch
      const yRot = y3 * cosP - z3 * sinP;
      const zRot = z3 * cosP + y3 * sinP;

      const scale = fov / (fov - zRot);
      const sx = BASE_W * 0.5 + x3 * scale;
      const sy = BASE_H * 0.54 + yRot * scale;
      const depth = Math.max(0, Math.min(1, (zRot + 90) / 180));

      const edgeFade = Math.pow(Math.sin(u * Math.PI), 0.75);
      const ribbonFade = Math.pow(Math.sin(v * Math.PI), 0.65);
      const energy = edgeFade * ribbonFade;
      const crest = Math.pow(crestRaw, 1.75);

      rowPts.push({ sx, sy, depth, scale, energy, crest });
    }
    grid.push(rowPts);
  }

  // Ultra-thin translucent contour lines along ridge crests
  for (let r = 0; r < rows; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < cols - 1; c += 1) {
      const p0 = row[c];
      const p1 = row[c + 1];
      if (!p0 || !p1) continue;
      const lineEnergy = Math.min(p0.energy, p1.energy) * ((p0.crest + p1.crest) * 0.5);
      if (lineEnergy > 0.16) {
        const lAlpha = (lineEnergy - 0.16) * (0.2 + p0.depth * 0.24);
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.strokeStyle = `rgba(212, 224, 244, ${Math.min(0.32, lAlpha).toFixed(3)})`;
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
    }
  }

  // Cross-rib contour filaments on highest peaks
  for (let r = 0; r < rows - 1; r += 1) {
    const row = grid[r];
    const nextRow = grid[r + 1];
    if (!row || !nextRow) continue;
    for (let c = 0; c < cols; c += 2) {
      const q0 = row[c];
      const q1 = nextRow[c];
      if (!q0 || !q1) continue;
      const cEnergy = Math.min(q0.energy, q1.energy) * ((q0.crest + q1.crest) * 0.5);
      if (cEnergy > 0.28) {
        const cAlpha = (cEnergy - 0.28) * 0.22;
        ctx.beginPath();
        ctx.moveTo(q0.sx, q0.sy);
        ctx.lineTo(q1.sx, q1.sy);
        ctx.strokeStyle = `rgba(205, 218, 240, ${Math.min(0.2, cAlpha).toFixed(3)})`;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
    }
  }

  // Render particles back-to-front with perspective foreshortening
  const flat = grid.flat().sort((a, b) => a.depth - b.depth);

  for (let k = 0; k < flat.length; k += 1) {
    const pt = flat[k];
    if (!pt || pt.energy < 0.04) continue;

    const lum = pt.energy * (0.24 + pt.crest * 0.76) * (0.35 + pt.depth * 0.65);

    if (pt.crest > 0.44 && pt.depth > 0.36 && pt.energy > 0.3) {
      const rad = (0.7 + pt.crest * 1.35) * pt.scale;
      if (pt.crest > 0.68) {
        const halo = ctx.createRadialGradient(pt.sx, pt.sy, 0, pt.sx, pt.sy, rad * 3.6);
        halo.addColorStop(0, `rgba(224, 236, 255, ${Math.min(0.34, lum * 0.42).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, rad * 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, rad, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.98, 0.42 + lum * 0.85).toFixed(3)})`;
      ctx.fill();
    } else {
      const mistRad = (0.55 + (1 - pt.depth) * 0.85) * pt.scale;
      const mistAlpha = Math.max(0.02, lum * 0.62);
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, mistRad, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(195, 206, 224, ${mistAlpha.toFixed(3)})`;
      ctx.fill();
    }
  }
}

function buildNativeWaveHtml(reducedMotion: boolean): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent!important;display:flex;align-items:center;justify-content:center}
.mask{width:100%;height:100%;display:flex;align-items:center;justify-content:center;-webkit-mask-image:${RADIAL_MASK};mask-image:${RADIAL_MASK};background:transparent!important}
canvas{width:100%;height:100%;display:block;background:transparent!important}
</style></head><body><div class="mask"><canvas id="w"></canvas></div><script>
(function(){
  var canvas=document.getElementById('w'),ctx=canvas.getContext('2d');
  var dpr=Math.min(window.devicePixelRatio||1,2),w=350,h=152;
  canvas.width=w*dpr;canvas.height=h*dpr;ctx.scale(dpr,dpr);
  var cols=58,rows=16,fov=380,pitch=0.54,cosP=Math.cos(pitch),sinP=Math.sin(pitch),t=0.8;
  var reduced=${reducedMotion ? 'true' : 'false'};
  function draw(){
    ctx.clearRect(0,0,w,h);
    var grid=[];
    for(var r=0;r<rows;r++){
      var rp=[],v=r/(rows-1),vc=v-0.5;
      for(var c=0;c<cols;c++){
        var u=c/(cols-1),uc=u-0.5;
        var lissX=Math.sin(u*Math.PI*2+t*0.65)*6;
        var twist=Math.sin(u*Math.PI*2.5-t*0.9)*vc*18;
        var x3=uc*336+lissX;
        var z3=vc*124+Math.cos(u*Math.PI*3+t*0.7)*16;
        var r1=Math.sin(u*5.8+t*1.15+vc*2.4),r2=Math.cos(u*3.2-t*0.75+Math.sin(v*Math.PI)*1.6);
        var crestRaw=(r1*0.62+r2*0.38)*0.5+0.5;
        var y3=-(r1*18+r2*10+twist*0.35);
        var yRot=y3*cosP-z3*sinP,zRot=z3*cosP+y3*sinP;
        var scale=fov/(fov-zRot);
        var sx=w*0.5+x3*scale,sy=h*0.54+yRot*scale;
        var depth=Math.max(0,Math.min(1,(zRot+90)/180));
        var energy=Math.pow(Math.sin(u*Math.PI),0.75)*Math.pow(Math.sin(v*Math.PI),0.65);
        rp.push({sx:sx,sy:sy,depth:depth,scale:scale,energy:energy,crest:Math.pow(crestRaw,1.75)});
      }
      grid.push(rp);
    }
    for(var r=0;r<rows;r++){
      for(var c=0;c<cols-1;c++){
        var p0=grid[r][c],p1=grid[r][c+1],le=Math.min(p0.energy,p1.energy)*((p0.crest+p1.crest)*0.5);
        if(le>0.16){
          ctx.beginPath();ctx.moveTo(p0.sx,p0.sy);ctx.lineTo(p1.sx,p1.sy);
          ctx.strokeStyle='rgba(212,224,244,'+Math.min(0.32,(le-0.16)*(0.2+p0.depth*0.24)).toFixed(3)+')';
          ctx.lineWidth=0.55;ctx.stroke();
        }
      }
    }
    for(var r=0;r<rows-1;r++){
      for(var c=0;c<cols;c+=2){
        var q0=grid[r][c],q1=grid[r+1][c],ce=Math.min(q0.energy,q1.energy)*((q0.crest+q1.crest)*0.5);
        if(ce>0.28){
          ctx.beginPath();ctx.moveTo(q0.sx,q0.sy);ctx.lineTo(q1.sx,q1.sy);
          ctx.strokeStyle='rgba(205,218,240,'+Math.min(0.2,(ce-0.28)*0.22).toFixed(3)+')';
          ctx.lineWidth=0.5;ctx.stroke();
        }
      }
    }
    var flat=[];for(var r=0;r<rows;r++){for(var c=0;c<cols;c++){flat.push(grid[r][c]);}}
    flat.sort(function(a,b){return a.depth-b.depth;});
    for(var k=0;k<flat.length;k++){
      var pt=flat[k];if(pt.energy<0.04)continue;
      var lum=pt.energy*(0.24+pt.crest*0.76)*(0.35+pt.depth*0.65);
      if(pt.crest>0.44&&pt.depth>0.36&&pt.energy>0.3){
        var rad=(0.7+pt.crest*1.35)*pt.scale;
        if(pt.crest>0.68){
          var halo=ctx.createRadialGradient(pt.sx,pt.sy,0,pt.sx,pt.sy,rad*3.6);
          halo.addColorStop(0,'rgba(224,236,255,'+Math.min(0.34,lum*0.42).toFixed(3)+')');
          halo.addColorStop(1,'rgba(255,255,255,0)');
          ctx.fillStyle=halo;ctx.beginPath();ctx.arc(pt.sx,pt.sy,rad*3.6,0,Math.PI*2);ctx.fill();
        }
        ctx.beginPath();ctx.arc(pt.sx,pt.sy,rad,0,Math.PI*2);
        ctx.fillStyle='rgba(255,255,255,'+Math.min(0.98,0.42+lum*0.85).toFixed(3)+')';ctx.fill();
      }else{
        ctx.beginPath();ctx.arc(pt.sx,pt.sy,(0.55+(1-pt.depth)*0.85)*pt.scale,0,Math.PI*2);
        ctx.fillStyle='rgba(195,206,224,'+Math.max(0.02,lum*0.62).toFixed(3)+')';ctx.fill();
      }
    }
  }
  draw();
  var isPaused=false;
  var rafId=null;
  var prefersReduced=reduced||(window.matchMedia&&window.matchMedia('(prefers-reduced-motion:reduce)').matches);
  function tick(){
    if(isPaused||prefersReduced){rafId=null;return;}
    t+=0.016;draw();rafId=requestAnimationFrame(tick);
  }
  window.__callistoSetPaused=function(next){
    isPaused=!!next;
    if(isPaused){
      if(rafId!==null){cancelAnimationFrame(rafId);rafId=null;}
    }else if(!prefersReduced&&rafId===null){
      rafId=requestAnimationFrame(tick);
    }
  };
  if(!prefersReduced){rafId=requestAnimationFrame(tick);}
})();
</script></body></html>`;
}

export function WaveMeshCanvas({
  height = 144,
  paused = false,
}: WaveMeshCanvasProps) {
  const reducedMotion = useReducedMotion() ?? false;
  const webCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webViewRef = useRef<WebView<object>>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const effectivelyPaused = paused || !appActive;
  const nativeHtml = useMemo(
    () => buildNativeWaveHtml(reducedMotion),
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
    canvas.width = BASE_W * dpr;
    canvas.height = BASE_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let t = 0.8;
    let rafId: number | null = null;
    drawWaveFrame(ctx, t);

    const systemReduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const startLoop = () => {
      if (reducedMotion || systemReduced || effectivelyPaused || isHidden() || rafId !== null) {
        return;
      }
      const tick = () => {
        if (effectivelyPaused || isHidden()) {
          rafId = null;
          return;
        }
        t += 0.016;
        drawWaveFrame(ctx, t);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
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
        style={[styles.wrap, { height }]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <div
          style={{
            width: '100%',
            height: `${height}px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            WebkitMaskImage: RADIAL_MASK,
            maskImage: RADIAL_MASK,
            backgroundColor: 'transparent',
            overflow: 'hidden',
          }}
        >
          <canvas
            ref={webCanvasRef}
            style={{
              width: '100%',
              maxWidth: '408px',
              height: `${height}px`,
              display: 'block',
              backgroundColor: 'transparent',
            }}
          />
        </div>
      </View>
    );
  }

  return (
    <View
      style={[styles.wrap, { height }]}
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
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    overflow: 'hidden',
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
