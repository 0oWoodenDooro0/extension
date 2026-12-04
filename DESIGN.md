---
stitchProjectId: "14994936000248347064"
stitchDesignSystemId: "assets/2094260985410101454"
themeName: "Catppuccin Mocha × Material Design 3"
colorMode: "dark"
colors:
  surfaceContainerLowest: "#11111b"   # Mocha Crust (recessed inputs, scrim, on-primary text)
  surfaceContainerLow: "#181825"      # Mocha Mantle (sticky toolbars, tab bars, footers, code pills)
  surface: "#1e1e2e"                  # Mocha Base (page background, modal surface)
  surfaceContainer: "#313244"         # Mocha Surface0 (cards, tonal buttons, inactive chips)
  surfaceContainerHigh: "#45475a"     # Mocha Surface1 (elevated/dragged cards, subtle borders)
  outline: "#585b70"                  # Mocha Surface2 (drag handles, stronger borders)
  outlineVariant: "#45475a"           # Mocha Surface1 (hairline dividers, input borders)
  onSurface: "#cdd6f4"                # Mocha Text (primary copy, titles)
  onSurfaceVariant: "#a6adc8"         # Mocha Subtext0 (labels, metadata, placeholders)
  onSurfaceSubtle: "#bac2de"          # Mocha Subtext1 (secondary body copy)
  primary: "#cba6f7"                  # Mocha Mauve (filled CTA, active tab, focus ring)
  onPrimary: "#11111b"                # Mocha Crust (high-contrast text on Mauve)
  primaryContainer: "#3b2d54"         # Tonal Mauve container (selected filter chips, tonal CTA)
  onPrimaryContainer: "#ebd8ff"       # Soft Mauve text on primaryContainer
  secondary: "#b4befe"                # Mocha Lavender (tag chips, account links, secondary accents)
  onSecondary: "#11111b"
  secondaryContainer: "#2f3352"       # Tonal Lavender container (item tag pills)
  onSecondaryContainer: "#b4befe"
  tertiary: "#74c7ec"                 # Mocha Sapphire (Actor chips, regex pills)
  onTertiary: "#11111b"
  tertiaryContainer: "#1e3a4c"        # Tonal Sapphire container (actor filter & regex badges)
  onTertiaryContainer: "#74c7ec"
  error: "#f38ba8"                    # Mocha Red (destructive actions, error text)
  errorContainer: "#4a2232"           # Tonal Red container (delete/disconnect buttons)
  success: "#a6e3a1"                  # Mocha Green (synced status, valid extraction preview)
  warning: "#f9e2af"                  # Mocha Yellow (identifier duplicate / caution notices)
  warningContainer: "#3b3526"         # Tonal Yellow container (identifier warning banner)
typography:
  fontFamilySans: 'Inter, "Noto Sans TC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  fontFamilyMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'
  scale:
    titleMedium: { size: "16px", weight: 600, lineHeight: "22px", letterSpacing: "-0.01em" }
    titleSmall:  { size: "14px", weight: 600, lineHeight: "20px", letterSpacing: "0em" }
    bodyMedium:  { size: "13px", weight: 400, lineHeight: "18px", letterSpacing: "0em" }
    bodySmall:   { size: "12px", weight: 400, lineHeight: "16px", letterSpacing: "0em" }
    labelLarge:  { size: "13px", weight: 500, lineHeight: "18px", letterSpacing: "0.01em" }
    labelMedium: { size: "12px", weight: 500, lineHeight: "16px", letterSpacing: "0.02em" }
    labelSmall:  { size: "11px", weight: 500, lineHeight: "14px", letterSpacing: "0.02em" }
    monoSm:      { size: "12px", weight: 400, lineHeight: "16px", letterSpacing: "0em" }
    monoXs:      { size: "11px", weight: 500, lineHeight: "14px", letterSpacing: "0em" }
spacing:
  xxs: "4px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
radii:
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "16px"
  pill: "9999px"
---

# Design System — Collection & Search Extension

## 1. Visual Atmosphere & Direction

A high-density, low-glare dark productivity interface tailored for Chrome Side Panel / Firefox Sidebar (`~360–420px`) and the Extension Settings Popup (`440×520px`). It pairs **Catppuccin Mocha**'s warm slate-indigo dark palette with **Material Design 3 (M3)** tonal surface elevation, pill filter chips, and clear semantic typography hierarchy—relying on surface stepping rather than heavy drop shadows or harsh borders.

## 2. Color Usage Rules (M3 Tonal Hierarchy)

- **Surface elevation by luminance** (never stack pure black/white borders):
  - `surfaceContainerLowest` (`#11111b`): Recessed search inputs, modal scrim (`rgba(17, 17, 27, 0.75)`), and high-contrast ink on filled accent buttons.
  - `surfaceContainerLow` (`#181825`): Sticky headers, tab bars, form inputs, sticky footers, and monospace metadata pills.
  - `surface` (`#1e1e2e`): Primary viewport canvas and modal dialog body.
  - `surfaceContainer` (`#313244`): Collection Item cards, Search Engine cards, Tag rows, Sync cards, tonal buttons, and unselected chips.
  - `surfaceContainerHigh` (`#45475a`): Hover/active card states, dragged tag rows, and subtle `1px` structural dividers.
