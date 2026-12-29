// Shared WebGPU (WGSL) + WebGL 2 (GLSL ES 3.00) GPU renderer for CathedralOS/Gui
// 24-word `GUI2` Display Lists (96 bytes/instance) + Dual-Kawase Frosted Glass Blur
// + Shelf-Packed 512x512 Scribe/Vector Atlas.
//
// Consumes the EXACT same packed u32 buffer layout produced by `Gui/scene/display_list.omg`
// and consumed by `Gui/backends/gpu/shaders/metal.omg`.

const GUI2_WGSL = /* wgsl */ `
struct FullV {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
struct BlurU {
  inv_off: vec4<f32>,
};
@group(0) @binding(0) var<uniform> blur_u: BlurU;
@group(0) @binding(1) var blur_src: texture_2d<f32>;
@group(0) @binding(2) var blur_smp: sampler;

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> FullV {
  var pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid % 3u];
  var out: FullV;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs_blit(in: FullV) -> @location(0) vec4<f32> {
  return textureSample(blur_src, blur_smp, in.uv);
}

@fragment
fn fs_kawase_down(in: FullV) -> @location(0) vec4<f32> {
  let hp = blur_u.inv_off.xy * blur_u.inv_off.z;
  var s = textureSample(blur_src, blur_smp, in.uv) * 4.0;
  s += textureSample(blur_src, blur_smp, in.uv - hp);
  s += textureSample(blur_src, blur_smp, in.uv + hp);
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(hp.x, -hp.y));
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(-hp.x, hp.y));
  return s * 0.125;
}

@fragment
fn fs_kawase_up(in: FullV) -> @location(0) vec4<f32> {
  let hp = blur_u.inv_off.xy * blur_u.inv_off.z;
  var s = textureSample(blur_src, blur_smp, in.uv + vec2<f32>(-hp.x * 2.0, 0.0));
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(-hp.x, hp.y)) * 2.0;
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(0.0, hp.y * 2.0));
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(hp.x, hp.y)) * 2.0;
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(hp.x * 2.0, 0.0));
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(hp.x, -hp.y)) * 2.0;
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(0.0, -hp.y * 2.0));
  s += textureSample(blur_src, blur_smp, in.uv + vec2<f32>(-hp.x, -hp.y)) * 2.0;
  return s * (1.0 / 12.0);
}
`;

