# Sportster Evo Engine Explorer

This is an interactive 3D teardown of the carbureted Harley-Davidson Sportster Evolution engine (1986–2003, 883/1100/1200), and it runs in any modern browser on a phone or a PC.

- Orbit and zoom the engine, explode it with a slider, and tap or click any of the 99 separate parts to isolate it.
- A parts list groups everything by system (now including fasteners and oil hoses).
- Each part has an info panel with its function, linked specs, and sources.
- An 883/1200 toggle switches the variant, a "Turn crank" animation runs the engine, and a Reset button restores the default view.
- A quality toggle switches between **High** (PBR materials, studio environment reflections, soft shadows, GTAO ambient occlusion) and **Fast** (no shadows/AO, lower pixel ratio). Phones start in Fast; desktops start in High. Add `?q=high` or `?q=low` to the URL to force one.
- The full spec sheet is in `specs.md` and `specs.json`. A value is **verified** only when at least two independent sources agree. A value with one source is flagged **unverified** in both the app and the sheet.

## v2 realism pass: what was modeled from reference photos
- **Cam chest:** four cams in a shallow arch over the pinion (#2/#3 highest), gear centre distances set by the mesh (28T cam gears, 18T pinion driving the 36T outer gear on #2; 1991–99 counts). Ignition timing rotor on the end of #2, inside the cam-cover "nosecone", with the round points cover over it.
- **Cam cover:** domed polished/chrome cover with the nosecone boss, perimeter screws, and the 90° oil-tank vent fitting at the rear.
- **Cylinders and heads:** 11 square-ish fins per barrel (counted from photos), deeper head fins, silver paint with machined fin edges, exhaust flange studs, intake flange, plug boss.
- **Rocker boxes:** three-piece stepped/ribbed profile (polished lower and middle, chrome top cover) with screws.
- **Pushrod tubes:** chrome two-piece telescoping tubes with spring cup, retainer clip and seal, seated in black lifter covers on the gearcase.
- **Oil hoses (1991–2003 routing, Sportsterpedia):** pump lower-front fitting → filter pad (H-D 62631-91, ~8.75 in), tank feed → pump lower-rear, pump upper-front → tank return, cam-cover rear → tank vent.
- **Primary:** two-dome primary cover with five-screw chrome derby cover and two-screw inspection cover.
- **Intake:** Keihin CV40 (40 mm bore) with vacuum-chamber dome, float bowl, accelerator pump and rod, throttle pulley and cables, enrichener knob; stock oval chrome air cleaner with element and backplate.

## Accuracy notes
- Real values (inches): bore (3.000 / 3.498), stroke (3.812), rod length (6.926 c-c), wrist pin (0.792), valve head sizes, CV40 bore (40 mm), the 45° V angle, factory cam numbering (#1 rear exhaust, #2 rear intake, #3 front intake, #4 front exhaust).
- Single-source and used only for placement: cylinder length 5.375 and case deck height 4.650.
- Still approximate: exact case, cover and fin contours, head-fin shapes, fastener counts, gear tooth form, air-cleaner size, cam-gear pitch diameters (scaled from photos), and the animated valve timing. Lobes are drawn outboard of the gears (the real cams have the gears outboard) so the pushrods clear the barrels in this simplified layout.
- Finish scheme follows the 1996–97 XL1200C / XLH photos (silver cylinders and heads, chrome covers). Factory finishes varied by model and year (e.g. black cylinders on some models).

## Reference photos used
- Wikimedia Commons: Harley Sportster train soupapes (CC BY-SA 4.0) https://commons.wikimedia.org/wiki/File:Harley_Sportster_train_soupapes.jpg
- Wikimedia Commons: Harley Davidson 1997 XLH1200C Sportster 1200 in Athens (CC BY-SA 4.0) https://commons.wikimedia.org/wiki/File:Harley_Davidson_1997_XLH1200C_Sportster_1200_in_Athens_on_11-1-2023.jpg
- Wikimedia Commons: Harley XL1200 Custom 96 (CC BY-SA 4.0) https://commons.wikimedia.org/wiki/File:Harley_XL1200_Custom_96.jpg
- Wikimedia Commons: HD 883 Hugger (CC BY 3.0) https://commons.wikimedia.org/wiki/File:HD_883_Hugger.JPG
- Wikimedia Commons: Sportster 1995 (CC BY 2.0) https://commons.wikimedia.org/wiki/File:Sportster_1995_(2312348508).jpg
- Wikimedia Commons: Harley-Davidson Museum Feb 2024 24, Evolution Sportster (CC BY-SA 4.0) https://commons.wikimedia.org/wiki/File:Harley-Davidson_Museum_February_2024_24_(Engine_Room--Evolution_Sportster,_1986-present).jpg
- Wikimedia Commons: Sportster 883 V-twin (public domain) https://commons.wikimedia.org/wiki/File:Sportster_883_V-twin.jpg
- Wikimedia Commons: Harley V-twin valve diagram (CC BY-SA 3.0) https://commons.wikimedia.org/wiki/File:Harley_V-twin_valve_diagram.jpg
- Sportsterpedia, EVO Engine Mechanicals (cam chest photos, cam/gear tooth table, timing-cup bolt) https://sportsterpedia.com/techtalk:evo:engmech02
- Sportsterpedia, EVO Engine Control (nosecone cam position sensor and rotor cup) https://www.sportsterpedia.com/techtalk:evo:engctl03
- Sportsterpedia, EVO Oiling: oil pump fittings and oil-line routing https://sportsterpedia.com/techtalk:evo:oil03 , https://sportsterpedia.com/techtalk:evo:oil04 , https://sportsterpedia.com/techtalk:evo:oil01

## Credits
- Built procedurally with three.js (MIT), including its GTAO post-processing pass.
- No third-party meshes are used. evanphi's CC-BY Evolution STLs were evaluated, but they model the Big Twin Evo, not the Sportster, so they were not used.
- Spec sources are listed in `specs.md`.
