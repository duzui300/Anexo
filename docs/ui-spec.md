# UI specification

This document is filled in from the Phase 0 reference capture (see `reference-local/`, which is
gitignored). Only distilled dimensions, hierarchy, behavior, and tokens belong here — never
captured screenshots or copied assets.

## Brand

- Name: Anexo
- Mark: an organic pressed-leaf seal in stone brown and sage; no gradient, no perfect circle
- Product tone: a quiet field notebook — warm paper, ink, sage for interaction; calm, dense,
  keyboard-friendly, no promotional surfaces
- Type: system serif headings (Iowan Old Style / Palatino / Georgia + CJK serif fallback), system
  sans body; no downloaded fonts

## Tokens

Defined in `src/ui/tokens.css` as `--ax-*`. Light and dark themes share names; the base token
block applies to `:root`, `:host`, and `.ax-root` so shadow roots get radii, fonts, and texture in
dark mode too.

| Group     | Notes                                                                                 |
| --------- | ------------------------------------------------------------------------------------- |
| Brand     | stone brown `--ax-brand-600`, sage `--ax-brand-500`/`--ax-accent-500`                 |
| Surfaces  | warm cream `--ax-bg`/`--ax-surface`/`--ax-surface-sunken`                             |
| Text      | ink `--ax-text`, warm muted/subtle                                                    |
| Borders   | warm stone `--ax-border`/`--ax-border-strong`                                         |
| State     | terracotta danger, ochre warning, olive success                                       |
| Shape     | radii 10–30 px plus `--ax-radius-organic` (asymmetric panels) and pill controls       |
| Type      | `--ax-font` (sans body), `--ax-font-serif` (headings), 11–30 px scale, line 1.5       |
| Texture   | `--ax-paper-texture` static inline SVG grain on large paper surfaces                  |
| Motion    | 320/480 ms ease-in-out colour transitions; hover presses 1 px; reduced motion honored |
| Elevation | warm low-alpha `--ax-shadow-sm/md/lg`                                                 |

## Surfaces and dimensions (from the Phase 0 reference capture)

| Surface                 | Reference dimensions                                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar                 | mounts inside ChatGPT's `#history`; 243×573 px at 1440×900; rows min-height 28 px, 4 px padding, 4 px vertical margin, 6 px radius                                                     |
| Sidebar row             | title 14 px / 20 px; subtitle 12 px; count pill 18 px high, 8 px radius, 11 px text; actions hidden until hover                                                                        |
| Time bucket header      | 24 px high; 11 px uppercase label; non-hover background                                                                                                                                |
| Right rail              | fixed top 72 px, right 12 px, bottom 16 px, width 320 px, max `calc(100vw - 24px)`, z-index 10050; panel has a 1 px border and 2 px/12 px shadow                                       |
| Rail panel              | header row with title and close; sub-tabs 2-up segmented control; cards at ~9% white on dark; footer 44 px with brand, Upgrade pill, settings gear                                     |
| Whisker strip           | fixed right 12 px, top 25%, width 140 px, gap 10 px, padding 16 px 0; bar 8×44 px, radius 4 px 0 0 4 px; label 12 px, 5×12 px padding, 8 px radius, hidden until hover; 9 px amber dot |
| Power button            | 32×32 px, 8 px radius, fixed right 18 px, bottom 16 px; z-index above the rail                                                                                                         |
| Power popover           | 268 px wide, 12 px padding, 16 px radius, bottom `calc(100% + 12px)`, 18 px/36 px shadow                                                                                               |
| Command Center          | 1180 px wide / 92vw, 820 px high / 90vh; 228 px left nav; 20 px header; close button 36×36 px; full-screen under 720 px                                                                |
| Settings row            | ~72 px high; 14 px bold label; 13 px muted description; 28×16 px switch                                                                                                                |
| Theme segmented control | 3 equal segments, 44 px high, 10 px radius; active segment uses the brand color                                                                                                        |
| Toasts                  | top-right, 360 px max, 4 s default, 8 px stack gap                                                                                                                                     |
| Meta row                | 28 px high, 4 px gap; icon buttons 28×28 px, 6 px radius; timestamp 0.7 rem, 28 px line-height                                                                                         |
| Note highlight          | yellow `#facc15` at ~55% alpha; hover popover 280 px wide, 12 px padding, 10 px radius                                                                                                 |
| Follow-up chips         | below assistant message; 8 px gap; wrap; 12 px label                                                                                                                                   |

The original uses green `#386641` / `#a7c957` accents. Anexo keeps the geometry but uses its own
warm cream/stone/sage palette, serif headings, organic radii, and paper grain so the open-source
build has a distinct natural-organic identity. Dimensions and scroll behavior in the table above
remain unchanged by the visual redesign.

Z-index layers live in `src/ui/z-index.ts`: rail 1000, power 1010, toast 1020, modal 1030,
menu 1040.

## Interaction rules

- Hover reveals row actions; selection is keyboard accessible.
- Context menus support ArrowUp/Down, Home/End, Enter, Escape.
- Dialogs use `<dialog>` in the overlay shadow root; focus is trapped and restored.
- `Ctrl/Cmd+Shift+Comma` opens the Command Center.
- `//` in the composer opens the prompt palette.
- `Ctrl/Cmd+Shift+E` runs the prompt optimizer when the composer is focused (Phase 2).
- Reduced motion is honored globally.
- Light/dark follows the Anexo theme setting, defaulting to system.

## States

Every surface defines loading, empty, error, disabled, and unsupported-capability states. When a
ChatGPT capability probe fails, the surface hides and a single non-blocking diagnostic is shown in
settings, never an alert or thrown error.

## Reference capture

The Phase 0 harness loads the original packed extension unpacked in an isolated Chromium profile,
routes `https://chatgpt.com/*` to `tests/fixtures/chatgpt/page.html`, and captures screenshots,
host HTML, shadow HTML, and host computed styles. Outputs live in `reference-local/captures/` and
are gitignored. Distilled specs only belong in this document.

## Capture checklist

Sidebar, folder context menu, conversation context menu, multi-select bar, add-to-folder dialog,
details dialog, delete confirm, right rail (minimap/bookmarks/notes), side chat, composer chips,
power popover, Command Center (General/Library/AI/About), onboarding, popup, welcome, toasts,
light/dark, 1280/1440/1920 widths.