const GUI2_UI_WGSL = /* wgsl */ `
struct GuiInst {
  rect: vec4<f32>,
  clip: vec4<f32>,
  shape: vec4<u32>,
  colors: vec4<u32>,
  uv_p: vec4<f32>,
  meta: vec4<u32>,
};
struct ViewportU {
  vp: vec4<f32>,
};
@group(0) @binding(0) var<storage, read> insts: array<GuiInst>;
@group(0) @binding(1) var<uniform> u: ViewportU;
@group(0) @binding(2) var atlas_tex: texture_2d<f32>;
@group(0) @binding(3) var blur_tex: texture_2d<f32>;
@group(0) @binding(4) var ext_tex: texture_2d<f32>;
@group(0) @binding(5) var smp_lin: sampler;

struct UiV {
  @builtin(position) position: vec4<f32>,
  @location(0) px_pos: vec2<f32>,
  @location(1) local: vec2<f32>,
  @location(2) @interpolate(flat) index: u32,
};

fn unpack_rgba(c: u32) -> vec4<f32> {
  return vec4<f32>(
    f32((c >> 24u) & 255u),
    f32((c >> 16u) & 255u),
    f32((c >> 8u) & 255u),
    f32(c & 255u)
  ) / 255.0;
}

fn sdf_rbox(p: vec2<f32>, h: vec2<f32>, r4: vec4<f32>) -> f32 {
  let rx = select(vec2<f32>(r4.y, r4.z), vec2<f32>(r4.x, r4.w), p.x < 0.0);
  let r = min(select(rx.y, rx.x, p.y < 0.0), min(h.x, h.y));
  let q = abs(p) - h + vec2<f32>(r);
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn fast_erf(x: f32) -> f32 {
  let s = select(1.0, -1.0, x < 0.0);
  let a = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * a);
  let poly = t * (0.2548296 + t * (-0.2844967 + t * (1.4214137 + t * (-1.4531520 + t * 1.0614054))));
  return s * (1.0 - poly * exp(-a * a));
}

@vertex
fn vs_ui(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> UiV {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0)
  );
  let box = insts[iid];
  let local = corners[vid % 6u] * box.rect.zw;
  let px = box.rect.xy + local;
  let ndc = (px / max(u.vp.xy, vec2<f32>(1.0))) * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0);
  var out: UiV;
  out.position = vec4<f32>(ndc, 0.0, 1.0);
  out.px_pos = px;
  out.local = local;
  out.index = iid;
  return out;
}

@fragment
fn fs_ui(in: UiV) -> @location(0) vec4<f32> {
  let box = insts[in.index];
  let p = in.px_pos;
  let t_uv = in.local / max(box.rect.zw, vec2<f32>(1.0));
  let uv = mix(box.uv_p.xy, box.uv_p.zw, t_uv);
  let suv = p / max(u.vp.xy, vec2<f32>(1.0));
  let atlas_sample = textureSample(atlas_tex, smp_lin, uv);
  let blur_sample = textureSample(blur_tex, smp_lin, suv);
  let ext_sample = textureSample(ext_tex, smp_lin, uv);
  let hs = box.rect.zw * 0.5;
  let r4 = vec4<f32>(
    f32(box.shape.x & 65535u),
    f32(box.shape.x >> 16u),
    f32(box.shape.y & 65535u),
    f32(box.shape.y >> 16u)
  ) * 0.0625;
  let d_box = sdf_rbox(in.local - hs, hs, r4);
  let fw_box = max(fwidth(d_box), 0.5);
  let clip_r = f32(box.meta.z & 65535u) * 0.0625;
  let cd = sdf_rbox(p - (box.clip.xy + box.clip.zw * 0.5), box.clip.zw * 0.5, vec4<f32>(clip_r));
  let fw_clip = max(fwidth(cd), 0.5);
  if (p.x < box.clip.x || p.y < box.clip.y || p.x >= box.clip.x + box.clip.z || p.y >= box.clip.y + box.clip.w) {
    discard;
  }
  var clip_a = 1.0;
  if (clip_r > 0.01) {
    clip_a = clamp(0.5 - cd / fw_clip, 0.0, 1.0);
    if (clip_a <= 0.002) { discard; }
  }
  let opacity = f32(box.meta.y & 65535u) / 65535.0;
  let border_w = f32(box.shape.z & 65535u) * 0.0625;
  let shadow_blur = f32(box.shape.z >> 16u) * 0.0625;
  let kind = box.meta.x & 255u;
  let flags = box.meta.x & 0xFFFFFF00u;

  if (kind == 5u) {
    let bc = box.uv_p.xy + box.uv_p.zw * 0.5;
    let d = sdf_rbox(p - bc, box.uv_p.zw * 0.5, r4);
    let sigma = max(0.5, shadow_blur * 0.5);
    let cov = 0.5 * (1.0 - fast_erf(d / (sigma * 1.41421356)));
    let sc = unpack_rgba(box.colors.w);
    let a = sc.a * cov * opacity * clip_a;
    if (a <= 0.002) { discard; }
    return vec4<f32>(sc.rgb, a);
  }
  if (kind == 2u) {
    let tc = unpack_rgba(box.colors.x);
    let a = tc.a * atlas_sample.a * opacity * clip_a;
    if (a <= 0.002) { discard; }
    return vec4<f32>(tc.rgb, a);
  }
  if (kind == 3u) {
    let a = atlas_sample.a * opacity * clip_a;
    if (a <= 0.002) { discard; }
    return vec4<f32>(atlas_sample.rgb / max(atlas_sample.a, 0.001), a);
  }
  if (kind == 4u) {
    let aa = clamp(0.5 - d_box / fw_box, 0.0, 1.0);
    let a = ext_sample.a * aa * opacity * clip_a;
    if (a <= 0.002) { discard; }
    return vec4<f32>(ext_sample.rgb, a);
  }

  let shape_a = clamp(0.5 - d_box / fw_box, 0.0, 1.0);
  if (shape_a <= 0.002) { discard; }
  let c0 = unpack_rgba(box.colors.x);
  let c1 = unpack_rgba(box.colors.y);
  var gt = 0.0;
  if ((flags & 256u) != 0u) { gt = clamp(in.local.y / max(box.rect.w, 1.0), 0.0, 1.0); }
  else if ((flags & 512u) != 0u) { gt = clamp(in.local.x / max(box.rect.z, 1.0), 0.0, 1.0); }
  else if ((flags & 1024u) != 0u) { gt = clamp(length((in.local - hs) / max(hs, vec2<f32>(1.0))), 0.0, 1.0); }
  let fill = mix(c0, c1, gt);
  var rgb = fill.rgb;
  var out_a = fill.a;
  if (kind == 1u && u.vp.w > 0.5) {
    var bg = blur_sample.rgb;
    let luma = dot(bg, vec3<f32>(0.299, 0.587, 0.114));
    bg = mix(vec3<f32>(luma), bg, 1.18);
    let top_sheen = clamp(1.0 - in.local.y / max(box.rect.w * 0.35, 1.0), 0.0, 1.0) * 0.045;
    rgb = mix(bg, fill.rgb, fill.a) + vec3<f32>(top_sheen);
    out_a = 1.0;
  }
  if (border_w > 0.05) {
    let inner_a = clamp(0.5 - (d_box + border_w) / fw_box, 0.0, 1.0);
    let ring = clamp(shape_a - inner_a, 0.0, 1.0);
    let bc = unpack_rgba(box.colors.z);
    let ba = bc.a * ring;
    rgb = mix(rgb, bc.rgb, ba);
    out_a = max(out_a, ba);
  }
  return vec4<f32>(rgb, out_a * shape_a * opacity * clip_a);
}
`;

