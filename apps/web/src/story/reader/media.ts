/**
 * The reader's layouts (keep in sync with the media queries in
 * StoryStepper.module.css and SplitDiff.module.css).
 */

/** Two panes that scroll on their own; below this the page is one column. */
export const WIDE = "(min-width: 1100px) and (min-height: 560px)";

/** The outline as a sidebar; below this it is a row of steps above the step. */
export const OUTLINE = "(min-width: 1400px) and (min-height: 560px)";

/** The outline sidebar's width (rem). */
export const OUTLINE_REM = 15;
