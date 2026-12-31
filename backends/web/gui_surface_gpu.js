// Thin WebGPU + WebGL 2 Command Executor for CathedralOS/Gui 24-word `GUI2` Display Lists.
// All WGSL/GLSL shader sources live in pure Omega (`Gui/backends/web/shaders/web_shaders.omg`)
// and are embedded as passive `<script id="sh-gui2-*" type="text/plain">` data blocks.

function gui2Shader(id) {
  const el = document.getElementById(id);
  return el ? el.textContent.trimStart() : '';
}

function createWebGPUGui2(device, format) {
  const blurMod = device.createShaderModule({ code: gui2Shader('sh-gui2-blur-wgsl') });
  const uiMod = device.createShaderModule({ code: gui2Shader('sh-gui2-ui-wgsl') });
  const blurBgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
    ]
  });
  const blurLayout = device.createPipelineLayout({ bindGroupLayouts: [blurBgl] });
  const uiBgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
    ]
  });
  const uiLayout = device.createPipelineLayout({ bindGroupLayouts: [uiBgl] });
  const blend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
  };
  const downPipe = device.createRenderPipeline({
    layout: blurLayout,
    vertex: { module: blurMod, entryPoint: 'vs_full' },
    fragment: { module: blurMod, entryPoint: 'fs_kawase_down', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' }
  });
  const upPipe = device.createRenderPipeline({
    layout: blurLayout,
    vertex: { module: blurMod, entryPoint: 'vs_full' },
    fragment: { module: blurMod, entryPoint: 'fs_kawase_up', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' }
  });
  const blitPipe = device.createRenderPipeline({
    layout: blurLayout,
    vertex: { module: blurMod, entryPoint: 'vs_full' },
    fragment: { module: blurMod, entryPoint: 'fs_blit', targets: [{ format }] },
    primitive: { topology: 'triangle-list' }
  });
  const uiPipe = device.createRenderPipeline({
    layout: uiLayout,
    vertex: { module: uiMod, entryPoint: 'vs_ui' },
    fragment: { module: uiMod, entryPoint: 'fs_ui', targets: [{ format, blend }] },
    primitive: { topology: 'triangle-strip' }
  });
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const blurUBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blurU2Buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blurU3Buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const vpBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blurUArr = new Float32Array(4);
  const vpUArr = new Float32Array(4);
  let instCap = 4096 * 96;
  let instBuf = device.createBuffer({ size: instCap, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let atlasW = 1, atlasH = 1, atlasGen = -1;
  let atlasTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let atlasView = atlasTex.createView();
  const dummyTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const dummyView = dummyTex.createView();
  device.queue.writeTexture({ texture: dummyTex }, new Uint8Array([0, 0, 0, 0]), { bytesPerRow: 4 }, [1, 1]);
  let bw = 0, bh = 0, blurHalf = null, blurQuarter = null;
  let blurHalfView = null, blurQuarterView = null;
  let blurBg2 = null, blurBg3 = null;
  let cachedSceneTex = null, cachedSceneBg = null;
  let cachedUiBg = null, cachedUiBlur = false, cachedUiExt = null, cachedUiInstBuf = null, cachedUiAtlas = null;
  function ensureBlur(w, h) {
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    const qw = Math.max(1, hw >> 1), qh = Math.max(1, hh >> 1);
    if (bw === hw && bh === hh && blurHalf && blurQuarter) return;
    if (blurHalf) blurHalf.destroy();
    if (blurQuarter) blurQuarter.destroy();
    bw = hw; bh = hh;
    blurHalf = device.createTexture({ size: [hw, hh], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    blurQuarter = device.createTexture({ size: [qw, qh], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    blurHalfView = blurHalf.createView();
    blurQuarterView = blurQuarter.createView();
    blurBg2 = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurU2Buf } }, { binding: 1, resource: blurHalfView }, { binding: 2, resource: smp }] });
    blurBg3 = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurU3Buf } }, { binding: 1, resource: blurQuarterView }, { binding: 2, resource: smp }] });
    cachedUiBg = null;
  }
  return {
    syncAtlas(mem, ptr, w, h, gen, dx, dy, dw, dh) {
      if (w <= 0 || h <= 0) return;
      let resized = false;
      if (w !== atlasW || h !== atlasH) {
        atlasTex.destroy();
        atlasW = w; atlasH = h; atlasGen = -1;
        atlasTex = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        atlasView = atlasTex.createView();
        cachedUiBg = null;
        resized = true;
      }
      if (gen !== atlasGen) {
        if (!resized && dw > 0 && dh > 0 && dx >= 0 && dy >= 0 && dx + dw <= w && dy + dh <= h) {
          const offset = (dy * w + dx) * 4;
          const bytes = ((dh - 1) * w + dw) * 4;
          device.queue.writeTexture(
            { texture: atlasTex, origin: [dx, dy, 0] },
            new Uint8Array(mem, ptr + offset, bytes),
            { bytesPerRow: w * 4, rowsPerImage: dh },
            [dw, dh]
          );
        } else {
          device.queue.writeTexture({ texture: atlasTex }, new Uint8Array(mem, ptr, w * h * 4), { bytesPerRow: w * 4, rowsPerImage: h }, [w, h]);
        }
        atlasGen = gen;
      }
    },
    runBlur(encoder, sceneTex, sceneW, sceneH) {
      ensureBlur(sceneW, sceneH);
      blurUArr[0] = 1 / sceneW; blurUArr[1] = 1 / sceneH; blurUArr[2] = 1.5; blurUArr[3] = 0;
      device.queue.writeBuffer(blurUBuf, 0, blurUArr);
      blurUArr[0] = 1 / bw; blurUArr[1] = 1 / bh; blurUArr[2] = 2.0; blurUArr[3] = 0;
      device.queue.writeBuffer(blurU2Buf, 0, blurUArr);
      blurUArr[0] = 1 / Math.max(1, bw >> 1); blurUArr[1] = 1 / Math.max(1, bh >> 1); blurUArr[2] = 2.0; blurUArr[3] = 0;
      device.queue.writeBuffer(blurU3Buf, 0, blurUArr);
      if (cachedSceneTex !== sceneTex) {
        cachedSceneTex = sceneTex;
        cachedSceneBg = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurUBuf } }, { binding: 1, resource: sceneTex.createView() }, { binding: 2, resource: smp }] });
      }
      const p1 = encoder.beginRenderPass({ colorAttachments: [{ view: blurHalfView, loadOp: 'clear', storeOp: 'store' }] });
      p1.setPipeline(downPipe); p1.setBindGroup(0, cachedSceneBg); p1.draw(3); p1.end();
      const p2 = encoder.beginRenderPass({ colorAttachments: [{ view: blurQuarterView, loadOp: 'clear', storeOp: 'store' }] });
      p2.setPipeline(downPipe); p2.setBindGroup(0, blurBg2); p2.draw(3); p2.end();
      const p3 = encoder.beginRenderPass({ colorAttachments: [{ view: blurHalfView, loadOp: 'clear', storeOp: 'store' }] });
      p3.setPipeline(upPipe); p3.setBindGroup(0, blurBg3); p3.draw(3); p3.end();
    },
    blitScene(pass, sceneTex) {
      if (cachedSceneTex !== sceneTex) {
        cachedSceneTex = sceneTex;
        cachedSceneBg = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurUBuf } }, { binding: 1, resource: sceneTex.createView() }, { binding: 2, resource: smp }] });
      }
      pass.setPipeline(blitPipe);
      pass.setBindGroup(0, cachedSceneBg);
      pass.draw(3);
    },
    drawUi(pass, mem, wordsPtr, count, logicalW, logicalH, dpr, hasBlur, extTex) {
      if (count <= 0) return;
      const bytes = count * 96;
      if (bytes > instCap) {
        instBuf.destroy();
        instCap = Math.max(bytes, instCap * 2);
        instBuf = device.createBuffer({ size: instCap, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        cachedUiBg = null;
      }
      device.queue.writeBuffer(instBuf, 0, new Uint8Array(mem, wordsPtr, bytes));
      const useBlur = !!(hasBlur && blurHalfView);
      vpUArr[0] = logicalW; vpUArr[1] = logicalH; vpUArr[2] = dpr; vpUArr[3] = useBlur ? 1.0 : 0.0;
      device.queue.writeBuffer(vpBuf, 0, vpUArr);
      const extKey = extTex || dummyTex;
      if (!cachedUiBg || cachedUiBlur !== useBlur || cachedUiExt !== extKey || cachedUiInstBuf !== instBuf || cachedUiAtlas !== atlasTex) {
        cachedUiBlur = useBlur;
        cachedUiExt = extKey;
        cachedUiInstBuf = instBuf;
        cachedUiAtlas = atlasTex;
        cachedUiBg = device.createBindGroup({
          layout: uiBgl,
          entries: [
            { binding: 0, resource: { buffer: instBuf } },
            { binding: 1, resource: { buffer: vpBuf } },
            { binding: 2, resource: atlasView },
            { binding: 3, resource: useBlur ? blurHalfView : dummyView },
            { binding: 4, resource: extTex ? extTex.createView() : dummyView },
            { binding: 5, resource: smp }
          ]
        });
      }
      pass.setPipeline(uiPipe);
      pass.setBindGroup(0, cachedUiBg);
      pass.draw(4, count, 0, 0);
    },
    destroy() {
      if (blurHalf) blurHalf.destroy();
      if (blurQuarter) blurQuarter.destroy();
      atlasTex.destroy();
      dummyTex.destroy();
      instBuf.destroy();
    }
  };
}