function createWebGPUGui2(device, format) {
  const blurMod = device.createShaderModule({ code: GUI2_WGSL });
  const uiMod = device.createShaderModule({ code: GUI2_UI_WGSL });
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
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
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
    primitive: { topology: 'triangle-list' }
  });
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const blurUBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blurU2Buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const blurU3Buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const vpBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let instCap = 4096 * 96;
  let instBuf = device.createBuffer({ size: instCap, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let atlasW = 1, atlasH = 1, atlasGen = -1;
  let atlasTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const dummyTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: dummyTex }, new Uint8Array([0, 0, 0, 0]), { bytesPerRow: 4 }, [1, 1]);
  let bw = 0, bh = 0, blurHalf = null, blurQuarter = null;
  function ensureBlur(w, h) {
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    const qw = Math.max(1, hw >> 1), qh = Math.max(1, hh >> 1);
    if (bw === hw && bh === hh && blurHalf && blurQuarter) return;
    if (blurHalf) blurHalf.destroy();
    if (blurQuarter) blurQuarter.destroy();
    bw = hw; bh = hh;
    blurHalf = device.createTexture({ size: [hw, hh], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    blurQuarter = device.createTexture({ size: [qw, qh], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  }
  return {
    syncAtlas(mem, ptr, w, h, gen) {
      if (w <= 0 || h <= 0) return;
      if (w !== atlasW || h !== atlasH) {
        atlasTex.destroy();
        atlasW = w; atlasH = h; atlasGen = -1;
        atlasTex = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      }
      if (gen !== atlasGen) {
        device.queue.writeTexture({ texture: atlasTex }, new Uint8Array(mem, ptr, w * h * 4), { bytesPerRow: w * 4, rowsPerImage: h }, [w, h]);
        atlasGen = gen;
      }
    },
    runBlur(encoder, sceneTex, sceneW, sceneH) {
      ensureBlur(sceneW, sceneH);
      device.queue.writeBuffer(blurUBuf, 0, new Float32Array([1 / sceneW, 1 / sceneH, 1.5, 0]));
      device.queue.writeBuffer(blurU2Buf, 0, new Float32Array([1 / bw, 1 / bh, 2.0, 0]));
      device.queue.writeBuffer(blurU3Buf, 0, new Float32Array([1 / Math.max(1, bw >> 1), 1 / Math.max(1, bh >> 1), 2.0, 0]));
      const bg1 = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurUBuf } }, { binding: 1, resource: sceneTex.createView() }, { binding: 2, resource: smp }] });
      const bg2 = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurU2Buf } }, { binding: 1, resource: blurHalf.createView() }, { binding: 2, resource: smp }] });
      const bg3 = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurU3Buf } }, { binding: 1, resource: blurQuarter.createView() }, { binding: 2, resource: smp }] });
      const p1 = encoder.beginRenderPass({ colorAttachments: [{ view: blurHalf.createView(), loadOp: 'clear', storeOp: 'store' }] });
      p1.setPipeline(downPipe); p1.setBindGroup(0, bg1); p1.draw(3); p1.end();
      const p2 = encoder.beginRenderPass({ colorAttachments: [{ view: blurQuarter.createView(), loadOp: 'clear', storeOp: 'store' }] });
      p2.setPipeline(downPipe); p2.setBindGroup(0, bg2); p2.draw(3); p2.end();
      const p3 = encoder.beginRenderPass({ colorAttachments: [{ view: blurHalf.createView(), loadOp: 'clear', storeOp: 'store' }] });
      p3.setPipeline(upPipe); p3.setBindGroup(0, bg3); p3.draw(3); p3.end();
    },
    blitScene(pass, sceneTex) {
      const bg = device.createBindGroup({ layout: blurBgl, entries: [{ binding: 0, resource: { buffer: blurUBuf } }, { binding: 1, resource: sceneTex.createView() }, { binding: 2, resource: smp }] });
      pass.setPipeline(blitPipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
    },
    drawUi(pass, mem, wordsPtr, count, logicalW, logicalH, dpr, hasBlur, extTex) {
      if (count <= 0) return;
      const bytes = count * 96;
      if (bytes > instCap) {
        instBuf.destroy();
        instCap = Math.max(bytes, instCap * 2);
        instBuf = device.createBuffer({ size: instCap, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      }
      device.queue.writeBuffer(instBuf, 0, new Uint8Array(mem, wordsPtr, bytes));
      device.queue.writeBuffer(vpBuf, 0, new Float32Array([logicalW, logicalH, dpr, hasBlur && blurHalf ? 1.0 : 0.0]));
      const bg = device.createBindGroup({
        layout: uiBgl,
        entries: [
          { binding: 0, resource: { buffer: instBuf } },
          { binding: 1, resource: { buffer: vpBuf } },
          { binding: 2, resource: atlasTex.createView() },
          { binding: 3, resource: (hasBlur && blurHalf ? blurHalf : dummyTex).createView() },
          { binding: 4, resource: (extTex || dummyTex).createView() },
          { binding: 5, resource: smp }
        ]
      });
      pass.setPipeline(uiPipe);
      pass.setBindGroup(0, bg);
      pass.draw(6, count, 0, 0);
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
  const VS_FULL = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pts[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vec2 p = pts[gl_VertexID % 3];
  gl_Position = vec4(p, 0.0, 1.0);
  v_uv = vec2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
}`;
  const FS_BLIT = `#version 300 es
precision highp float;
uniform sampler2D u_src;
in vec2 v_uv;
out vec4 fragColor;
void main() { fragColor = texture(u_src, v_uv); }`;
  const FS_DOWN = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec4 u_inv_off;
in vec2 v_uv;
out vec4 fragColor;
void main() {
  vec2 hp = u_inv_off.xy * u_inv_off.z;
  vec4 s = texture(u_src, v_uv) * 4.0;
  s += texture(u_src, v_uv - hp);
  s += texture(u_src, v_uv + hp);
  s += texture(u_src, v_uv + vec2(hp.x, -hp.y));
  s += texture(u_src, v_uv + vec2(-hp.x, hp.y));
  fragColor = s * 0.125;
}`;
  const FS_UP = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec4 u_inv_off;
in vec2 v_uv;
out vec4 fragColor;
void main() {
  vec2 hp = u_inv_off.xy * u_inv_off.z;
  vec4 s = texture(u_src, v_uv + vec2(-hp.x * 2.0, 0.0));
  s += texture(u_src, v_uv + vec2(-hp.x, hp.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(0.0, hp.y * 2.0));
  s += texture(u_src, v_uv + vec2(hp.x, hp.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(hp.x * 2.0, 0.0));
  s += texture(u_src, v_uv + vec2(hp.x, -hp.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(0.0, -hp.y * 2.0));
  s += texture(u_src, v_uv + vec2(-hp.x, -hp.y)) * 2.0;
  fragColor = s * (1.0 / 12.0);
}`;
  const VS_UI = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_inst_tex;
uniform vec4 u_vp;
out vec2 v_px;
out vec2 v_local;
flat out int v_iid;
void main() {
  vec2 corners[6] = vec2[6](vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0));
  uvec4 r_u = texelFetch(u_inst_tex, ivec2(0, gl_InstanceID), 0);
  vec4 rect = vec4(uintBitsToFloat(r_u.x), uintBitsToFloat(r_u.y), uintBitsToFloat(r_u.z), uintBitsToFloat(r_u.w));
  vec2 local = corners[gl_VertexID % 6] * rect.zw;
  vec2 px = rect.xy + local;
  vec2 ndc = (px / max(u_vp.xy, vec2(1.0))) * vec2(2.0, -2.0) + vec2(-1.0, 1.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_px = px;
  v_local = local;
  v_iid = gl_InstanceID;
}`;
  const FS_UI = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_inst_tex;
uniform vec4 u_vp;
uniform sampler2D u_atlas_tex;
uniform sampler2D u_blur_tex;
uniform sampler2D u_ext_tex;
in vec2 v_px;
in vec2 v_local;
flat in int v_iid;
out vec4 fragColor;
vec4 unpack_rgba(uint c) {
  return vec4(float((c >> 24u) & 255u), float((c >> 16u) & 255u), float((c >> 8u) & 255u), float(c & 255u)) / 255.0;
}
float sdf_rbox(vec2 p, vec2 h, vec4 r4) {
  vec2 rx = (p.x < 0.0) ? vec2(r4.x, r4.w) : vec2(r4.y, r4.z);
  float r = min((p.y < 0.0) ? rx.x : rx.y, min(h.x, h.y));
  vec2 q = abs(p) - h + vec2(r);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
float fast_erf(float x) {
  float s = (x < 0.0) ? -1.0 : 1.0;
  float a = abs(x);
  float t = 1.0 / (1.0 + 0.3275911 * a);
  float poly = t * (0.2548296 + t * (-0.2844967 + t * (1.4214137 + t * (-1.4531520 + t * 1.0614054))));
  return s * (1.0 - poly * exp(-a * a));
}
void main() {
  uvec4 w0 = texelFetch(u_inst_tex, ivec2(0, v_iid), 0);
  uvec4 w1 = texelFetch(u_inst_tex, ivec2(1, v_iid), 0);
  uvec4 w2 = texelFetch(u_inst_tex, ivec2(2, v_iid), 0);
  uvec4 w3 = texelFetch(u_inst_tex, ivec2(3, v_iid), 0);
  uvec4 w4 = texelFetch(u_inst_tex, ivec2(4, v_iid), 0);
  uvec4 w5 = texelFetch(u_inst_tex, ivec2(5, v_iid), 0);
  vec4 rect = vec4(uintBitsToFloat(w0.x), uintBitsToFloat(w0.y), uintBitsToFloat(w0.z), uintBitsToFloat(w0.w));
  vec4 clip = vec4(uintBitsToFloat(w1.x), uintBitsToFloat(w1.y), uintBitsToFloat(w1.z), uintBitsToFloat(w1.w));
  vec4 uv_p = vec4(uintBitsToFloat(w4.x), uintBitsToFloat(w4.y), uintBitsToFloat(w4.z), uintBitsToFloat(w4.w));
  vec2 p = v_px;
  if (p.x < clip.x || p.y < clip.y || p.x >= clip.x + clip.z || p.y >= clip.y + clip.w) discard;
  float clip_r = float(w5.z & 65535u) * 0.0625;
  float clip_a = 1.0;
  if (clip_r > 0.01) {
    float cd = sdf_rbox(p - (clip.xy + clip.zw * 0.5), clip.zw * 0.5, vec4(clip_r));
    clip_a = clamp(0.5 - cd / max(fwidth(cd), 0.5), 0.0, 1.0);
    if (clip_a <= 0.002) discard;
  }
  float opacity = float(w5.y & 65535u) / 65535.0;
  vec4 r4 = vec4(float(w2.x & 65535u), float(w2.x >> 16u), float(w2.y & 65535u), float(w2.y >> 16u)) * 0.0625;
  float border_w = float(w2.z & 65535u) * 0.0625;
  float shadow_blur = float(w2.z >> 16u) * 0.0625;
  uint kind = w5.x & 255u;
  uint flags = w5.x & 0xFFFFFF00u;
  if (kind == 5u) {
    vec2 bc = uv_p.xy + uv_p.zw * 0.5;
    float d = sdf_rbox(p - bc, uv_p.zw * 0.5, r4);
    float sigma = max(0.5, shadow_blur * 0.5);
    float cov = 0.5 * (1.0 - fast_erf(d / (sigma * 1.41421356)));
    vec4 sc = unpack_rgba(w3.w);
    float a = sc.a * cov * opacity * clip_a;
    if (a <= 0.002) discard;
    fragColor = vec4(sc.rgb, a);
    return;
  }
  if (kind == 2u) {
    vec2 t = v_local / max(rect.zw, vec2(1.0));
    vec2 uv = mix(uv_p.xy, uv_p.zw, t);
    float cov = texture(u_atlas_tex, uv).a;
    vec4 tc = unpack_rgba(w3.x);
    float a = tc.a * cov * opacity * clip_a;
    if (a <= 0.002) discard;
    fragColor = vec4(tc.rgb, a);
    return;
  }
  if (kind == 3u) {
    vec2 t = v_local / max(rect.zw, vec2(1.0));
    vec2 uv = mix(uv_p.xy, uv_p.zw, t);
    vec4 s = texture(u_atlas_tex, uv);
    float a = s.a * opacity * clip_a;
    if (a <= 0.002) discard;
    fragColor = vec4(s.rgb / max(s.a, 0.001), a);
    return;
  }
  if (kind == 4u) {
    vec2 hs = rect.zw * 0.5;
    float d = sdf_rbox(v_local - hs, hs, r4);
    float aa = clamp(0.5 - d / max(fwidth(d), 0.5), 0.0, 1.0);
    vec2 t = v_local / max(rect.zw, vec2(1.0));
    vec2 uv = mix(uv_p.xy, uv_p.zw, t);
    vec4 s = texture(u_ext_tex, uv);
    float a = s.a * aa * opacity * clip_a;
    if (a <= 0.002) discard;
    fragColor = vec4(s.rgb, a);
    return;
  }
  vec2 hs = rect.zw * 0.5;
  float d = sdf_rbox(v_local - hs, hs, r4);
  float fw = max(fwidth(d), 0.5);
  float shape_a = clamp(0.5 - d / fw, 0.0, 1.0);
  if (shape_a <= 0.002) discard;
  vec4 c0 = unpack_rgba(w3.x);
  vec4 c1 = unpack_rgba(w3.y);
  float gt = 0.0;
  if ((flags & 256u) != 0u) gt = clamp(v_local.y / max(rect.w, 1.0), 0.0, 1.0);
  else if ((flags & 512u) != 0u) gt = clamp(v_local.x / max(rect.z, 1.0), 0.0, 1.0);
  else if ((flags & 1024u) != 0u) gt = clamp(length((v_local - hs) / max(hs, vec2(1.0))), 0.0, 1.0);
  vec4 fill = mix(c0, c1, gt);
  vec3 rgb = fill.rgb;
  float out_a = fill.a;
  if (kind == 1u && u_vp.w > 0.5) {
    vec2 suv = vec2(p.x / max(u_vp.x, 1.0), 1.0 - p.y / max(u_vp.y, 1.0));
    vec3 bg = texture(u_blur_tex, suv).rgb;
    float luma = dot(bg, vec3(0.299, 0.587, 0.114));
    bg = mix(vec3(luma), bg, 1.18);
    float top_sheen = clamp(1.0 - v_local.y / max(rect.w * 0.35, 1.0), 0.0, 1.0) * 0.045;
    rgb = mix(bg, fill.rgb, fill.a) + vec3(top_sheen);
    out_a = 1.0;
  }
  if (border_w > 0.05) {
    float inner_a = clamp(0.5 - (d + border_w) / fw, 0.0, 1.0);
    float ring = clamp(shape_a - inner_a, 0.0, 1.0);
    vec4 bc = unpack_rgba(w3.z);
    float ba = bc.a * ring;
    rgb = mix(rgb, bc.rgb, ba);
    out_a = max(out_a, ba);
  }
  fragColor = vec4(rgb, out_a * shape_a * opacity * clip_a);
}`;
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
  const blitProg = compileProg(VS_FULL, FS_BLIT);
  const downProg = compileProg(VS_FULL, FS_DOWN);
  const upProg = compileProg(VS_FULL, FS_UP);
  const uiProg = compileProg(VS_UI, FS_UI);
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
    syncAtlas(mem, ptr, w, h, gen) {
      if (w <= 0 || h <= 0) return;
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      if (w !== atlasW || h !== atlasH) {
        atlasW = w; atlasH = h; atlasGen = -1;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, ptr, w * h * 4));
        atlasGen = gen;
      } else if (gen !== atlasGen) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, ptr, w * h * 4));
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
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      gl.bindVertexArray(null);
    }
  };
}
