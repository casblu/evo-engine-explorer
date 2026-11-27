# Sportster Evo Engine Explorer

This is an interactive 3D teardown of the carbureted Harley-Davidson Sportster Evolution engine (1986–2003, 883/1100/1200), and it runs in any modern browser on a phone or a PC.

- Orbit and zoom the engine, explode it with a slider, and tap or click any of the 82 separate parts to isolate it.
- A parts list groups everything by system.
- Each part has an info panel with its function, linked specs, and sources.
- An 883/1200 toggle switches the variant, a "Turn crank" animation runs the engine, and a Reset button restores the default view.
- The full spec sheet is in `specs.md` and `specs.json`. A value is **verified** only when at least two independent sources agree. A value with one source is flagged **unverified** in both the app and the sheet.

## Accuracy notes
- These dimensions are real values (inches): bore (3.000 / 3.498), stroke (3.812), rod length (6.926 c-c), wrist pin (0.792), valve head sizes, the 45° V angle, and the factory cam numbering and positions (#1 rear exhaust, #2 rear intake, #3 front intake, #4 front exhaust).
- These dimensions come from a single source and are used only for placement: cylinder length 5.375 and case deck height 4.650.
- These are approximations: the shapes of the cases, heads, covers, and carburetor, the cam-gear placement, and the animated valve timing.

## Credits
- Built procedurally with three.js (MIT).
- No third-party meshes are used. evanphi's CC-BY Evolution STLs were evaluated, but they model the Big Twin Evo, not the Sportster, so they were not used.
- Sources are listed in `specs.md`.
