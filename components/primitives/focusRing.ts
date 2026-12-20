/**
 * Focus ring (J71): a 1.5 px ring 1 px outside the control, keyboard focus only.
 * Drawn on the ::before pseudo-element with an inset box-shadow, because Chromium
 * rounds outline and border widths to whole CSS pixels (1.5 px becomes 1 px).
 * Elements using these classes must be positioned (relative or absolute).
 *
 * The pseudo-element is positioned from the padding box. Borderless controls use
 * the plain geometry; controls with a 1 px border (Button variants with a border,
 * the bordered text Field) also add --jb-focus-ring-border-width to the inset so
 * the gap stays 1 px outside the border's outer edge.
 */

// Literal class strings below are what Tailwind scans for; keep them as literals.
export const FOCUS_VISIBLE_RING_GEOMETRY =
  'jb:focus-visible:outline-none jb:focus-visible:before:pointer-events-none jb:focus-visible:before:absolute jb:focus-visible:before:content-[""] jb:focus-visible:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)))] jb:focus-visible:before:[border-radius:inherit]';

export const FOCUS_VISIBLE_RING_BORDERED_GEOMETRY =
  'jb:focus-visible:outline-none jb:focus-visible:before:pointer-events-none jb:focus-visible:before:absolute jb:focus-visible:before:content-[""] jb:focus-visible:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)))] jb:focus-visible:before:[border-radius:inherit]';

export const FOCUS_VISIBLE_RING_SHADOW =
  'jb:focus-visible:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_VISIBLE_RING_SHADOW_CTA =
  'jb:focus-visible:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-halo-cta)]';

export const FOCUS_STATE_RING_GEOMETRY =
  'jb:data-[state=focus]:before:pointer-events-none jb:data-[state=focus]:before:absolute jb:data-[state=focus]:before:content-[""] jb:data-[state=focus]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)))] jb:data-[state=focus]:before:[border-radius:inherit]';

export const FOCUS_STATE_RING_BORDERED_GEOMETRY =
  'jb:data-[state=focus]:before:pointer-events-none jb:data-[state=focus]:before:absolute jb:data-[state=focus]:before:content-[""] jb:data-[state=focus]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)))] jb:data-[state=focus]:before:[border-radius:inherit]';

export const FOCUS_STATE_RING_SHADOW =
  'jb:data-[state=focus]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_STATE_RING_SHADOW_CTA =
  'jb:data-[state=focus]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-halo-cta)]';

export const FOCUS_VISIBLE_RING = `${FOCUS_VISIBLE_RING_GEOMETRY} ${FOCUS_VISIBLE_RING_SHADOW}`;

export const FOCUS_VISIBLE_RING_CTA = `${FOCUS_VISIBLE_RING_GEOMETRY} ${FOCUS_VISIBLE_RING_SHADOW_CTA}`;

export const FOCUS_VISIBLE_RING_BORDERED = `${FOCUS_VISIBLE_RING_BORDERED_GEOMETRY} ${FOCUS_VISIBLE_RING_SHADOW}`;

export const FOCUS_VISIBLE_RING_BORDERED_CTA = `${FOCUS_VISIBLE_RING_BORDERED_GEOMETRY} ${FOCUS_VISIBLE_RING_SHADOW_CTA}`;

export const FOCUS_STATE_RING = `${FOCUS_STATE_RING_GEOMETRY} ${FOCUS_STATE_RING_SHADOW}`;

export const FOCUS_STATE_RING_CTA = `${FOCUS_STATE_RING_GEOMETRY} ${FOCUS_STATE_RING_SHADOW_CTA}`;

export const FOCUS_STATE_RING_BORDERED = `${FOCUS_STATE_RING_BORDERED_GEOMETRY} ${FOCUS_STATE_RING_SHADOW}`;

export const FOCUS_STATE_RING_BORDERED_CTA = `${FOCUS_STATE_RING_BORDERED_GEOMETRY} ${FOCUS_STATE_RING_SHADOW_CTA}`;

