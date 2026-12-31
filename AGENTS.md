# Working in Gui

Read [DESIGN.md](DESIGN.md). The root `gui` API starts at `ui.omg`. The separate `gui_core` package owns geometry, layout, input and motion. Keep their types and consumers distinct.

- Keep layout and input freestanding. The application owns its model, window and focus policy. Preserve slot ownership and half-open rectangle boundaries.
- Scene records paint commands. Backends consume them. Update encoding and decoding together and preserve the display-list word layout. Use Scribe for text and Vector for coverage.

## Use Omega

- Use Omega whenever it can feasibly do the work, including tests, scripts, shader/layout code, and local automation. Do not write, generate, or require Python or Node/JavaScript tooling.
- Keep `backends/web/` JavaScript strictly to the bare-minimum browser syscall/WebGPU/WebGL2/AudioWorklet/IndexedDB trampoline with zero console-specific logic or helpers.

## Keep changes easy to follow

- Give each subsystem one obvious starting file named for the subsystem or its driver. Link back to its caller and forward to the next steps in a short header or local README when imports alone leave that unclear. Avoid circular imports for navigation.
- Aim for 3–8 distinct choices per level. Flat catalogs of interchangeable commands, instructions or tests are fine. Split mixed responsibilities behind meaningful entry points. Skip empty forwarding layers.
- Name parameters, locals and import aliases by role. Avoid single letters and generic numbered names. Preserve public field names and established technical vocabulary.
- Reuse an Omega domain for a recurring invariant. Validate at the boundary and carry the refined value through helpers. Keep relational bounds tied to their actual buffers. Introduce a domain with its first consumer.
- Update imports, links and examples in the same change. Keep refactors behavior-preserving and separate from new features.

## Verification

Build and run `tests/build.omg` for the root API. The ownership fixture `tests-negative/build.omg` must fail specifically on reuse of a transferred slot. Build and run the GUI2 suite for core, scene or backend changes. Use `omega build --offline --build-dir build/<suite> <plan>` and run the emitted executable.
