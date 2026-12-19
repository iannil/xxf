import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';
import { hash64 } from '../crypto/hash';

export interface WebGLFingerprint {
  vendor: string; renderer: string; unmaskedVendor: string | null; unmaskedRenderer: string | null;
  isSoftwareRenderer: boolean; noisePoisoned: boolean;
  version: string; shadingLanguageVersion: string; maxTextureSize: number | null; maxVertexAttribs: number | null;
  maxViewportDims: number[]; extensionCount: number; extensionsHash: string;
  fragmentHighFloatPrecision: string; renderHash: string;
}

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|softpipe|mesa\s+offscreen|subzero|virtualbox|vmware|basic render driver|microsoft basic/i;

function samplePixelHash(px: Uint8Array): string {
  let sample = '';
  for (let i = 0; i < px.length; i += 16) sample += px[i].toString(16).padStart(2, '0');
  return hash64(sample);
}

function tryRenderHash(gl: WebGLRenderingContext): { renderHash: string; noisePoisoned: boolean } {
  if (typeof gl.createShader !== 'function' || typeof gl.createProgram !== 'function' || typeof gl.readPixels !== 'function') {
    return { renderHash: 'no-shader-api', noisePoisoned: false };
  }
  let vs: WebGLShader | null = null, fs: WebGLShader | null = null, prog: WebGLProgram | null = null, buf: WebGLBuffer | null = null;
  try {
    vs = gl.createShader(gl.VERTEX_SHADER); fs = gl.createShader(gl.FRAGMENT_SHADER); prog = gl.createProgram();
    if (!vs || !fs || !prog) return { renderHash: 'no-program', noisePoisoned: false };
    // Varying trig/hash fragment shader exercises GPU transcendental & interpolation hardware differences
    gl.shaderSource(vs, 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.0,1.0);}'); gl.compileShader(vs);
    gl.shaderSource(fs, 'precision mediump float;varying vec2 v;void main(){float r=sin(v.x*3.14159)*0.5+0.5;float g=cos(v.y*2.71828)*0.5+0.5;float b=fract(dot(v,vec2(12.9898,78.233)));gl_FragColor=vec4(r,g,b,1.0);}'); gl.compileShader(fs);
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); gl.useProgram(prog);
    buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8, -0.7, 0.8, -0.5, 0.1, 0.85]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0); }
    gl.clearColor(0.05, 0.08, 0.12, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px1 = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px1);
    const h1 = samplePixelHash(px1);

    // Second identical draw + readPixels on the same GPU pipeline catches per-read WebGL noise poisoning (zero extra object allocations)
    gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px2 = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px2);
    const h2 = samplePixelHash(px2);
    return { renderHash: h1, noisePoisoned: h1 !== h2 };
  } catch { return { renderHash: 'render-error', noisePoisoned: false }; } finally {
    safe(() => {
      if (buf && typeof gl.deleteBuffer === 'function') gl.deleteBuffer(buf);
      if (prog && typeof gl.deleteProgram === 'function') gl.deleteProgram(prog);
      if (vs && typeof gl.deleteShader === 'function') gl.deleteShader(vs);
      if (fs && typeof gl.deleteShader === 'function') gl.deleteShader(fs);
    });
  }
}

export function collectWebGL(): CollectorExecutionOutput<WebGLFingerprint> {
  if (typeof document === 'undefined') return { status: 'unsupported', value: null, error: 'document unavailable' };
  const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
  const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  if (!gl) return { status: 'unsupported', value: null, error: 'WebGL context unavailable' };
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const exts = (gl.getSupportedExtensions() ?? []).slice().sort();
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
    const prec = typeof gl.getShaderPrecisionFormat === 'function' ? gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT) : null;
    const sp = (p: number) => String(gl.getParameter(p) ?? '');
    const vendor = sp(gl.VENDOR), renderer = sp(gl.RENDERER);
    const unmaskedVendor = dbg ? sp(dbg.UNMASKED_VENDOR_WEBGL) : null;
    const unmaskedRenderer = dbg ? sp(dbg.UNMASKED_RENDERER_WEBGL) : null;
    const isSoftwareRenderer = SOFTWARE_RENDERER_RE.test(unmaskedRenderer || renderer);
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 0) || null;
    const maxVertexAttribs = Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) ?? 0) || null;
    const maxViewportDims = dims ? [Number(dims[0] ?? 0), Number(dims[1] ?? 0)] : [];
    const extensionsHash = hash64(exts.join(','));
    const fragmentHighFloatPrecision = prec ? `${prec.rangeMin}/${prec.rangeMax}/${prec.precision}` : 'unknown';
    const { renderHash, noisePoisoned } = tryRenderHash(gl);
    const hashInput = [
      vendor, renderer, unmaskedVendor ?? '', unmaskedRenderer ?? '', String(maxTextureSize ?? ''),
      String(maxVertexAttribs ?? ''), extensionsHash, fragmentHighFloatPrecision, noisePoisoned ? 'poisoned' : renderHash
    ].join('|');
    return {
      status: 'ok',
      hashInput,
      value: {
        vendor, renderer, unmaskedVendor, unmaskedRenderer, isSoftwareRenderer, noisePoisoned,
        version: sp(gl.VERSION), shadingLanguageVersion: sp(gl.SHADING_LANGUAGE_VERSION),
        maxTextureSize, maxVertexAttribs, maxViewportDims, extensionCount: exts.length,
        extensionsHash, fragmentHighFloatPrecision, renderHash
      }
    };
  } finally { safe(() => gl.getExtension('WEBGL_lose_context')?.loseContext?.()); }
}
