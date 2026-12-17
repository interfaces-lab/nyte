import { eslintCompatPlugin } from "@oxlint/plugins";

import { cssLineHeightRule } from "./rules/css-line-height.ts";
import { flatSourceRule } from "./rules/flat-source.ts";
import { themeValuesRule } from "./rules/theme-values.ts";

const plugin = eslintCompatPlugin({
  meta: { name: "nyte-ios" },
  rules: {
    "css-line-height": cssLineHeightRule,
    "flat-source": flatSourceRule,
    "theme-values": themeValuesRule,
  },
});

export default plugin;
