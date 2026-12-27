# Manuscript design and downstream adoption

Start with one control in an existing window. An application can adopt [input routing](ui.omg) while retaining every pixel of its current renderer. It can also use the [software painter](software/painter.omg) without adopting the input router. These are separate decisions.

## Where a change belongs

| Owner | Responsibility | Example contribution |
| --- | --- | --- |
| Application | Model identity, commands, appearance, focus policy, native events and window lifetime | A searchable combo box or a draggable column divider |
| Manuscript core | Geometry, layout, interaction, scroll and damage | A reusable variable-height row index with scroll anchoring |
| Manuscript/software | Converting UI geometry and measured text to draw calls | Alignment and clipping for a premeasured run |
| [Scribe](https://github.com/CathedralOS/Scribe/blob/main/DESIGN.md) | Font tables, positioned glyphs, byte offsets and text edits | Shared line breaking or cluster-aware caret movement |
| [Illumination](https://github.com/CathedralOS/Illumination/blob/main/DESIGN.md) | Paths, coverage, paint and compositing | A reusable stroke style or gradient |

Keep the core freestanding. A widget can start as an ordinary application machine. If it exposes a shared problem, extract the smallest operation that solves it. For example, a popup needs clipping, ordering and dismissal. Its option type, labels, icons and selected value stay with the application. No DSL, name registry or standard widget set is required.

## Interaction contract

1. Use one zero-initialized `Ui` for regions that compete for input on one surface. Feed each input sample to `begin`. Preserve a press followed by a release even when only one repaint is needed.
2. Compute layout and register once per target in back-to-front order. The last eligible visible region wins. Register an overlay after the content beneath it. When a modal must block the background, omit or disable background targets. A zero sense passes hits through.
3. Call `resolve` once. Read responses, apply model actions once, then paint. Keep model ordering stable between registration and response. Defer destructive changes to the end of the pass. A repaint alone must never replay a keyboard edge or command.
4. A `Slot` is caller-owned interaction state. Keep it with the object across moves. Never persist its rank as a model key. A recycled row must call `ui::recycle` before it represents a different object. A hidden target loses capture and focus. Query an omitted slot immediately after resolution if cancellation matters.

Two phases let a popup that appears late in draw order win a hit before the underlying control acts. A control name can change, repeat or be absent. The caller carries the slot across samples. The [negative fixture](tests-negative/main.omg) verifies that transferring a slot invalidates the old owner.

### Large views

Use [scroll::rows](scroll.omg) before constructing cells. With a million rows of height 20, a 40-pixel viewport and offset 25, the range is `[1, 4)` with first y = −5 relative to the viewport. Register only those rows, clip their full bounds and send `remaining` to the parent. Keep selection in model coordinates across scrolling. A small pool of visible slots is sufficient if each binding change is handled explicitly. For a drag that must survive scrolling, capture on a persistent viewport target and compute the row under the pointer.

[Damage](damage.omg) is explicit. Include old and new bounds plus ink overhang. Repaint the background and intersecting layers in order inside each dirty region. Fall back to a full repaint when the backing buffer is lost or the scale changes. The [specimen](SPECIMEN.md) uses full redraws.

## Squalr-Omega migration

These are proposed integration points against [Squalr-Omega at 9f3c9f5](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/build.omg). The existing desktop host, platform painters and widgets remain available. Follow the consumer's porting and parity rules when changing it.

### Dependencies

Check out `Squalr-Omega`, `Manuscript`, `Illumination` and `Scribe` as siblings. In the desktop package's `squalr/build.omg`, add only the first line for layout and input. The remaining lines enable the same imports as the [specimen](examples/specimen/build.omg).

```omega
    _ = Build::dependency(builder, |dependency|::from_source(Source::Path { location: "../../Manuscript" }));
    _ = Build::dependency(builder, |dependency|::from_source(Source::Path { location: "../../Manuscript/software" }));
    _ = Build::dependency(builder, |dependency|::from_source(Source::Path { location: "../../Illumination" }));
    _ = Build::dependency(builder, |dependency|::from_source(Source::Path { location: "../../Scribe" }));
```

The core imports as `{manuscript}`, the painter as `{manuscript_software}/painter.omg`. The optional packages use relative sibling dependencies. Keep the directory names and case. For a reproducible consumer build, record the three revisions together. A standalone Git dependency on the software subdirectory has no guarantee of resolving its two siblings.

### First change to try

Route one toolbar region containing [icon buttons](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/src/ui/widgets/controls/icon_button.omg). Keep its existing layout, command dispatch and painting. Add one slot per button to persistent view state. Register with `CLICK | FOCUS` when enabled. For the old hover painter pass the original rectangle only when the response is hovered. Dispatch through one input path. Check disabled and overlapping controls, a release outside the button, Tab traversal and focus loss. Retire the legacy hit test for that region once the behavior agrees.

The [geometry module](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/src/ui/geometry.omg) uses half-open edges. Manuscript uses an origin and extent. Keep both hit testing and rendering in a consistent coordinate system. Apply [viewport and DPI conversion](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/src/ui/viewport.omg) once per boundary. If the existing painter scales logical coordinates, keep layout in that space. A raw Illumination surface needs buffer pixels.

```omega
use src/ui/geometry.omg;
use {manuscript}/ui.omg;

machine bounds(area: |geometry|::Rect) -> |ui|::Rect {
    let width: i32 = |geometry|::sub(area.right, area.left);
    let height: i32 = |geometry|::sub(area.bottom, area.top);
    |ui|::rect(area.left, area.top, width, height)
}

machine rgba(color: u32, opacity: u8) -> u32 {
    let red: u32 = color & 255u32;
    let green: u32 = (color >> 8u32) & 255u32;
    let blue: u32 = (color >> 16u32) & 255u32;
    (red << 24u32) | (green << 16u32) | (blue << 8u32) | (opacity as u32)
}
```

### Subsequent changes

- **Lists.** Keep [scrollbar appearance and grab policy](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/src/ui/widgets/scroll_bar.omg) local. Use `scroll::rows` for fixed-height lists. Retain its 64-bit offset instead of narrowing it to the thumb's travel range.
- **Painting.** [Squalr's Painter](https://github.com/CathedralOS/Squalr-Omega/blob/9f3c9f511039707dda0eb54a089102d8b7ccdc47/squalr/src/ui/draw/software_surface.omg) uses native device handles. Manuscript's `Painter` borrows slices. Start with an offscreen panel. Compare colors, clipping and presentation using [Illumination's conversion checks](https://github.com/CathedralOS/Illumination/blob/main/DESIGN.md#host-adaptation).
- **Text.** Move measurement, hit testing and drawing for a single field together. Preserve the existing platform path for unsupported runs. Follow [Scribe's field migration](https://github.com/CathedralOS/Scribe/blob/main/DESIGN.md#one-search-field).

## Extending Manuscript

Give a core change a small regression in [tests/main.omg](tests/main.omg) that exercises several samples and checks who owns focus, capture and the action. Run `./check.sh`. For paint changes also run `./specimen.sh headless` with the sibling checkouts. Verify desktop input in the consuming app at normal and fractional display scale. A passing offscreen test cannot establish platform parity.

The current router handles one pointer and integer rectangles. IME, accessibility, multi-pointer gestures and variable-height virtualization remain open. Keep platform event translation in the host until two consumers establish a common contract.
