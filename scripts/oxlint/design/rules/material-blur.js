import { styleText } from "../../shared/stylex-styles.js";
import { VARS_MODULE, eachCreatedStyle } from "../scale.js";

const BACKDROP = new Set(["backdropFilter", "WebkitBackdropFilter"]);

export default {
  meta: { docs: { description: "Take backdrop blur only from the materials." } },
  create(context) {
    return eachCreatedStyle(
      (key) => BACKDROP.has(key),
      (property, value, member) => {
        const written = styleText(value).join("").trim();

        if (written === "" || written === "none") return;
        context.report({
          node: member,
          message:
            `"${property}: ${written}" draws a second glass effect beside the materials. ` +
            `Translucency comes only from role.windowWash, sidebarMaterial, surfaceMaterial ` +
            `and popupMaterial. For a backdrop filter, use appearance.popupMaterialFilter from ` +
            `${VARS_MODULE}, as floatingSurfaceStyles does.`,
        });
      },
    );
  },
};
