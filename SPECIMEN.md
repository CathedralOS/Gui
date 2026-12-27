# Native type specimen

Place [Scribe](https://github.com/CathedralOS/Scribe), [Illumination](https://github.com/CathedralOS/Illumination) and Gui in the same parent directory. The demo uses the local Omega compiler and its bundled system and window packages. Run from Gui.

Choose a TrueType font and run either host from the checkout.

```sh
font=/path/to/font.ttf
omega build --offline --build-dir build/desktop examples/specimen/desktop/build.omg
build/desktop/specimen_window < "$font"

omega build --offline --build-dir build/headless examples/specimen/headless/build.omg
build/headless/specimen_offscreen < "$font" > build/headless/frames.rgba
```

No fonts, bitmaps or generated objects are stored in Git.

Click the title field, type, drag a selection or use Shift with the arrow keys. Backspace and Delete operate on the selection or one scalar. Drag the size slider or use its arrow keys. Choose a palette, switch on guides or reset the composition. Tab and Shift+Tab move focus, Enter activates a focused button and Escape clears focus.

[scene.omg](examples/specimen/scene.omg) registers the controls and edits the model. [poster.omg](examples/specimen/poster.omg) paints the same model for both hosts. The sample defines the controls in application code. Its landscape is four cubic paths, a circle and a rectangle.

- [desktop](examples/specimen/desktop) presents the software buffer through Omega WindowHost. The event loop sleeps until input or a redraw. The final adapter packs opaque RGBA into native RGB words.
- [headless](examples/specimen/headless) replays reset, UTF-8 replacement, pointer capture, palette selection and guides. The Omega executable checks the resulting pixels and rejects empty font input. The file `build/headless/frames.rgba` contains two consecutive row-major RGBA8 images, 960 × 624 pixels each.

To view both frames with ImageMagick, run this command after the headless test.

```sh
convert -size 960x624 -depth 8 rgba:build/headless/frames.rgba build/headless/frame-%d.png
```

The example uses a fixed canvas and redraws it on events. It reads a single TrueType font smaller than 2 MiB from standard input. The edit buffer holds 64 UTF-8 bytes. Long titles clip at the poster margin. Buffer sizes are choices made in the example. The libraries accept caller-sized slices. The desktop host was exercised on Linux x86-64 with X11. It needs a normal desktop stack size of at least 8 MiB for the sample buffers.

## Reuse the software painter

The optional [software](software) package adapts Gui geometry to Illumination and Scribe. Add local dependencies on Gui, Gui/software, Scribe and Illumination as in the [example build](examples/specimen/build.omg). The standalone core has none of these rendering dependencies.

Import `{gui_software}/painter.omg` as `painter`. Construct a `Painter` once per pass with a mutable RGBA8 slice, immutable font bytes and the corresponding face. Supply working slices of positioned glyphs, outline points, flattened edges and coverage cells. [Scribe's paint notes](https://github.com/CathedralOS/Scribe/blob/main/PAINT.md) give the sizing rules. The same storage is reused on each call.

```omega
// p is a mutable Painter reference, s is an Illumination Surface.
// Keep the full geometry when a parent clips the visible portion.
let clip: |draw|::Surface = |painter|::clip(s, response.visible);
let ok: bool8 = |painter|::fill(p, clip, response.rect, 6, 0x30363affu32)
    && |painter|::centered(p, clip, response.rect, "Export", 15u64, 0xffffffffu32);
```

Use `painter::text` for an explicit x origin and baseline. Access `p.pixels` directly with Illumination for paths, strokes and masks. All drawing happens in order. Callers choose the invalidation and caching strategy.