function createWebGL2Gui2(gl) {
  function compileProg(vsSrc, fsSrc) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc); gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) { console.error('GUI2 GL2 VS:', gl.getShaderInfoLog(vs)); return null; }
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) { console.error('GUI2 GL2 FS:', gl.getShaderInfoLog(fs)); return null; }
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('GUI2 GL2 link:', gl.getProgramInfoLog(p)); return null; }
    return p;
  }
  const vsFull = gui2Shader('sh-gui2-vs-full');
  const blitProg = compileProg(vsFull, gui2Shader('sh-gui2-fs-blit'));
  const downProg = compileProg(vsFull, gui2Shader('sh-gui2-fs-down'));
  const upProg = compileProg(vsFull, gui2Shader('sh-gui2-fs-up'));
  const uiProg = compileProg(gui2Shader('sh-gui2-vs-ui'), gui2Shader('sh-gui2-fs-ui'));
  if (!blitProg || !downProg || !upProg || !uiProg) return null;
  const vao = gl.createVertexArray();
  const instTex = gl.createTexture();
  let instCapRows = 512;
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, instTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, 6, instCapRows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);

  const atlasTex = gl.createTexture();
  let atlasW = 1, atlasH = 1, atlasGen = -1;
  gl.activeTexture(gl.TEXTURE6);
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

  const dummyTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, dummyTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

  let bw = 0, bh = 0, qw = 0, qh = 0;
  const blurHalfTex = gl.createTexture(), blurQuarterTex = gl.createTexture();
  const blurHalfFbo = gl.createFramebuffer(), blurQuarterFbo = gl.createFramebuffer();
  function setupTex(t, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  function ensureBlur(w, h) {
    const nhw = Math.max(2, w >> 1), nhh = Math.max(2, h >> 1);
    if (nhw === bw && nhh === bh) return;
    bw = nhw; bh = nhh; qw = Math.max(1, bw >> 1); qh = Math.max(1, bh >> 1);
    gl.activeTexture(gl.TEXTURE7);
    setupTex(blurHalfTex, bw, bh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurHalfFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurHalfTex, 0);
    setupTex(blurQuarterTex, qw, qh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurQuarterFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurQuarterTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  gl.useProgram(uiProg);
  gl.uniform1i(gl.getUniformLocation(uiProg, 'u_inst_tex'), 5);
  gl.uniform1i(gl.getUniformLocation(uiProg, 'u_atlas_tex'), 6);
  gl.uniform1i(gl.getUniformLocation(uiProg, 'u_blur_tex'), 7);
  gl.uniform1i(gl.getUniformLocation(uiProg, 'u_ext_tex'), 8);
  const uVpLoc = gl.getUniformLocation(uiProg, 'u_vp');
  const downInvLoc = gl.getUniformLocation(downProg, 'u_inv_off');
  const upInvLoc = gl.getUniformLocation(upProg, 'u_inv_off');
  gl.useProgram(downProg); gl.uniform1i(gl.getUniformLocation(downProg, 'u_src'), 7);
  gl.useProgram(upProg); gl.uniform1i(gl.getUniformLocation(upProg, 'u_src'), 7);
  gl.useProgram(blitProg); gl.uniform1i(gl.getUniformLocation(blitProg, 'u_src'), 7);

  return {
    syncAtlas(mem, ptr, w, h, gen, dx, dy, dw, dh) {
      if (w <= 0 || h <= 0) return;
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      if (w !== atlasW || h !== atlasH) {
        atlasW = w; atlasH = h; atlasGen = -1;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, ptr, w * h * 4));
        atlasGen = gen;
      } else if (gen !== atlasGen) {
        if (dw > 0 && dh > 0 && dx >= 0 && dy >= 0 && dx + dw <= w && dy + dh <= h) {
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, w);
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, dx);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, dy);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, dx, dy, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, ptr, w * h * 4));
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, ptr, w * h * 4));
        }
        atlasGen = gen;
      }
    },
    runBlur(sceneTex, sceneW, sceneH) {
      ensureBlur(sceneW, sceneH);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindFramebuffer(gl.FRAMEBUFFER, blurHalfFbo); gl.viewport(0, 0, bw, bh);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.useProgram(downProg); gl.uniform4f(downInvLoc, 1 / sceneW, 1 / sceneH, 1.5, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, blurQuarterFbo); gl.viewport(0, 0, qw, qh);
      gl.bindTexture(gl.TEXTURE_2D, blurHalfTex);
      gl.uniform4f(downInvLoc, 1 / bw, 1 / bh, 2.0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, blurHalfFbo); gl.viewport(0, 0, bw, bh);
      gl.bindTexture(gl.TEXTURE_2D, blurQuarterTex);
      gl.useProgram(upProg); gl.uniform4f(upInvLoc, 1 / qw, 1 / qh, 2.0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    blitScene(sceneTex, rtW, rtH) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, rtW, rtH);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.useProgram(blitProg); gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    drawUi(mem, wordsPtr, count, logicalW, logicalH, rtW, rtH, dpr, hasBlur, extTex) {
      if (count <= 0) return;
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, instTex);
      if (count > instCapRows) {
        instCapRows = Math.max(count, instCapRows * 2);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, 6, instCapRows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 6, count, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(mem, wordsPtr, count * 24));
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, (hasBlur && bw > 0) ? blurHalfTex : dummyTex);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, extTex || dummyTex);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, rtW, rtH);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(uiProg);
      gl.uniform4f(uVpLoc, logicalW, logicalH, dpr, (hasBlur && bw > 0) ? 1.0 : 0.0);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.bindVertexArray(null);
    }
  };
}
