import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface WebGLFingerprint {
  vendor: string;
  renderer: string;
  unmaskedVendor: string | null;
  unmaskedRenderer: string | null;
  version: string;
  shadingLanguageVersion: string;
  maxTextureSize: number | null;
  maxVertexAttribs: number | null;
  maxViewportDims: number[];
  extensionCount: number;
  extensionsHash: string;
  fragmentHighFloatPrecision: string;
  renderHash: string;
}

function tryRenderHash(gl: WebGLRenderingContext): string {
  if (
    typeof gl.createShader !== 'function' ||
    typeof gl.createProgram !== 'function' ||
    typeof gl.readPixels !== 'function'
  ) {
    return 'no-shader-api';
  }
  try {
    const vsSource = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}';
    const fsSource = 'precision mediump float;void main(){gl_FragColor=vec4(0.23,0.67,0.89,1.0);}';
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return 'no-program';

    gl.shaderSource(vs, vsSource);
    gl.compileShader(vs);
    gl.shaderSource(fs, fsSource);
    gl.compileShader(fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8, -0.7, 0.8, -0.5, 0.1, 0.85]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0.05, 0.08, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const pixels = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let sample = '';
    for (let i = 0; i < pixels.length; i += 64) {
      sample += pixels[i].toString(16);
    }
    return hash64(sample);
  } catch {
    return 'render-error';
  }
}

export function collectWebGL(): CollectorExecutionOutput<WebGLFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const gl = (canvas.getContext('webgl') ||
    canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  if (!gl) {
    return { status: 'unsupported', value: null, error: 'WebGL context unavailable' };
  }

  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const unmaskedVendor = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '') : null;
  const unmaskedRenderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '') : null;

  const extensions = (gl.getSupportedExtensions() ?? []).slice().sort();
  const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
  const precision =
    typeof gl.getShaderPrecisionFormat === 'function'
      ? gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
      : null;

  const value: WebGLFingerprint = {
    vendor: String(gl.getParameter(gl.VENDOR) ?? ''),
    renderer: String(gl.getParameter(gl.RENDERER) ?? ''),
    unmaskedVendor,
    unmaskedRenderer,
    version: String(gl.getParameter(gl.VERSION) ?? ''),
    shadingLanguageVersion: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? ''),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 0) || null,
    maxVertexAttribs: Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) ?? 0) || null,
    maxViewportDims: dims ? [Number(dims[0] ?? 0), Number(dims[1] ?? 0)] : [],
    extensionCount: extensions.length,
    extensionsHash: hash64(extensions.join(',')),
    fragmentHighFloatPrecision: precision
      ? `${precision.rangeMin}/${precision.rangeMax}/${precision.precision}`
      : 'unknown',
    renderHash: tryRenderHash(gl)
  };

  return { status: 'ok', value };
}
