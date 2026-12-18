import { describe, expect, it, vi } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';
import { collectNavigator } from '../src/sdk/collectors/navigator';
import { collectScreen } from '../src/sdk/collectors/screen';
import { collectCanvas } from '../src/sdk/collectors/canvas';
import { collectWebGL } from '../src/sdk/collectors/webgl';
import { collectFonts } from '../src/sdk/collectors/fonts';
import { collectPlugins } from '../src/sdk/collectors/plugins';
import { collectMediaCodecs } from '../src/sdk/collectors/mediaCodecs';

describe('synchronous collectors', () => {
  it('collects navigator and screen fingerprints with deterministic hashes', async () => {
    const nav1 = await runCollector('navigator', collectNavigator);
    const nav2 = await runCollector('navigator', collectNavigator);
    expect(nav1.status).toBe('ok');
    expect(nav1.hash).toBe(nav2.hash);
    expect(nav1.value?.userAgent).toBe(navigator.userAgent);

    const scr = await runCollector('screen', collectScreen);
    expect(scr.status).toBe('ok');
    expect(scr.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(typeof scr.value?.devicePixelRatio).toBe('number');
  });

  it('collects canvas fingerprint when 2d context exists and degrades cleanly otherwise', async () => {
    const mockCtx = {
      textBaseline: '',
      font: '',
      fillStyle: '',
      strokeStyle: '',
      globalCompositeOperation: '',
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      bezierCurveTo: vi.fn(),
      moveTo: vi.fn(),
      fillText: vi.fn(),
      rect: vi.fn(),
      isPointInPath: () => false
    };

    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,MOCKDATA');

    const okRes = await runCollector('canvas', collectCanvas);
    expect(okRes.status).toBe('ok');
    expect(okRes.value?.winding).toBe(true);
    expect(okRes.value?.dataUrl).toBe('data:image/png;base64,MOCKDATA');
    expect(okRes.hash).toMatch(/^[0-9a-f]{16}$/);

    spy.mockReturnValue(null);
    const unsupported = await runCollector('canvas', collectCanvas);
    expect(unsupported.status).toBe('unsupported');

    spy.mockRestore();
    urlSpy.mockRestore();
  });

  it('collects webgl fingerprint with mocked gl context, loses context cleanly, and degrades when unavailable', async () => {
    const loseContext = vi.fn();
    const deleteBuffer = vi.fn();
    const deleteProgram = vi.fn();
    const deleteShader = vi.fn();
    const mockGl = {
      VENDOR: 0x1f00,
      RENDERER: 0x1f01,
      VERSION: 0x1f02,
      SHADING_LANGUAGE_VERSION: 0x8b8c,
      MAX_TEXTURE_SIZE: 0x0d33,
      MAX_VERTEX_ATTRIBS: 0x8869,
      MAX_VIEWPORT_DIMS: 0x0d3a,
      FRAGMENT_SHADER: 0x8b30,
      VERTEX_SHADER: 0x8b31,
      HIGH_FLOAT: 0x8df2,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      COLOR_BUFFER_BIT: 0x4000,
      TRIANGLES: 0x0004,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      getExtension: (name: string) => {
        if (name === 'WEBGL_debug_renderer_info') {
          return { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 };
        }
        if (name === 'WEBGL_lose_context') {
          return { loseContext };
        }
        return null;
      },
      getParameter: (param: number) => {
        if (param === 0x9245) return 'Apple';
        if (param === 0x9246) return 'Apple M3 GPU';
        if (param === 0x1f00) return 'WebKit';
        if (param === 0x1f01) return 'WebKit WebGL';
        if (param === 0x0d33) return 16384;
        if (param === 0x8869) return 16;
        if (param === 0x0d3a) return new Int32Array([16384, 16384]);
        return 'WebGL 1.0';
      },
      getSupportedExtensions: () => ['WEBGL_debug_renderer_info', 'OES_texture_float'],
      getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
      createShader: () => ({}),
      createProgram: () => ({}),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      useProgram: vi.fn(),
      createBuffer: () => ({}),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      getAttribLocation: () => 0,
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      drawArrays: vi.fn(),
      readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => {
        buf.fill(5);
      },
      deleteBuffer,
      deleteProgram,
      deleteShader
    };

    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockGl as unknown as WebGLRenderingContext);
    const res = await runCollector('webgl', collectWebGL);
    expect(res.status).toBe('ok');
    expect(res.value?.unmaskedVendor).toBe('Apple');
    expect(res.value?.unmaskedRenderer).toBe('Apple M3 GPU');
    expect(res.value?.extensionCount).toBe(2);
    expect(res.value?.renderHash).toMatch(/^[0-9a-f]{16}$/);
    expect(deleteBuffer).toHaveBeenCalledTimes(1);
    expect(deleteProgram).toHaveBeenCalledTimes(1);
    expect(deleteShader).toHaveBeenCalledTimes(2);
    expect(loseContext).toHaveBeenCalledTimes(1);

    spy.mockReturnValue(null);
    const fallback = await runCollector('webgl', collectWebGL);
    expect(fallback.status).toBe('unsupported');
    spy.mockRestore();
  });

  it('collects fonts, plugins, and media codecs without throwing in jsdom', async () => {
    const fonts = await runCollector('fonts', collectFonts);
    expect(fonts.status).toBe('ok');
    expect(Array.isArray(fonts.value?.detected)).toBe(true);
    expect(fonts.value?.testedCount).toBeGreaterThan(20);

    const plugins = await runCollector('plugins', collectPlugins);
    expect(plugins.status).toBe('ok');
    expect(Array.isArray(plugins.value?.plugins)).toBe(true);

    const codecs = await runCollector('mediaCodecs', collectMediaCodecs);
    expect(codecs.status).toBe('ok');
    expect(Object.keys(codecs.value?.video ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(codecs.value?.audio ?? {}).length).toBeGreaterThan(0);
  });

  it('waits for DOMContentLoaded when collectFonts runs before document.body exists (head script)', async () => {
    const origBody = document.body;
    const origReady = Object.getOwnPropertyDescriptor(document, 'readyState');
    let bodyRef: HTMLElement | null = null;
    Object.defineProperty(document, 'body', { configurable: true, get: () => bodyRef });
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });

    try {
      const pending = runCollector('fonts', collectFonts, 1000);
      await Promise.resolve();
      // Body becomes available right as DOMContentLoaded fires
      bodyRef = origBody;
      document.dispatchEvent(new Event('DOMContentLoaded'));
      const res = await pending;
      expect(res.status).toBe('ok');
      expect(res.value?.testedCount).toBeGreaterThan(20);

      // If readyState is already complete and body is still absent, return unsupported instead of fake ok
      bodyRef = null;
      Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
      const missing = await runCollector('fonts', collectFonts, 1000);
      expect(missing.status).toBe('unsupported');
    } finally {
      Object.defineProperty(document, 'body', { configurable: true, value: origBody });
      if (origReady) Object.defineProperty(document, 'readyState', origReady);
      else delete (document as unknown as Record<string, unknown>).readyState;
    }
  });
});