- **Semantic accent allocation**:
  - **Primary (`#cba6f7` Mauve)**: Primary CTA (`+ Add`, `Save`, `Sync Now`), active tab indicator, selected Tag filter chips (`primaryContainer` + `primary` text/border), focus rings, `{query}` template highlights, and random-item scroll highlight ring.
  - **Secondary (`#b4befe` Lavender)**: Item Tag pills (`secondaryContainer`), secondary links (connected account email), and Export/Import icons.
  - **Tertiary (`#74c7ec` Sapphire)**: Actor names, removable Actor filter chips (`tertiaryContainer`), and Search Engine regex badges.
  - **Status colors**: Green (`#a6e3a1`) for Cloud Synced indicators and valid Identifier extraction previews; Yellow (`#f9e2af`) for Identifier warnings; Red (`#f38ba8` / `#4a2232`) for Delete and Disconnect actions.

## 3. Typography Hierarchy

- **Sans (`Inter` + `Noto Sans TC`)** for all UI chrome, titles, and labels; **Mono (`JetBrains Mono`)** strictly for URLs, Identifiers, Regular Expressions, keyboard shortcut badges, and Redirect URIs.
- **Title Medium (`16px / 600`)**: View headers (`Edit Collection Item`, `Manage Tags`, `Sync & Backup`).
- **Title Small (`14px / 600`)**: Collection Item titles (clamped to 2–3 lines), Search Engine titles, Tag row names, Sync card headings.
- **Body Medium (`13px / 400`)**: Input values, modal descriptions.
- **Body Small (`12px / 400`)**: Helper copy, timestamps, empty states, section metadata (`Tags (6) • Drag to reorder`).
- **Label Large / Medium / Small (`13px` / `12px` / `11px`, `500`)**: Buttons & tabs, form labels & filter chips, micro-badges & identifier pills.

## 4. Component Conventions

- **Buttons (`10px` radius)**:
  - *M3 Filled Primary*: `#cba6f7` fill, `#11111b` semibold text.
  - *M3 Tonal*: `#3b2d54` (accent tonal) or `#313244` (neutral tonal), hover steps up one surface level (`#45475a`).
  - *Destructive Tonal*: `#4a2232` container with `#f38ba8` text (never solid screaming red for routine delete actions).
  - *Ghost / Icon Button*: Transparent background, `#a6adc8` icon, `#313244` hover fill.
- **Inputs & Search Bars (`10px` radius)**:
  - Recessed `#181825` (or `#11111b` for primary search) with `1px solid #45475a`. Focus uses `2px solid #cba6f7` outline with smooth `150ms` transition.
  - Clearable inputs place a compact trailing `×` ghost button inside the input container.
- **M3 Filter & Metadata Chips (`9999px` pill)**:
  - Unselected Tag filter: `#313244` surface, `#cdd6f4` text.
  - Selected Tag filter: `#3b2d54` container, `1px solid #cba6f7`, `#ebd8ff` text with leading checkmark.
  - Actor chip: `#1e3a4c` container, `#74c7ec` text, optional trailing `×` remove action.
  - Item card Tag pill: `#2f3352` container, `#b4befe` text, `11px`.
- **Cards (`12px` radius)**:
  - `#313244` tonal fill, `10px–12px` internal padding, `8px–10px` vertical stack gap, no drop shadow.
  - Collection Item card: `120px` height (`width: auto`, `8px` radius) cover thumbnail on left + vertical metadata stack on right.
  - Dragging state (Manage Tags): elevates to `#45475a` with `1px solid #cba6f7`.
- **Navigation & Modals**:
  - Popup uses an M3 two-tab bar on `#181825` with a `3px` rounded `#cba6f7` bottom indicator.
  - Modals use `16px` radius on `#1e1e2e` with `1px solid #45475a` and a `#11111b` 75% backdrop scrim.

## 5. Layout & Responsive Principles

- **Viewport Lock**: Both Sidebar (`100vh`) and Popup (`440×520px`) lock outer body scroll; only the inner list or form container scrolls (`flex: 1; min-height: 0; overflow-y: auto`).
- **Sticky Chrome**: Top toolbar/tab bar and bottom form footers stay fixed on `#181825` with `1px solid #45475a` separation.
- **Custom Scrollbars**: Thin (`6px`) dark scrollbars with transparent track and `#45475a` thumb (`#585b70` on hover).

## 6. Linked Stitch Screens

Project URL: `https://stitch.withgoogle.com/projects/14994936000248347064`

| Surface | Screen Title | Stitch Screen ID |
| :--- | :--- | :--- |
| Sidebar | Collection Items (Main View) | `02a15ff1f7544d309d1cc1d5a40bcf9c` |
| Sidebar | Edit Collection Item | `ac6849909efd40109ce6c9d275995e58` |
| Sidebar | Manage Tags | `fdb45710759a48e787bf0d28973244ab` |
| Sidebar | Sync & Backup Modal | `acb5768f3d3142baa6ef9411a40488d0` |
| Popup | Search Engines Settings | `e575d650c45f4aaeb03d474e1c2acc70` |
| Popup | Edit Identifier Rule | `f15afe2cdf844a34b411f1a86b82308e` |