export const FOCUS_KEYBOARD_RING =
  'jb:data-[keyboard-focus=true]:before:pointer-events-none jb:data-[keyboard-focus=true]:before:absolute jb:data-[keyboard-focus=true]:before:content-[""] jb:data-[keyboard-focus=true]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)))] jb:data-[keyboard-focus=true]:before:[border-radius:inherit] jb:data-[keyboard-focus=true]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_KEYBOARD_RING_BORDERED =
  'jb:data-[keyboard-focus=true]:before:pointer-events-none jb:data-[keyboard-focus=true]:before:absolute jb:data-[keyboard-focus=true]:before:content-[""] jb:data-[keyboard-focus=true]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)))] jb:data-[keyboard-focus=true]:before:[border-radius:inherit] jb:data-[keyboard-focus=true]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

// A text Field with a forced error state draws both its 1 px border and a 1 px
// box-shadow ring, so the focus ring inset has to clear two 1 px edges.
export const FOCUS_STATE_RING_BORDERED_DOUBLE_GEOMETRY =
  'jb:data-[state=focus]:before:pointer-events-none jb:data-[state=focus]:before:absolute jb:data-[state=focus]:before:content-[""] jb:data-[state=focus]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)*2))] jb:data-[state=focus]:before:[border-radius:inherit]';

export const FOCUS_STATE_RING_BORDERED_DOUBLE = `${FOCUS_STATE_RING_BORDERED_DOUBLE_GEOMETRY} ${FOCUS_STATE_RING_SHADOW}`;

export const FOCUS_KEYBOARD_RING_BORDERED_DOUBLE =
  'jb:data-[keyboard-focus=true]:before:pointer-events-none jb:data-[keyboard-focus=true]:before:absolute jb:data-[keyboard-focus=true]:before:content-[""] jb:data-[keyboard-focus=true]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)*2))] jb:data-[keyboard-focus=true]:before:[border-radius:inherit] jb:data-[keyboard-focus=true]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_VISIBLE_HAS_INPUT_RING =
  'jb:has-[input:focus-visible]:before:pointer-events-none jb:has-[input:focus-visible]:before:absolute jb:has-[input:focus-visible]:before:content-[""] jb:has-[input:focus-visible]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)))] jb:has-[input:focus-visible]:before:[border-radius:inherit] jb:has-[input:focus-visible]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_VISIBLE_HAS_LINK_RING =
  'jb:has-[a[data-row-link]:focus-visible]:before:pointer-events-none jb:has-[a[data-row-link]:focus-visible]:before:absolute jb:has-[a[data-row-link]:focus-visible]:before:content-[""] jb:has-[a[data-row-link]:focus-visible]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)))] jb:has-[a[data-row-link]:focus-visible]:before:[border-radius:inherit] jb:has-[a[data-row-link]:focus-visible]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_VISIBLE_HAS_LINK_RING_BORDERED =
  'jb:has-[a[data-row-link]:focus-visible]:before:pointer-events-none jb:has-[a[data-row-link]:focus-visible]:before:absolute jb:has-[a[data-row-link]:focus-visible]:before:content-[""] jb:has-[a[data-row-link]:focus-visible]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)))] jb:has-[a[data-row-link]:focus-visible]:before:[border-radius:inherit] jb:has-[a[data-row-link]:focus-visible]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';

export const FOCUS_VISIBLE_HAS_BUTTON_RING_BORDERED =
  'jb:has-[button[data-row-button]:focus-visible]:before:pointer-events-none jb:has-[button[data-row-button]:focus-visible]:before:absolute jb:has-[button[data-row-button]:focus-visible]:before:content-[""] jb:has-[button[data-row-button]:focus-visible]:before:[inset:calc(-1*(var(--jb-focus-ring-width)+var(--jb-focus-ring-offset)+var(--jb-focus-ring-border-width)))] jb:has-[button[data-row-button]:focus-visible]:before:[border-radius:inherit] jb:has-[button[data-row-button]:focus-visible]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]';
