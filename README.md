# Gui

A freestanding immediate-mode GUI core written in Omega. Applications use ordinary machines to lay out rectangles, route input and paint their own controls. The core has no window, drawing, heap or font dependency.

[Design, extension boundaries and Squalr-Omega adoption](DESIGN.md)

[Run the native type specimen](SPECIMEN.md) or use the optional [software painter](software/painter.omg) to draw text and rounded rectangles with Scribe and Illumination.

## GPU painter

The optional [GPU painter](gpu/painter.omg) writes into the application's open [Gpu](https://github.com/CathedralOS/Gpu) pass. Core layout and input remain freestanding. Check out `Gpu` beside `Gui`, then add `Gui`, `Gui/gpu` and `Gpu/source` as shown in the [example build](gpu_tests/build.omg).

[Build](gpu/build.omg) selects a [shader implementation](gpu/shaders/metal.omg) for the [program interface](gpu/program.omg). The painter submits a borrowed command list to `|recording|::Pass`. Each flush binds both shader stages and draws the instances. The painter needs `ForeignCodeExecution` only. The host owns presentation and submission.

Open a painter once per device with the logical canvas dimensions. Use `fill` for clipped rectangles and rounded corners, and `bitmap` for small one-bit masks up to 8×8. Colors use 0xRRGGBBAA. The painter batches up to 64 instances per draw. Flush before switching renderers or submitting. Close the painter before closing the device. The software painter still handles Scribe outline text.

```omega
let painted: bool8 = |painter|::fill(@mutable painter, @mutable pass, button, clip, 6, 0x3467d4ff)
    && |painter|::flush(@mutable painter, @mutable pass);
```

Run the [hardware check](gpu_tests/main.omg) on macOS. It verifies clipping, rounding, batch order and bitmap coverage from GPU readback.

```sh
omega build --offline --build-dir build/gpu gpu_tests/build.omg
MTL_DEBUG_LAYER=1 build/gpu/gui_gpu_check
```

## Use

Add a dependency to your application's existing `build.omg`, then import `{gui}/ui.omg`. A sibling checkout can use this declaration.

```omega
_ = Build::dependency(builder, |dependency|::from_source(Source::Path { location: "../Gui" }));
```

Keep one zero-initialized `Ui` per input surface and one zero-initialized `Slot` with each independently interactive object. A label, decoration or background that only needs drawing can use layout directly. Supply one input sample per call. For an entire click, send both the press and release in order even when they occur between display refreshes.

```omega
use {gui}/ui.omg as ui;

machine toolbar(
    ctx: @mutable |ui|::Ui,
    play: @mutable |ui|::Slot,
    position: @mutable |ui|::Slot,
    input: |ui|::Input,
    bounds: |ui|::Rect
) -> bool8 {
    |ui|::begin(ctx, input);
    mutable row: |ui|::Layout = |ui|::horizontal(bounds, 8);
    let button: |ui|::Rect = |ui|::take(@mutable row, 48);
    let track: |ui|::Rect = |ui|::remaining(@row);
    |ui|::register(ctx, play, button, row.clip, |ui|::CLICK | |ui|::FOCUS);
    |ui|::register(ctx, position, track, row.clip, |ui|::DRAG);
    |ui|::resolve(ctx);
    let action: |ui|::Response = |ui|::response(ctx, play);
    let drag: |ui|::Response = |ui|::response(ctx, position);
    // Paint using action.rect and drag.rect, clipped to their visible bounds.
    action.clicked
}
```

### Routing

1. `begin` receives pointer position, the current primary button state (`down`) and optional keyboard edges (`tab`, `activate`, `cancel`). `shift` reverses Tab order. Send `cancel` on capture loss.
2. `register` each interactive region once in back-to-front order. The last visible eligible region under the pointer wins. A row can register first, then register a checkbox or disclosure arrow on top. Sense zero passes input through. `HOVER` reserves a hover-only region. Combine `CLICK`, `DRAG` and `FOCUS` as needed.
3. `resolve` determines capture, hover and focus after seeing the complete set of regions. This avoids delivering a click to a parent before its children are known. Repeated resolution of the same sample is harmless.
4. `response` returns a value. Read the same response as often as needed for painting and apply its action to the model once. `pressed` indicates capture, `inside` tests clipped geometry and `hovered` respects other regions. Activation of a focused clickable region also sets `clicked`. A drag begins after three pixels on either axis. `dx` and `dy` are signed distances from the press, available through the release sample. `drag_stopped` and `cancelled` distinguish completion from cancellation. A control may call `mark_changed` on its local response after editing a value.

