import { namesProperty, styleText } from "../../shared/stylex-styles.js";
import { ROLES_PATH, VARS_MODULE, VARS_PATH, colorHandles, eachCreatedStyle } from "../scale.js";

const MASK_PROPERTIES = new Set(["mask", "maskImage", "WebkitMaskImage"]);

const NAMED_COLORS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue " +
    "blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk " +
    "crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki " +
    "darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
    "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue " +
    "dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite " +
    "gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki " +
    "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
    "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen " +
    "lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen " +
    "magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
    "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream " +
    "mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
    "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum " +
    "powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
    "seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen " +
    "steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow " +
    "yellowgreen"
  ).split(" "),
);

const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)?/i;

const HEX_COLOR = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i;

const TAKES_COLOR_WORD =
  /color$|^background|^border|^outline|^(?:box|text)Shadow$|^fill$|^stroke$|^filter$|^textDecoration$|^columnRule$|^--/i;

const literalColor = (text, property) => {
  const bare = text.replaceAll(/var\(\s*--[\w-]+/g, "var(").replaceAll(/url\([^)]*\)/gi, "url()");
  const hex = HEX_COLOR.exec(bare);

  if (hex) return hex[0];
  const fn = COLOR_FUNCTION.exec(bare);

  if (fn) return fn[0];

  if (!TAKES_COLOR_WORD.test(property)) return null;

  for (const word of bare.split(/[^A-Za-z]+/)) {
    if (NAMED_COLORS.has(word.toLowerCase())) return word;
  }

  return null;
};

export default {
  meta: { docs: { description: "Keep literal colors out of StyleX styles." } },
  create(context) {
    return eachCreatedStyle(namesProperty, (property, value, member) => {
      if (MASK_PROPERTIES.has(property)) return;

      for (const text of styleText(value)) {
        if (/light-dark\(/i.test(text)) continue;
        const color = literalColor(text, property);

        if (color === null) continue;
        context.report({
          node: member,
          message:
            `"${property}" uses the literal color "${color}": the roles own color, so dark ` +
            `mode and appearances never reach a literal. Use ${colorHandles(property)} from ` +
            `${VARS_MODULE}; transparent, currentColor, and color-mix() over handles also ` +
            `pass. Add a role to ${ROLES_PATH} with a handle in ${VARS_PATH} only if the ` +
            `design calls for a new color.`,
        });

        return;
      }
    });
  },
};
