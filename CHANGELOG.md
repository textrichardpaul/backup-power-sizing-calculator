# Changelog

## 1.1.0, 2026-11-30

- Runtime table now lists all nine station sizes (300 to 10,000 Wh), so the recommended size always gets a marked row.
- Edited fields now show the corrected value used in the calculation: run share above 100 is capped, negative or non-numeric entries become 0, and fractional quantities are rounded.
- Custom backup length now matches the result: entries above the 240 hour maximum are clamped in the field, and a cleared or 0 entry visibly falls back to the default 24 hours instead of silently keeping the previous length.
- "Hours a day" is now capped at 24 in both the field and the calculation.
- The space heater verdict now uses the heater's own settings (run share and hours a day) instead of watts and quantity only, so the verdict figure cannot contradict the sizing result.
- Keyboard focus is now preserved when the device list rebuilds: opening or closing a device's Details, or removing a device, restores focus to the control that was used.
- Added a noscript note explaining why the page looks empty when scripts are off or blocked, since the presets, device list and answer are built by script.

## 1.0.0, 2026-10-22

- First public release of the standalone sizing calculator.
- Device catalogue with situation and room presets, per-device watts, hours, and run share, plus start-up surge handling.
- Recommendations given by capacity class, with a minimum inverter size.
- Sizing math: 85 percent of nameplate capacity treated as usable, with a 1.25 safety buffer on the energy you need.
- Test suite in `test/` verifies the math against hand-calculated cases; run it with `npm test`.