A slot carries its previous registration position and sample number. A fresh position is assigned on every sample. Moving a slot with its model object keeps focus and capture during reordering. Omega ownership prevents consuming a slot and continuing to use the old copy. Do not share one slot across surfaces or register it twice in a sample. The first registration wins. Reset slots together with their owning context.

Fully clipped, disabled or omitted objects lose capture and focus. Querying an omitted slot immediately after resolution reports cancellation and focus loss for that sample. A held press can only lose capabilities. Adding `CLICK` during a drag cannot trigger a click. Removing `DRAG` during an active drag cancels it. Leaving a still-visible region while dragging keeps capture. For a recycled list cell, call `recycle` before binding its slot to a different object. Application state such as a combo's open flag, text, selection or a drag's initial value remains with the application.

### Layout and scrolling

Rectangles use signed device coordinates and half-open edges. `horizontal` and `vertical` construct cursors. `allocate` reserves the requested dimensions, `take` fills the cross axis and `remaining` reports unused space. `child` creates a new independent cursor clipped to the parent. Content retains its full dimensions even when partially outside the viewport.

`visible_rows` returns the half-open range `[first, end)` for a fixed-height list. Add `y` to the viewport top to position the first row. Work is constant regardless of row count. For persistent scroll state use `{gui}/scroll.omg`. Its `rows` machine clamps a 64-bit pixel offset after content changes and returns both the visible range and the unconsumed wheel delta. Send deltas to the innermost viewport first and forward the remainder to its parent.

### Splitting a row or column

Import `{gui}/flex.omg` as `flex` to split a cursor's remaining area without advancing it. Each track describes one child layout. For a 103-pixel row, two 3-pixel gaps and a fixed 20-pixel strip leave 77 pixels. Weights of one and two split that into 26 and 51 pixels.

```omega
let row: |ui|::Layout = |ui|::horizontal(|ui|::rect(0, 0, 103, 20), 3);
let tracks: [|flex|::Track; 3] = [
    |flex|::Track { fixed: 20, .. },
    |flex|::Track { weight: 1u32, row: true, gap: 2, .. },
    |flex|::Track { weight: 2u32, .. }
];
mutable panes: [|ui|::Layout; 3];
let ok: bool8 = |flex|::split(@row, @tracks[..], @mutable panes[..]);
```

Each child inherits the parent clip and has its own direction and gap. A track can have both a fixed basis and a weight. Rounding carries fractional pixels across tracks. If no track has weight, trailing space remains unused. When space runs short, gaps shrink first, then the fixed sizes shrink proportionally. Negative bases and parent gaps count as zero. A short output slice or overflowing totals return `false` without writing any children.

### Damage

Use `{gui}/damage.omg` with a caller-owned slice of rectangles. Start each repaint with `begin(viewport)`, call `add` for each affected region and `moved` for both the old and new bounds of moving content. Iterate `region` from zero up to the returned state's exclusive `count`. Keep the same scratch slice for the entire pass. The list coalesces overlaps and preserves distant updates. If scratch fills up, the renderer can repaint the conservative union returned by `region`, even with zero scratch capacity. Include antialiasing and effect margins in invalidations.

## Verification

The root API uses [tests](tests/main.omg). The separate [GUI2 suite](gui2_tests/main.omg) exercises core, scene and the software backend with sibling Vector and Scribe checkouts. Keep these test packages separate so their Omega source roots do not overlap.

Run both positive test programs, then check the expected ownership error from the negative fixture.

```sh
omega build --offline --build-dir build/core tests/build.omg
build/core/gui_tests
omega build --offline --build-dir build/gui2 gui2_tests/build.omg
build/gui2/gui2_tests
omega build --offline --build-dir build/negative tests-negative/build.omg
```

The final command must report that owned storage is used after its value was transferred or consumed. The native [tests](tests/main.omg) exercise clipping, weighted layout, activation, pointer capture, cancellation, ownership transfer, reordered and virtualized rows, keyboard traversal, 64-bit offsets and damage overflow. A [negative fixture](tests-negative/main.omg) checks that reusing a transferred slot fails compilation.

The initial core supports one pointer, integer coordinates, fixed-height virtual lists and explicit damage. Text input, IME, accessibility and platform event translation belong to subsequent integration work.
