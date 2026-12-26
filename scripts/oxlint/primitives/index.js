import accessiblePressable from "./rules/accessible-pressable.js";
import completeComposition from "./rules/complete-composition.js";
import dragOnlyTouchAction from "./rules/drag-only-touch-action.js";
import noBooleanVariants from "./rules/no-boolean-variants.js";
import noClickableNonControl from "./rules/no-clickable-non-control.js";
import noRestyle from "./rules/no-restyle.js";
import popupPointerOver from "./rules/popup-pointer-over.js";
import restorePopupFocus from "./rules/restore-popup-focus.js";

export default {
  meta: { name: "nyte-primitives" },
  rules: {
    "complete-composition": completeComposition,
    "no-restyle": noRestyle,
    "no-clickable-non-control": noClickableNonControl,
    "popup-pointer-over": popupPointerOver,
    "restore-popup-focus": restorePopupFocus,
    "accessible-pressable": accessiblePressable,
    "no-boolean-variants": noBooleanVariants,
    "drag-only-touch-action": dragOnlyTouchAction,
  },
};
